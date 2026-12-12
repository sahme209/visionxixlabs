/**
 * Promotion diff: what is different between two environments for one repository, before promoting
 * (for example staging → production). One answer to the question every team asks by hand before a
 * promotion: "what exactly am I about to ship, and is the target ready for it?"
 *
 * Five parts, each from V19's own records except the code compare (GitHub):
 * - code: commits the target does not have yet, and commits only the target has (promoting would drop them)
 * - database: migrations in those commits, read by the Undo check (lib/undoCheck)
 * - flags: V19 Flags set differently in the two environments
 * - secrets: V19 Secrets the source has that the target lacks (names and versions only, never values)
 * - window: whether the target's change window allows a deploy right now
 * - serving (when a Live truth version address is set): whether each environment's service answers the commit
 *   V19 deployed there; a mismatch is something to check, because every other part starts from V19's records
 *
 * Pure: no I/O. Never says a promotion is "safe": it lists what differs and what V19 could not read.
 */
import { checkUndo, type UndoInputFile, type UndoReport } from "../undoCheck/undoKernel";
import type { WindowDecision } from "../releaseops/environmentChangeWindow";

export interface PromotionEnvInput {
  id: string;
  name: string;
  /** Commit of the last successful V19 deploy of this repository to this environment. */
  commit: string | null;
  deployedAt: string | null;
  /** Change window right now; "unreadable" when the stored rule cannot be read (the gate refuses then). */
  window: WindowDecision | "unreadable";
}

export type PromotionCompare =
  | { ok: true; aheadBy: number; behindBy: number; commits: Array<{ sha: string; message: string; author: string | null }>; files: UndoInputFile[]; truncated: boolean }
  | { ok: false; note: string };

export interface FlagSide { enabled: boolean; rolloutPercent: number; onVariant: string; offVariant: string }
export interface SecretSide { name: string; version: number; shared: boolean }

/** What the environment's service says it serves (Live truth), when a version address is set for it. */
export interface ServingSide { service: string; verdict: "matches" | "serving_previous" | "serving_other" | "not_known"; sentence: string }

export interface PromotionDiffInput {
  repository: string;
  from: PromotionEnvInput;
  to: PromotionEnvInput;
  /** null when no compare was needed (same commit, or one side has never been deployed). */
  compare: PromotionCompare | null;
  flags: Array<{ key: string; name: string; from: FlagSide | null; to: FlagSide | null }>;
  secrets: { from: SecretSide[]; to: SecretSide[] };
  /** Absent or null sides: no version address, so nothing is said about what is really serving. */
  serving?: { from: ServingSide | null; to: ServingSide | null };
}

export type PromotionVerdict = "same" | "ready" | "check_first" | "blocked" | "not_known";
export type ItemTone = "block" | "warn" | "info";
export type CodeState = "same" | "ahead" | "diverged" | "behind" | "never_deployed_from" | "never_deployed_to" | "not_known";

export interface PromotionDiff {
  repository: string;
  from: { id: string; name: string; commit: string | null; deployedAt: string | null };
  to: { id: string; name: string; commit: string | null; deployedAt: string | null };
  verdict: PromotionVerdict;
  sentence: string;
  code: { state: CodeState; aheadBy: number; behindBy: number; commits: Array<{ sha: string; message: string; author: string | null }>; truncated: boolean; note: string | null };
  database: { state: "none" | "found" | "not_known"; undo: UndoReport | null };
  flags: Array<{ key: string; name: string; from: string; to: string; kind: "only_from" | "only_to" | "differs" }>;
  secrets: { missingInTarget: string[]; olderInTarget: Array<{ name: string; from: number; to: number }>; onlyInTarget: string[] };
  window: { open: boolean; label: string };
  items: Array<{ tone: ItemTone; part: "code" | "database" | "flags" | "secrets" | "window" | "serving"; text: string }>;
}

export const PROMOTION_VERDICT_LABEL: Record<PromotionVerdict, string> = {
  same: "Already the same",
  ready: "Nothing stands out",
  check_first: "Check before promoting",
  blocked: "Can't deploy right now",
  not_known: "Not fully known",
};

const MAX_COMMITS = 50;
const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "nothing");
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const firstLine = (m: string) => (m.split("\n")[0] ?? "").slice(0, 140);

export function describeFlag(side: FlagSide | null): string {
  if (!side) return "not set";
  if (!side.enabled) return `off (${side.offVariant})`;
  return side.rolloutPercent >= 100 ? `on (${side.onVariant})` : `on for ${side.rolloutPercent}% (${side.onVariant})`;
}

function sameFlag(a: FlagSide, b: FlagSide): boolean {
  if (a.enabled !== b.enabled) return false;
  if (!a.enabled) return a.offVariant === b.offVariant;
  return a.onVariant === b.onVariant && a.offVariant === b.offVariant && a.rolloutPercent === b.rolloutPercent;
}

