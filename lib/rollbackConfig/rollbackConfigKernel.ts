/**
 * What a rollback won't undo (pure, no I/O, no clock).
 *
 * Rolling back redeploys an earlier commit and artifact, and (with workflow variables on) the plain
 * configuration that deployment ran with. It does not touch V19 Secrets or V19 Flags: a rollback reads each
 * secret at its current version, and every flag keeps serving what it serves now. When a secret was rotated
 * or a flag changed after the good release, "roll back" leaves the code old and the config new, which is a
 * common reason a rollback does not fix an incident.
 *
 * This kernel compares the rollback target with now and lists, per secret and per flag, what was in place
 * when the target ran, what is in place now, and whether V19 can ask to put it back as a governed change.
 * It never claims a rollback is "safe": anything it can't tell is named as not known.
 */
import { checkUndo, UNDO_KIND_LABEL, type UndoInputFile, type UndoReport } from "../undoCheck/undoKernel";

/** What a flag serves in one environment; the same shape as ServedState in lib/flags/v19/flagKernel.ts (not imported: that file needs node:crypto, and the desktop app reads this one). */
/** `targeting` is the flag's audience while on ({ include, exclude, rules }, already normalised); null or absent means everyone. */
export interface ServedState { enabled: boolean; onVariant: string; offVariant: string; rolloutPercent: number; targeting?: unknown }
const audienceKey = (s: ServedState): string => (s.enabled && s.targeting ? JSON.stringify(s.targeting) : "");

export interface TargetRun {
  executionId: string;
  commitSha: string | null;
  /** When the target deployment finished (or started, when it never recorded a finish). */
  liveAt: Date;
  /** The plain configuration the target ran with was recorded at dispatch. */
  configRecorded: boolean;
  /** The rollback passes that recorded configuration back (workflow variables on, or V19 Hosting). */
  variablesRestored: boolean;
  /** Names of V19 secrets the target's recorded configuration points at (secret://v19/<name>). */
  referencedSecrets: readonly string[];
}

/** One secret version the target deployment received (a SecretUse row of that run). */
export interface SecretRead { name: string; environmentId: string; version: number; fingerprint: string }
/** A secret as it is now. */
export interface SecretNow { name: string; environmentId: string; version: number; fingerprint: string }
/** A kept version: restorable while its encrypted value is still kept (30 days after it was replaced). */
export interface SecretKept { name: string; environmentId: string; version: number; restorable: boolean }

/** A flag change that started applying at startedAt; previousState is what was served just before it. */
export interface FlagChange { startedAt: Date; completedAt: Date | null; previousState: ServedState }
export interface FlagNow { key: string; name: string; current: ServedState; changes: readonly FlagChange[] }

export interface RollbackConfigInput {
  target: TargetRun;
  secretReads: readonly SecretRead[];
  secretsNow: readonly SecretNow[];
  secretsKept: readonly SecretKept[];
  flags: readonly FlagNow[];
}

export type SecretItemState = "changed" | "deleted" | "not_known";
export interface SecretItem {
  kind: "secret";
  /** Stable id for selecting this item: secret:<environmentId>:<name> ("" for every environment). */
  id: string;
  name: string;
  environmentId: string;
  state: SecretItemState;
  thenVersion: number | null;
  nowVersion: number | null;
  /** V19 can ask to restore thenVersion (still kept, and the secret still exists). */
  restorable: boolean;
  why: string;
}

export type FlagItemState = "changed" | "not_known";
export interface FlagItem {
  kind: "flag";
  id: string;
  key: string;
  name: string;
  state: FlagItemState;
  then: ServedState | null;
  now: ServedState;
  /** V19 can ask to return to `then` in one governed change: off, or on for everyone. */
  restorable: boolean;
  why: string;
}

export type RollbackConfigItem = SecretItem | FlagItem;
export type RollbackConfigVerdict = "code_only" | "config_changed" | "not_known";

