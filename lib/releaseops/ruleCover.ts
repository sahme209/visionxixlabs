/**
 * Cover: branch deploy rules as a grid of repositories against environments. Each crossing is a ring of
 * nine segments, one per control a rule can require; a filled segment is a control every deploy there
 * must show. An empty production crossing refuses every deploy, an empty crossing elsewhere deploys
 * unchecked, so one look answers "what is not covered by a rule". Pure layout: no I/O and no clock.
 * Drawn by ruleCoverRender.ts; CoverData is declared here so no client imports server code.
 */
import { buildCloseUp, type CloseUp, type CloseUpFact, type CloseUpStepInput, type CloseUpTone } from "../closeUp/closeUp";

export interface CvRule {
  id: string; repositoryId: string; environmentId: string; branchPattern: string; enabled: boolean; priority: number;
  requirePrLink: boolean; requireTestsPassing: boolean; requirePromotionFromEnvironmentId: string | null;
  requireSignedCommits: boolean; requireIndependentApprover: boolean; requireHumanReviewForAgentChanges: boolean;
  requireChangeTicket: boolean; requireCodeowners: boolean; requireReleaseTag: boolean;
  requiredCheckNames?: readonly string[];
  createdAt: string; updatedAt: string;
}
export interface CvRepository { id: string; name: string }
export interface CvEnvironment { id: string; name: string; tier: string }
export interface CoverData { rules: CvRule[]; repositories: CvRepository[]; environments: CvEnvironment[] }

/** The nine controls, in the order the ring draws them (clockwise from the top). */
export const CV_CONTROLS = [
  { key: "pr", label: "Merged pull request" },
  { key: "tests", label: "Passing tests" },
  { key: "promotion", label: "Promotion from an earlier environment" },
  { key: "signed", label: "Signed commits" },
  { key: "independent", label: "Approver who did not write the change" },
  { key: "agent", label: "Human review of AI agent changes" },
  { key: "ticket", label: "Change ticket" },
  { key: "codeowners", label: "Code owner review" },
  { key: "tag", label: "Release tag" },
] as const;
export type CvControl = (typeof CV_CONTROLS)[number]["key"];

function required(rule: CvRule): Record<CvControl, boolean> {
  return {
    pr: rule.requirePrLink, tests: rule.requireTestsPassing, promotion: Boolean(rule.requirePromotionFromEnvironmentId), signed: rule.requireSignedCommits,
    independent: rule.requireIndependentApprover, agent: rule.requireHumanReviewForAgentChanges, ticket: rule.requireChangeTicket, codeowners: rule.requireCodeowners, tag: rule.requireReleaseTag,
  };
}

/** ruled = a rule decides; refused = production with no rule (every deploy refused); open = no rule, deploys unchecked. */
export type CvState = "ruled" | "refused" | "open";

export interface CvCell {
  id: string; repositoryId: string; environmentId: string; x: number; y: number; state: CvState;
  /** One flag per control in CV_CONTROLS order; all false without a rule. */
  on: boolean[]; count: number;
  /** "main", or "main +1" when more rules apply; "" without a rule. */
  caption: string; label: string;
}
export interface CvColumn { id: string; name: string; tier: string; production: boolean; x: number }
export interface CvRow { id: string; name: string; y: number }
export interface CvDetail { title: string; tone: CloseUpTone; steps: CloseUpStepInput[]; facts: (CloseUpFact | false | null | undefined)[] }

export interface CvScene {
  width: number; height: number; columns: CvColumn[]; rows: CvRow[]; cells: CvCell[];
  hiddenRows: number; hiddenColumns: number;
  ruled: number; refused: number; open: number;
  headline: string; sub: string;
  details: Record<string, CvDetail>;
}

export const CV_MAX_ROWS = 10;
export const CV_MAX_COLUMNS = 6;
const LABEL_W = 240;
const TOP = 52;
const ROW_H = 64;