function windowLabel(w: PromotionEnvInput["window"]): { open: boolean; label: string } {
  if (w === "unreadable") return { open: false, label: "The change window rule can't be read, so deploys here are refused until it is fixed." };
  if (w.open) return { open: true, label: w.reason === "no_rule" ? "No change window: deploys are allowed any time." : `Inside the change window${w.closesAt ? ` until ${w.closesAt}` : ""}.` };
  if (w.reason === "freeze") return { open: false, label: `Frozen: ${w.freezeReason} (until ${w.freezeEndsAt}).` };
  return { open: false, label: `Outside the change window${w.nextOpen ? `; next opening ${w.nextOpen.startUtc}` : ""}.` };
}

export function buildPromotionDiff(input: PromotionDiffInput): PromotionDiff {
  const { from, to } = input;
  const items: PromotionDiff["items"] = [];

  // Code.
  let code: PromotionDiff["code"];
  if (!from.commit) code = { state: "never_deployed_from", aheadBy: 0, behindBy: 0, commits: [], truncated: false, note: `${from.name} has no successful V19 deploy of this repository yet, so there is nothing to promote.` };
  else if (!to.commit) code = { state: "never_deployed_to", aheadBy: 0, behindBy: 0, commits: [], truncated: false, note: `${to.name} has no successful V19 deploy of this repository yet, so everything in ${short(from.commit)} would be new there.` };
  else if (from.commit === to.commit) code = { state: "same", aheadBy: 0, behindBy: 0, commits: [], truncated: false, note: null };
  else if (!input.compare || !input.compare.ok) code = { state: "not_known", aheadBy: 0, behindBy: 0, commits: [], truncated: false, note: input.compare && !input.compare.ok ? input.compare.note : "The two commits could not be compared." };
  else {
    const c = input.compare;
    const state: CodeState = c.aheadBy > 0 && c.behindBy > 0 ? "diverged" : c.aheadBy > 0 ? "ahead" : c.behindBy > 0 ? "behind" : "same";
    code = { state, aheadBy: c.aheadBy, behindBy: c.behindBy, commits: c.commits.slice(0, MAX_COMMITS).map((m) => ({ sha: m.sha, message: firstLine(m.message), author: m.author })), truncated: c.truncated || c.commits.length > MAX_COMMITS, note: null };
  }
  if (code.state === "never_deployed_from") items.push({ tone: "block", part: "code", text: code.note! });
  if (code.state === "never_deployed_to") items.push({ tone: "warn", part: "code", text: code.note! });
  if (code.state === "not_known") items.push({ tone: "warn", part: "code", text: `V19 could not list the commits between ${short(to.commit)} and ${short(from.commit)}: ${code.note}` });
  if (code.state === "behind") items.push({ tone: "warn", part: "code", text: `${to.name} is ahead: it has ${plural(code.behindBy, "commit")} ${from.name} doesn't. Promoting would take them back out.` });
  if (code.state === "diverged") items.push({ tone: "warn", part: "code", text: `${to.name} has ${plural(code.behindBy, "commit")} that ${from.name} doesn't. Promoting ${short(from.commit)} would take them out.` });
  if (code.state === "ahead" || code.state === "diverged") items.push({ tone: "info", part: "code", text: `${plural(code.aheadBy, "commit")} would reach ${to.name}.` });

  // Database (only meaningful when the compare was read).
  let database: PromotionDiff["database"] = { state: "none", undo: null };
  if (code.state === "not_known") database = { state: "not_known", undo: null };
  else if (input.compare?.ok && (code.state === "ahead" || code.state === "diverged")) {
    const undo = checkUndo({ files: input.compare.files, base: to.commit });
    database = undo ? { state: "found", undo } : { state: "none", undo: null };
    if (undo) {
      const tone: ItemTone = undo.verdict === "additive" ? "info" : "warn";
      items.push({ tone, part: "database", text: `${plural(undo.files.length, "migration")} not yet run in ${to.name}. ${undo.sentence}` });
    }
    if (input.compare.truncated) items.push({ tone: "warn", part: "database", text: "GitHub returned only part of the changed files, so some migrations may not be listed." });
  }

  // Flags.
  const flags: PromotionDiff["flags"] = [];
  for (const f of input.flags) {
    if (!f.from && !f.to) continue;
    const kind = !f.to ? "only_from" : !f.from ? "only_to" : sameFlag(f.from, f.to) ? null : "differs";
    if (!kind) continue;
    flags.push({ key: f.key, name: f.name, from: describeFlag(f.from), to: describeFlag(f.to), kind });
  }
  flags.sort((a, b) => a.key.localeCompare(b.key));
  const onlyFrom = flags.filter((f) => f.kind === "only_from");
  if (onlyFrom.length) items.push({ tone: "warn", part: "flags", text: `${plural(onlyFrom.length, "flag")} set in ${from.name} ${onlyFrom.length === 1 ? "is" : "are"} not set in ${to.name}: ${onlyFrom.slice(0, 5).map((f) => f.key).join(", ")}${onlyFrom.length > 5 ? "…" : ""}. Code that checks ${onlyFrom.length === 1 ? "it" : "them"} gets the default there.` });
  const differs = flags.filter((f) => f.kind !== "only_from");
  if (differs.length) items.push({ tone: "info", part: "flags", text: `${plural(differs.length, "flag")} set differently in the two environments.` });

  // Secrets: names and versions only.
  const toNames = new Map(input.secrets.to.map((s) => [s.name, s] as const));
  const fromNames = new Map(input.secrets.from.map((s) => [s.name, s] as const));
  const missingInTarget = [...fromNames.values()].filter((s) => !s.shared && !toNames.has(s.name)).map((s) => s.name).sort();
  const olderInTarget = [...fromNames.values()].filter((s) => !s.shared && toNames.has(s.name) && !toNames.get(s.name)!.shared && toNames.get(s.name)!.version < s.version)
    .map((s) => ({ name: s.name, from: s.version, to: toNames.get(s.name)!.version })).sort((a, b) => a.name.localeCompare(b.name));
  const onlyInTarget = [...toNames.values()].filter((s) => !s.shared && !fromNames.has(s.name)).map((s) => s.name).sort();
  if (missingInTarget.length) items.push({ tone: "warn", part: "secrets", text: `${plural(missingInTarget.length, "secret")} ${from.name} has ${missingInTarget.length === 1 ? "is" : "are"} missing in ${to.name}: ${missingInTarget.slice(0, 5).join(", ")}${missingInTarget.length > 5 ? "…" : ""}. If the new code reads ${missingInTarget.length === 1 ? "it" : "them"}, it fails there.` });
  if (olderInTarget.length) items.push({ tone: "info", part: "secrets", text: `${plural(olderInTarget.length, "secret")} ${olderInTarget.length === 1 ? "was" : "were"} rotated in ${from.name} but not in ${to.name}.` });

  // Window.
  const window = windowLabel(to.window);
  if (!window.open) items.push({ tone: "block", part: "window", text: `${to.name}: ${window.label}` });

  // Serving: everything above starts from what V19 deployed. When the service itself answers another commit, say so.
  const servesOther = (s: ServingSide | null | undefined) => !!s && (s.verdict === "serving_previous" || s.verdict === "serving_other");
  const servingTo = input.serving?.to ?? null; const servingFrom = input.serving?.from ?? null;
  if (servesOther(servingTo)) items.push({ tone: "warn", part: "serving", text: `${to.name} (${servingTo!.service}): ${servingTo!.sentence} This comparison starts from what V19 deployed, so it may not match what is really running there.` });
  else if (servingTo?.verdict === "matches") items.push({ tone: "info", part: "serving", text: `${to.name} (${servingTo.service}): ${servingTo.sentence}` });
  if (servesOther(servingFrom)) items.push({ tone: "warn", part: "serving", text: `${from.name} (${servingFrom!.service}): ${servingFrom!.sentence} What was tried there may not be the commit this would promote.` });
  else if (servingFrom?.verdict === "matches") items.push({ tone: "info", part: "serving", text: `${from.name} (${servingFrom.service}): ${servingFrom.sentence}` });
  const servingDiffers = servesOther(servingTo) || servesOther(servingFrom);

  const order: Record<ItemTone, number> = { block: 0, warn: 1, info: 2 };
  items.sort((a, b) => order[a.tone] - order[b.tone]);

  let verdict: PromotionVerdict;
  if (code.state === "same" && !flags.length && !missingInTarget.length && !olderInTarget.length && !servingDiffers) verdict = "same";
  else if (items.some((i) => i.tone === "block")) verdict = "blocked";
  else if (code.state === "not_known") verdict = "not_known";
  else if (items.some((i) => i.tone === "warn") || database.undo?.verdict === "not_checked" || database.undo?.verdict === "unclear") verdict = "check_first";
  else verdict = "ready";

  const head = `${from.name} → ${to.name}`;
  const sentence =
    verdict === "same" ? `${head}: same commit (${short(to.commit)}), same flags and secrets.` :
    verdict === "blocked" ? `${head}: ${items.find((i) => i.tone === "block")!.text}` :
    verdict === "not_known" ? `${head}: V19 could not read the commits between them, so the code and database parts are not known.` :
    verdict === "check_first" ? `${head}: ${plural(items.filter((i) => i.tone === "warn").length || 1, "thing")} to check before promoting.` :
    `${head}: ${code.aheadBy ? `${plural(code.aheadBy, "commit")} to promote` : "only settings differ"}; nothing V19 reads stands out. That is not a promise it will work.`;

  return {
    repository: input.repository,
    from: { id: from.id, name: from.name, commit: from.commit, deployedAt: from.deployedAt },
    to: { id: to.id, name: to.name, commit: to.commit, deployedAt: to.deployedAt },
    verdict, sentence, code, database, flags, secrets: { missingInTarget, olderInTarget, onlyInTarget }, window, items,
  };
}