export interface RollbackConfigReport {
  verdict: RollbackConfigVerdict;
  headline: string;
  /** restored: the rollback passes the plain configuration the target ran with; current: it uses today's. */
  variables: "restored" | "current";
  items: RollbackConfigItem[];
  /** Secrets with no change and flags with no change since, counted so the picture says what it looked at. */
  unchangedSecrets: number;
  unchangedFlags: number;
  /** Database migrations that ran after the target (round 3). Only on reads that asked for it; absent means not looked at. */
  migrations?: RollbackMigrations;
  /**
   * Set only when the environment's service answers a commit other than the one V19 last deployed there (Live
   * truth): everything in this note starts from V19's records, so it may not describe what is really running.
   */
  servingNote?: string;
}

export const ROLLBACK_CONFIG_VERDICT_LABEL: Record<RollbackConfigVerdict, string> = {
  code_only: "No V19 secret or flag changed since then",
  config_changed: "Config changed since then",
  not_known: "Partly not known",
};

export function secretItemId(environmentId: string, name: string): string { return `secret:${environmentId}:${name}`; }
export function flagItemId(key: string): string { return `flag:${key}`; }

const sha7 = (s: string | null) => (s ? s.slice(0, 7) : "that deployment");

export function describeServed(s: ServedState): string {
  if (!s.enabled) return `off (serves ${s.offVariant})`;
  const who = s.targeting ? " of a chosen audience" : "";
  return s.rolloutPercent >= 100 ? `on for ${s.targeting ? "a chosen audience" : "everyone"} (serves ${s.onVariant})` : `on for ${s.rolloutPercent}%${who} (serves ${s.onVariant}, others ${s.offVariant})`;
}

/** Two served states serve the same thing. When off, only the off variant matters. */
export function sameServed(a: ServedState, b: ServedState): boolean {
  if (a.enabled !== b.enabled) return false;
  if (!a.enabled) return a.offVariant === b.offVariant;
  return a.onVariant === b.onVariant && a.offVariant === b.offVariant && a.rolloutPercent === b.rolloutPercent && audienceKey(a) === audienceKey(b);
}

/** Off, or on for everyone, can be requested in one governed flag change; a partial rollout can't. */
export function oneStepRestorable(s: ServedState): boolean { return !s.enabled || s.rolloutPercent >= 100; }

/**
 * What a flag served when the target went live. The first change that started after then recorded the state
 * just before it, which is the state at liveAt unless a change that started earlier was still widening.
 */
export function flagStateAt(flag: FlagNow, at: Date): { state: "unchanged" } | { state: "changed"; then: ServedState } | { state: "not_known"; why: string } {
  const t = at.getTime();
  const rollingAcross = flag.changes.some((c) => c.startedAt.getTime() <= t && (c.completedAt === null || c.completedAt.getTime() > t));
  const after = flag.changes.filter((c) => c.startedAt.getTime() > t).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  if (rollingAcross && after.length === 0) return { state: "unchanged" };
  if (rollingAcross) return { state: "not_known", why: "A rollout of this flag was still in progress when that deployment went live, so its exact state then isn't recorded." };
  if (after.length === 0) return { state: "unchanged" };
  const then = after[0].previousState;
  return sameServed(then, flag.current) ? { state: "unchanged" } : { state: "changed", then };
}