const isProd = (tier: string) => tier === "prod" || tier === "production";
const TIER: Record<string, string> = { dev: "development", test: "test", uat: "test", staging: "staging", prod: "production", production: "production" };
export function cvTierLabel(tier: string): string { return TIER[tier] ?? tier; }
export const cvCellId = (repositoryId: string, environmentId: string) => `${repositoryId}:${environmentId}`;

export interface CvInput { data: CoverData; width: number }

export function buildRuleCover(input: CvInput): CvScene {
  const { data } = input;
  const width = Math.max(560, Math.round(input.width));
  const envs = data.environments.slice(0, CV_MAX_COLUMNS);
  // Urgent first: a repository whose production refuses deploys, then the ones with the most unchecked
  // environments. Repositories that are fully covered keep the order they were given in.
  const enabledPair = new Set(data.rules.filter((r) => r.enabled).map((r) => cvCellId(r.repositoryId, r.environmentId)));
  const gaps = (repoId: string) => {
    let refusedHere = 0, openHere = 0;
    for (const e of data.environments) if (!enabledPair.has(cvCellId(repoId, e.id))) { if (isProd(String(e.tier))) refusedHere += 1; else openHere += 1; }
    return { refusedHere, openHere };
  };
  const ranked = data.repositories.map((r, i) => ({ r, i, ...gaps(r.id) })).sort((a, b) => b.refusedHere - a.refusedHere || b.openHere - a.openHere || a.i - b.i).map((x) => x.r);
  const repos = ranked.slice(0, CV_MAX_ROWS);
  const colW = Math.min(180, (width - LABEL_W) / Math.max(1, envs.length));
  const columns: CvColumn[] = envs.map((e, i) => ({ id: e.id, name: e.name, tier: cvTierLabel(String(e.tier)), production: isProd(String(e.tier)), x: LABEL_W + colW * i + colW / 2 }));
  const rows: CvRow[] = repos.map((r, i) => ({ id: r.id, name: r.name, y: TOP + ROW_H * i + ROW_H / 2 }));
  const envName = new Map(data.environments.map((e) => [e.id, e.name]));
  const details: Record<string, CvDetail> = {};
  const cells: CvCell[] = [];
  // Counts cover every repository and environment, not only the ones drawn.
  let ruled = 0, refused = 0, open = 0;
  for (const repo of data.repositories) {
    for (const env of data.environments) {
      const all = data.rules.filter((r) => r.repositoryId === repo.id && r.environmentId === env.id).sort((a, b) => a.priority - b.priority || a.branchPattern.localeCompare(b.branchPattern));
      const active = all.filter((r) => r.enabled);
      const production = isProd(String(env.tier));
      const state: CvState = active.length > 0 ? "ruled" : production ? "refused" : "open";
      if (state === "ruled") ruled += 1; else if (state === "refused") refused += 1; else open += 1;
      const row = rows.find((r) => r.id === repo.id); const column = columns.find((c) => c.id === env.id);
      if (!row || !column) continue;
      const first = active[0];
      const flags = first ? required(first) : null;
      const on = CV_CONTROLS.map((c) => (flags ? flags[c.key] : false));
      const count = on.filter(Boolean).length;
      const id = cvCellId(repo.id, env.id);
      const caption = first ? `${first.branchPattern}${active.length > 1 ? ` +${active.length - 1}` : ""}` : "";
      const label = state === "ruled"
        ? `${repo.name} to ${env.name}: ${first!.branchPattern} must show ${count} of ${CV_CONTROLS.length} controls${active.length > 1 ? `, and ${active.length - 1} more ${active.length === 2 ? "rule" : "rules"}` : ""}`
        : state === "refused" ? `${repo.name} to ${env.name}: no rule, so every deploy is refused` : `${repo.name} to ${env.name}: no rule, so deploys are not checked`;
      cells.push({ id, repositoryId: repo.id, environmentId: env.id, x: column.x, y: row.y, state, on, count, caption, label });
      details[id] = detailOf(repo.name, env.name, state, all, envName);
    }
  }
  const pairs = ruled + refused + open;
  const headline = pairs === 0 ? "No repositories or environments yet"
    : open > 0 ? `${open} of ${pairs} repository and environment pairs deploy without a rule`
      : refused > 0 ? `Nothing deploys unchecked; ${refused} production ${refused === 1 ? "pair has" : "pairs have"} no rule yet` : "Every repository and environment pair has a rule";
  const sub = pairs === 0 ? "Add a repository and an environment, then a rule for the pair."
    : [`${ruled} ${ruled === 1 ? "pair is" : "pairs are"} under a rule.`, refused > 0 && open > 0 ? `${refused} production ${refused === 1 ? "pair has" : "pairs have"} no rule and ${refused === 1 ? "refuses" : "refuse"} every deploy.` : refused > 0 ? `Production without a rule refuses every deploy.` : null, open > 0 ? "Outside production, no rule means a deploy is not checked against branch rules." : null].filter(Boolean).join(" ");
  const height = TOP + Math.max(1, rows.length) * ROW_H + 8;
  return { width, height, columns, rows, cells, hiddenRows: data.repositories.length - repos.length, hiddenColumns: data.environments.length - envs.length, ruled, refused, open, headline, sub, details };
}