export function rollbackConfig(input: RollbackConfigInput): RollbackConfigReport {
  const { target } = input;
  const items: RollbackConfigItem[] = [];
  let unchangedSecrets = 0, unchangedFlags = 0;

  // ---------- secrets ----------
  const readNames = new Set<string>();
  const reads = [...input.secretReads].sort((a, b) => a.name.localeCompare(b.name) || a.environmentId.localeCompare(b.environmentId));
  const seen = new Set<string>();
  for (const r of reads) {
    const id = secretItemId(r.environmentId, r.name);
    if (seen.has(id)) continue; // one deployment may read a secret more than once; versions are the same per run
    seen.add(id);
    readNames.add(r.name);
    const now = input.secretsNow.find((s) => s.name === r.name && s.environmentId === r.environmentId);
    if (!now) {
      items.push({ kind: "secret", id, name: r.name, environmentId: r.environmentId, state: "deleted", thenVersion: r.version, nowVersion: null, restorable: false, why: `${sha7(target.commitSha)} ran with version ${r.version}; the secret has since been deleted, so the rollback will not find it.` });
      continue;
    }
    if (now.version === r.version || (r.fingerprint && now.fingerprint === r.fingerprint)) { unchangedSecrets++; continue; }
    const kept = input.secretsKept.find((k) => k.name === r.name && k.environmentId === r.environmentId && k.version === r.version);
    const restorable = !!kept?.restorable;
    items.push({
      kind: "secret", id, name: r.name, environmentId: r.environmentId, state: "changed", thenVersion: r.version, nowVersion: now.version, restorable,
      why: `${sha7(target.commitSha)} ran with version ${r.version}; the rollback will read version ${now.version}.${restorable ? "" : " Version " + r.version + "'s value is no longer kept (values are kept 30 days after they're replaced), so it can't be restored."}`,
    });
  }
  // Secrets the target's configuration names but whose read V19 never recorded (read before versions existed, or never read).
  for (const name of [...new Set(target.referencedSecrets)].sort()) {
    if (readNames.has(name)) continue;
    items.push({ kind: "secret", id: secretItemId("", name), name, environmentId: "", state: "not_known", thenVersion: null, nowVersion: null, restorable: false, why: `${sha7(target.commitSha)} points at this secret, but V19 has no record of which version it read.` });
  }

  // ---------- flags ----------
  for (const f of [...input.flags].sort((a, b) => a.key.localeCompare(b.key))) {
    const at = flagStateAt(f, target.liveAt);
    if (at.state === "unchanged") { unchangedFlags++; continue; }
    if (at.state === "not_known") {
      items.push({ kind: "flag", id: flagItemId(f.key), key: f.key, name: f.name, state: "not_known", then: null, now: f.current, restorable: false, why: at.why });
      continue;
    }
    const restorable = oneStepRestorable(at.then);
    items.push({
      kind: "flag", id: flagItemId(f.key), key: f.key, name: f.name, state: "changed", then: at.then, now: f.current, restorable,
      why: `When ${sha7(target.commitSha)} went live it was ${describeServed(at.then)}; it is ${describeServed(f.current)} now, and the rollback leaves it that way.${restorable ? "" : " A partial rollout can't be requested in one step; change it on the Flags page."}`,
    });
  }

  const changed = items.some((i) => i.state === "changed" || i.state === "deleted");
  const unknown = items.some((i) => i.state === "not_known") || (input.secretReads.length === 0 && target.referencedSecrets.length === 0 && !target.configRecorded);
  const verdict: RollbackConfigVerdict = changed ? "config_changed" : unknown ? "not_known" : "code_only";
  const n = items.filter((i) => i.state !== "not_known").length;
  const headline = verdict === "config_changed"
    ? `Rolling back to ${sha7(target.commitSha)} redeploys its code, but ${n} ${n === 1 ? "setting stays as it is" : "settings stay as they are"} now.`
    : verdict === "not_known"
      ? `No V19 secret or flag is known to have changed since ${sha7(target.commitSha)}, but part of what it ran with isn't recorded.`
      : `No V19 secret or flag changed since ${sha7(target.commitSha)} went live.`;
  return { verdict, headline, variables: target.variablesRestored ? "restored" : "current", items, unchangedSecrets, unchangedFlags };
}

/** The reason recorded on each restore request V19 files beside a rollback. */
export function restoreReason(commitSha: string | null): string {
  return `Return to what ${sha7(commitSha)} ran with, alongside rolling back to it.`;
}

/** The restorable items a person picked, in report order; unknown ids and non-restorable items are dropped. */
export function pickRestorable(report: RollbackConfigReport, ids: readonly unknown[]): RollbackConfigItem[] {
  const want = new Set(ids.filter((x): x is string => typeof x === "string"));
  return report.items.filter((i) => i.restorable && want.has(i.id));
}

/** The report as JSON (what the desktop receives); it holds no dates, so it is the same shape. */
export type RollbackConfigReportJson = RollbackConfigReport;

/** One line summing up the restore requests V19 filed (desktop and cockpit say it the same way). */
export function restoreSummary(outcomes: ReadonlyArray<{ ok: boolean; status: string; error?: string }>): string {
  const ok = outcomes.filter((o) => o.ok);
  const waiting = ok.filter((o) => o.status === "awaiting_approval").length;
  const refused = outcomes.length - ok.length;
  const parts = [`Asked to restore ${ok.length} of ${outcomes.length}`];
  if (waiting) parts.push(`${waiting} waiting for approval`);
  if (refused) parts.push(`${refused} refused (${outcomes.filter((o) => !o.ok).map((o) => o.error ?? "refused").join(", ")})`);
  return `${parts.join("; ")}.`;
}

/** The title of one item, names and versions only. */
export function rollbackItemTitle(i: RollbackConfigItem): string {
  if (i.kind === "secret") return i.state === "changed" ? `Secret ${i.name}: version ${i.thenVersion} then, ${i.nowVersion} now` : `Secret ${i.name}`;
  return i.then ? `Flag ${i.key}: ${describeServed(i.then)} then, ${describeServed(i.now)} now` : `Flag ${i.key}`;
}

/** Who may put an item back when this person can't. */
export function restoreWhoCan(i: RollbackConfigItem): string {
  return i.kind === "secret" ? "An owner or admin can restore it." : "An owner, admin or operator can change it back.";
}

export const ROLLBACK_ITEM_STATE_LABEL: Record<RollbackConfigItem["state"], string> = { changed: "Changed since", deleted: "Deleted since", not_known: "Not known" };

// ---------- database migrations since the target (round 3) ----------

/** GitHub's compare from the rollback target to what runs now, as the IO boundary read it. */
export type MigrationCompare =
  | { ok: true; behindBy: number; files: UndoInputFile[]; truncated: boolean }
  | { ok: false; note: string };

export type RollbackMigrations =
  | { state: "read"; base: string; head: string; undo: UndoReport | null; sentence: string }
  | { state: "not_known"; base: string | null; head: string | null; sentence: string };

/**
 * A rollback redeploys the older code against today's database: migrations that ran after the target stay applied.
 * This reads the migration files changed between the target commit and what runs now (Undo check rules: SQL read,
 * never run) and says what the older code will meet. Never "safe": an unread compare is not known, and a partial
 * or diverged compare says it may be missing migrations.
 */
export function rollbackMigrations(input: { target: string | null; now: string | null; compare: MigrationCompare | null }): RollbackMigrations {
  const { target, now } = input;
  if (!target) return { state: "not_known", base: null, head: now, sentence: "The deployment you're rolling back to has no recorded commit, so V19 can't read which database migrations ran since." };
  if (!now) return { state: "not_known", base: target, head: null, sentence: `V19 has no record of what runs here now, so it can't read which database migrations ran since ${sha7(target)}.` };
  if (target === now) return { state: "read", base: target, head: now, undo: null, sentence: `${sha7(target)} is what V19 last deployed here, so no migration ran after it through V19.` };
  if (!input.compare || !input.compare.ok) return { state: "not_known", base: target, head: now, sentence: `V19 couldn't read the changes from ${sha7(target)} to ${sha7(now)}, so it's not known whether migrations ran since.${input.compare && !input.compare.ok ? ` ${input.compare.note}` : ""}` };
  const undo = checkUndo({ files: input.compare.files, base: target });
  const gaps: string[] = [];
  if (input.compare.truncated) gaps.push("GitHub listed only part of the changes, so this may miss migrations.");
  if (input.compare.behindBy > 0) gaps.push(`${sha7(now)} isn't built on ${sha7(target)}, so this may miss migrations.`);
  const sentence = undo
    ? undo.sentence
    : `No database migration file changed between ${sha7(target)} and ${sha7(now)}. V19 read the file list; it didn't check the database itself.`;
  return { state: "read", base: target, head: now, undo, sentence: [sentence, ...gaps].join(" ") };
}