function detailOf(repo: string, env: string, state: CvState, rules: CvRule[], envName: Map<string, string>): CvDetail {
  const active = rules.filter((r) => r.enabled); const off = rules.filter((r) => !r.enabled);
  const steps: CloseUpStepInput[] = [];
  for (const r of rules) {
    steps.push({ at: r.createdAt, label: `Rule for ${r.branchPattern} created`, note: r.enabled ? undefined : "This rule is switched off.", tone: r.enabled ? "ok" : "none" });
    if (Date.parse(r.updatedAt) - Date.parse(r.createdAt) > 1000) steps.push({ at: r.updatedAt, label: `Rule for ${r.branchPattern} last changed` });
  }
  const first = active[0];
  const flags = first ? required(first) : null;
  const facts: (CloseUpFact | false | null | undefined)[] = [];
  if (first && flags) {
    facts.push({ label: "Branches", value: active.map((r) => r.branchPattern).join(", "), mono: true });
    if (active.length > 1) facts.push({ label: "Shown below", value: `The rule for ${first.branchPattern}, which is checked first` });
    for (const c of CV_CONTROLS) {
      const value = !flags[c.key] ? "Not required"
        : c.key === "promotion" ? `Required, from ${envName.get(first.requirePromotionFromEnvironmentId as string) ?? "an environment that no longer exists"}`
          : c.key === "tests" && first.requiredCheckNames && first.requiredCheckNames.length > 0 ? `Required: ${first.requiredCheckNames.join(", ")}` : "Required";
      facts.push({ label: c.label, value });
    }
  } else {
    facts.push({ label: "Rule", value: off.length > 0 ? `None switched on (${off.length} switched off)` : "None" });
    facts.push({ label: "What happens", value: state === "refused" ? "Every deploy to this environment from this repository is refused until a rule exists." : "Deploys are not checked against a branch rule. Other gates, such as approvals and change windows, still apply." });
  }
  if (rules.length > 0) facts.push({ label: "Who changed it", value: "Recorded in the audit log, not on the rule." });
  return { title: `${repo} to ${env}`, tone: state === "ruled" ? "ok" : state === "refused" ? "bad" : "wait", steps, facts };
}

/** The close-up of one crossing: when its rules were created and changed, and every control, required or not. */
export function cvCloseUp(scene: CvScene, id: string, now: Date, timeZone?: string): CloseUp | null {
  const d = scene.details[id];
  if (!d) return null;
  return buildCloseUp({ id, kicker: "One repository and environment", title: d.title, tone: d.tone, steps: d.steps, facts: d.facts, now, timeZone });
}