/** Whether the migrations part should stand out: the older code may meet something it can't handle. */
export function migrationsNeedAttention(m: RollbackMigrations): boolean {
  return m.state === "read" && !!m.undo && (m.undo.verdict === "old_code_breaks" || m.undo.verdict === "data_stays_changed" || m.undo.verdict === "old_writes_may_fail");
}

/** Up to `max` short lines naming what V19 found (most serious first), then files it couldn't read. Desktop and cockpit show the same. */
export function migrationLines(m: RollbackMigrations, max = 3): string[] {
  if (m.state !== "read" || !m.undo) return [];
  const lines = m.undo.findings.slice(0, max).map((f) => `${UNDO_KIND_LABEL[f.kind]}${f.object ? ` ${f.object}` : ""} (${f.file}:${f.line})`);
  const more = m.undo.findings.length - lines.length;
  if (more > 0) lines.push(`${more} more ${more === 1 ? "change" : "changes"} like these.`);
  for (const f of m.undo.files.filter((x) => x.state === "not_checked").slice(0, max)) lines.push(`Not checked: ${f.path}`);
  return lines;
}

/**
 * One line for a rollback nobody confirmed on a screen (V19 Watch starting it, or a rollback from the Watch page):
 * what the rollback leaves as it is now. Names only. Null when V19 found nothing to say: no secret or flag
 * changed, and the migrations part is absent or needs no attention.
 */
export function rollbackLeavesLine(report: RollbackConfigReport): string | null {
  const secrets = report.items.filter((i): i is SecretItem => i.kind === "secret" && i.state !== "not_known").map((i) => i.name);
  const flags = report.items.filter((i): i is FlagItem => i.kind === "flag" && i.state !== "not_known").map((i) => i.key);
  const unknown = report.items.filter((i) => i.state === "not_known").length;
  const list = (xs: string[]) => (xs.length > 4 ? `${xs.slice(0, 4).join(", ")} and ${xs.length - 4} more` : xs.join(", "));
  const parts: string[] = [];
  if (secrets.length) parts.push(`${secrets.length === 1 ? "secret" : "secrets"} ${list(secrets)}`);
  if (flags.length) parts.push(`${flags.length === 1 ? "flag" : "flags"} ${list(flags)}`);
  const out: string[] = [];
  if (parts.length) out.push(`The rollback redeploys the code only; it leaves ${parts.join(" and ")} as ${secrets.length + flags.length === 1 ? "it is" : "they are"} now.`);
  if (unknown) out.push(`For ${unknown} more ${unknown === 1 ? "setting" : "settings"} it's not known whether ${unknown === 1 ? "it" : "they"} changed.`);
  const m = report.migrations;
  if (m && (m.state === "not_known" || migrationsNeedAttention(m) || (m.undo && (m.undo.verdict === "unclear" || m.undo.verdict === "not_checked")))) out.push(`Database: ${m.sentence}`);
  return out.length ? out.join(" ").slice(0, 900) : null;
}

/** The line the note shows when Live truth says the service answers another commit than V19 deployed. Null otherwise. */
export function servingNoteFor(serving: { service: string; verdict: string; sentence: string } | null): string | null {
  if (!serving || (serving.verdict !== "serving_previous" && serving.verdict !== "serving_other")) return null;
  return `${serving.service}: ${serving.sentence} This note starts from what V19 deployed, so it may not match what is really running.`;
}
