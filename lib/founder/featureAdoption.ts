/**
 * Feature adoption (pure): which V19 features customer workspaces actually use, from the records
 * each feature writes when it is used. For every feature, the workspaces that used it in the last
 * 30 days against the 30 before, the share of active workspaces that is, who started and who
 * stopped, and how many of them are paying customers. Sandbox and internal workspaces are left out.
 * Read-only; a feature whose records could not be read is "not read", never zero, and when the
 * paying customers could not be read the paying split is unknown, never zero.
 */
import { isRealWorkspace } from "@/lib/workspace/workspaceKind";

export const FEATURES = [
  { id: "secrets", label: "V19 Secrets", what: "a deployment read a secret" },
  { id: "flags", label: "V19 Flags", what: "a flag was switched" },
  { id: "change_tickets", label: "Change tickets", what: "a change ticket was raised" },
  { id: "deploy_calendar", label: "Deploy calendar", what: "a deploy slot was booked" },
  { id: "preview", label: "Preview window", what: "someone looked at a release running" },
  { id: "handoffs", label: "Agent hand-offs", what: "an approval was handed to the Agent" },
  { id: "runner_tests", label: "V19 Runner tests", what: "a commit was tested on a V19 Runner" },
  { id: "merge_queue", label: "Merge queue", what: "a pull request joined the V19 Code merge queue" },
  { id: "agent_goals", label: "Agent goals", what: "the Agent was given a background goal" },
  { id: "agent_routines", label: "Agent routines", what: "a routine was set up" },
  { id: "agent_sandbox", label: "Agent sandbox runs", what: "the Agent ran commands on its branch" },
  { id: "auditor_room", label: "Auditor Room", what: "an Auditor Room was opened" },
  { id: "hosting_releases", label: "V19 Hosting releases", what: "a release went out on V19 Hosting" },
  { id: "batch_runs", label: "V19 Batch runs", what: "a V19 Batch flow ran" },
] as const;

export type FeatureId = (typeof FEATURES)[number]["id"];

export interface FeatureUse { org: string; at: string }
export interface AdoptionInput {
  /** Rows per feature from the last 60 days; null when that feature could not be read. */
  uses: Record<FeatureId, FeatureUse[] | null>;
  /** Workspaces that ran a governed deployment in the last 30 days. */
  deployingOrgs: string[];
  /** Workspaces on a paid plan now; null or left out when that could not be read. */
  payingOrgs?: string[] | null;
}

export interface FeatureRow {
  id: FeatureId;
  label: string;
  what: string;
  /** False when the records could not be read: show "Not read", never zero. */
  read: boolean;
  last30: number;
  prev30: number;
  /** last30 as a share of active workspaces; null with no active workspaces. */
  share: number | null;
  /** Used in the last 30 days, not in the 30 before. */
  started: string[];
  /** Used in the 30 days before, not in the last 30. */
  stopped: string[];
  /** Paying workspaces among last30; null when not read or when paying customers are unknown. */
  paying: number | null;
  /** Workspaces that used it in the last 30 days, most uses first (at most 8); paying is null when unknown. */
  users: Array<{ org: string; uses: number; paying: boolean | null }>;
  /** Distinct workspaces per 7-day week over the last 8 weeks, oldest first; empty when not read. */
  weekly: number[];
}

export interface FeatureAdoption {
  /** Real workspaces that deployed or used any listed feature in the last 30 days. */
  activeWorkspaces: number;
  features: FeatureRow[];
  /** Read features nobody used in the last 60 days. */
  unused: string[];
  headline: string;
  /** Paying customer workspaces now; null when that could not be read. */
  payingWorkspaces: number | null;
  /** One line on which features paying customers use; null when paying customers are unknown. */
  payingLine: string | null;
}

const DAY = 86_400_000;
const USERS_MAX = 8;
/** Weeks in the per-feature trend; the readers fetch 60 days, so 8 full weeks fit. */
export const WEEKS = 8;

export function featureAdoption(input: AdoptionInput, now: Date): FeatureAdoption {
  const t = now.getTime();
  const active = new Set(input.deployingOrgs.filter(isRealWorkspace));
  const payingSet = input.payingOrgs ? new Set(input.payingOrgs.filter(isRealWorkspace)) : null;
  const payingUsers = new Set<string>();
  const features: FeatureRow[] = [];

  for (const f of FEATURES) {
    const rows = input.uses[f.id];
    if (rows === null) {
      features.push({ id: f.id, label: f.label, what: f.what, read: false, last30: 0, prev30: 0, share: null, paying: null, started: [], stopped: [], users: [], weekly: [] });
      continue;
    }
    const recent = new Map<string, number>();
    const before = new Set<string>();
    const weeks = Array.from({ length: WEEKS }, () => new Set<string>());
    for (const r of rows) {
      if (!isRealWorkspace(r.org)) continue;
      const at = Date.parse(r.at);
      if (!Number.isFinite(at) || at > t) continue;
      if (at > t - 30 * DAY) recent.set(r.org, (recent.get(r.org) ?? 0) + 1);
      else if (at > t - 60 * DAY) before.add(r.org);
      const week = Math.floor((t - at) / (7 * DAY));
      if (week < WEEKS) weeks[WEEKS - 1 - week].add(r.org);
    }
    for (const org of recent.keys()) {
      active.add(org);
      if (payingSet?.has(org)) payingUsers.add(org);
    }
    features.push({
      id: f.id, label: f.label, what: f.what, read: true,
      last30: recent.size,
      prev30: before.size,
      share: null,
      paying: payingSet ? [...recent.keys()].filter((o) => payingSet.has(o)).length : null,
      started: [...recent.keys()].filter((o) => !before.has(o)).sort(),
      stopped: [...before].filter((o) => !recent.has(o)).sort(),
      users: [...recent.entries()].map(([org, uses]) => ({ org, uses, paying: payingSet ? payingSet.has(org) : null })).sort((a, b) => b.uses - a.uses || a.org.localeCompare(b.org)).slice(0, USERS_MAX),
      weekly: weeks.map((w) => w.size),
    });
  }

  const activeWorkspaces = active.size;
  for (const f of features) if (f.read && activeWorkspaces > 0) f.share = Math.round((f.last30 / activeWorkspaces) * 1000) / 1000;

  // Read features first by reach, then the ones that could not be read, in list order.
  const order = new Map(FEATURES.map((f, i) => [f.id, i]));
  features.sort((a, b) => Number(b.read) - Number(a.read) || b.last30 - a.last30 || b.prev30 - a.prev30 || order.get(a.id)! - order.get(b.id)!);

  const unused = features.filter((f) => f.read && f.last30 === 0 && f.prev30 === 0).map((f) => f.label);
  const payingWorkspaces = payingSet ? payingSet.size : null;
  return {
    activeWorkspaces, features, unused, headline: headline(features, activeWorkspaces, unused),
    payingWorkspaces, payingLine: payingSet ? payingLine(features, payingSet.size, payingUsers.size) : null,
  };
}

/**
 * Which features paying customers use: the one most of them use, and the features only free
 * workspaces used, a hint at what people pay for. Read features only; counts, never a claim of cause.
 */
function payingLine(features: FeatureRow[], paying: number, usedAny: number): string {
  if (paying === 0) return "No customer workspace is on a paid plan yet, so there is no paying split.";
  const read = features.filter((f) => f.read);
  if (read.length === 0) return `${paying} paying workspace${paying === 1 ? "" : "s"}, but no feature records could be read.`;
  const parts = [`${usedAny} of ${paying} paying workspace${paying === 1 ? "" : "s"} used at least one of these features in the last 30 days.`];
  const top = [...read].filter((f) => (f.paying ?? 0) > 0).sort((a, b) => (b.paying ?? 0) - (a.paying ?? 0) || b.last30 - a.last30)[0];
  if (top) parts.push(`Most used by paying customers: ${top.label} (${top.paying} of ${paying}).`);
  const freeOnly = read.filter((f) => f.last30 > 0 && f.paying === 0).map((f) => f.label);
  if (freeOnly.length > 0) parts.push(`Used only by free workspaces: ${freeOnly.join(", ")}.`);
  return parts.join(" ");
}

function headline(features: FeatureRow[], active: number, unused: string[]): string {
  const read = features.filter((f) => f.read);
  if (read.length === 0) return "No feature records could be read.";
  if (active === 0) return "No customer workspace deployed or used one of these features in the last 30 days.";
  const used = read.filter((f) => f.last30 > 0);
  if (used.length === 0) return `${active} workspace${active === 1 ? "" : "s"} deployed in the last 30 days, but none used any of these features.`;
  const top = used[0];
  const parts = [`${top.label} reaches the most workspaces: ${top.last30} of ${active} active.`];
  const growing = used.filter((f) => f.id !== top.id && f.last30 > f.prev30).sort((a, b) => (b.last30 - b.prev30) - (a.last30 - a.prev30))[0];
  if (growing) parts.push(`${growing.label} grew the most, from ${growing.prev30} to ${growing.last30}.`);
  const shrinking = read.filter((f) => f.prev30 > f.last30).sort((a, b) => (b.prev30 - b.last30) - (a.prev30 - a.last30))[0];
  if (shrinking) parts.push(`${shrinking.label} fell from ${shrinking.prev30} to ${shrinking.last30}.`);
  if (unused.length > 0) parts.push(`${unused.length} not used by anyone in 60 days.`);
  return parts.join(" ");
}

/** One feature as used by a single workspace: record counts, not workspaces. */
export interface WorkspaceFeatureUse {
  id: FeatureId; label: string; what: string; last30: number; prev30: number; lastAt: string;
  /** Records per 7-day week over the last 8 weeks, oldest first. */
  weekly?: number[];
}
export interface WorkspaceFeatures {
  /** Used in the last 60 days, most used in the last 30 first. */
  used: WorkspaceFeatureUse[];
  /** Read and not used in 60 days, in list order. */
  unused: string[];
  /** Records that could not be read: say so, never "not used". */
  notRead: string[];
}

/** Which features one workspace used, from that workspace's own feature records (last 60 days). */
export function workspaceFeatures(uses: Record<FeatureId, FeatureUse[] | null>, now: Date): WorkspaceFeatures {
  const t = now.getTime();
  const used: WorkspaceFeatureUse[] = [];
  const unused: string[] = [];
  const notRead: string[] = [];
  for (const f of FEATURES) {
    const rows = uses[f.id];
    if (rows === null) { notRead.push(f.label); continue; }
    let last30 = 0, prev30 = 0, lastAt = 0;
    const weekly = new Array<number>(WEEKS).fill(0);
    for (const r of rows) {
      const at = Date.parse(r.at);
      if (!Number.isFinite(at) || at > t || at <= t - 60 * DAY) continue;
      if (at > t - 30 * DAY) last30++; else prev30++;
      if (at > lastAt) lastAt = at;
      const week = Math.floor((t - at) / (7 * DAY));
      if (week < WEEKS) weekly[WEEKS - 1 - week]++;
    }
    if (last30 + prev30 === 0) unused.push(f.label);
    else used.push({ id: f.id, label: f.label, what: f.what, last30, prev30, lastAt: new Date(lastAt).toISOString(), weekly });
  }
  used.sort((a, b) => b.last30 - a.last30 || b.prev30 - a.prev30 || b.lastAt.localeCompare(a.lastAt));
  return { used, unused, notRead };
}

/**
 * Each workspace's own feature use, from records read across every workspace at once (one read per
 * feature, not per workspace). A feature that could not be read stays "Not read" for everyone.
 */
export function workspaceFeaturesByOrg(uses: Record<FeatureId, FeatureUse[] | null>, now: Date): Map<string, WorkspaceFeatures> {
  const byOrg = new Map<string, Record<FeatureId, FeatureUse[] | null>>();
  for (const f of FEATURES) for (const r of uses[f.id] ?? []) {
    if (!byOrg.has(r.org)) byOrg.set(r.org, Object.fromEntries(FEATURES.map((x) => [x.id, uses[x.id] === null ? null : []])) as Record<FeatureId, FeatureUse[] | null>);
    byOrg.get(r.org)![f.id]!.push(r);
  }
  const out = new Map<string, WorkspaceFeatures>();
  for (const [org, own] of byOrg) out.set(org, workspaceFeatures(own, now));
  return out;
}

/**
 * Feature adoption as CSV, one line per feature in the order shown. A feature that could not be read
 * has empty counts and says so, never zero. When the read hit the row cap the note says counts may be low.
 */
export function featureAdoptionCsv(a: FeatureAdoption, capped: boolean): string {
  const head = ["Feature", "Counted from", "Read", "Workspaces last 30 days", "Paying workspaces last 30 days", "Workspaces 30 days before", "Active workspaces", "Share of active workspaces (%)", "Started", "Stopped", "Note"];
  const lines = a.features.map((f) => {
    const what = `"${f.what.replace(/"/g, '""')}"`;
    if (!f.read) return [f.label, what, "no", "", "", "", a.activeWorkspaces, "", "", "", "Could not be read"].join(",");
    return [f.label, what, "yes", f.last30, f.paying ?? "", f.prev30, a.activeWorkspaces, f.share === null ? "" : Math.round(f.share * 100), f.started.length, f.stopped.length, capped ? "Some counts may be low: only the first 20,000 records of a feature were read" : ""].join(",");
  });
  return [head.join(","), ...lines].join("\r\n") + "\r\n";
}

export interface WeekFeatureRow {
  id: FeatureId;
  label: string;
  /** False when the records could not be read in full: show "Not read", never zero. */
  read: boolean;
  /** Customer workspaces that used it in the last 7 days. */
  thisWeek: number;
  /** Customer workspaces that used it in the 7 days before. */
  lastWeek: number;
}
export interface WeekFeatures {
  /** Features used in either week, most workspaces this week first; unread features last. */
  rows: WeekFeatureRow[];
  /** Read features nobody used in either week. */
  quiet: string[];
  /** Plain sentences for the week's "In short" list; empty when nothing moved clearly. */
  highlights: string[];
}

/**
 * Feature use for the founder's week (pure): customer workspaces per feature in the last 7 days
 * against the 7 before. A rise or fall is only called out with enough workspaces to mean something:
 * at least 2 more, or at least 3 before and half or fewer now. Unread features are never zero.
 */
export function weekFeatures(uses: Record<FeatureId, FeatureUse[] | null>, now: Date): WeekFeatures {
  const t = now.getTime();
  const rows: WeekFeatureRow[] = [];
  const quiet: string[] = [];
  for (const f of FEATURES) {
    const list = uses[f.id];
    if (list === null || list === undefined) { rows.push({ id: f.id, label: f.label, read: false, thisWeek: 0, lastWeek: 0 }); continue; }
    const a = new Set<string>(), b = new Set<string>();
    for (const u of list) {
      if (!isRealWorkspace(u.org)) continue;
      const age = t - Date.parse(u.at);
      if (age < 0 || Number.isNaN(age)) continue;
      if (age < 7 * DAY) a.add(u.org);
      else if (age < 14 * DAY) b.add(u.org);
    }
    if (a.size === 0 && b.size === 0) quiet.push(f.label);
    else rows.push({ id: f.id, label: f.label, read: true, thisWeek: a.size, lastWeek: b.size });
  }
  rows.sort((x, y) => Number(y.read) - Number(x.read) || y.thisWeek - x.thisWeek || y.lastWeek - x.lastWeek || x.label.localeCompare(y.label));
  const ws = (n: number) => `${n} workspace${n === 1 ? "" : "s"}`;
  const read = rows.filter((r) => r.read);
  const rise = read.filter((r) => r.thisWeek - r.lastWeek >= 2).sort((x, y) => y.thisWeek - y.lastWeek - (x.thisWeek - x.lastWeek))[0];
  const fall = read.filter((r) => r.lastWeek >= 3 && r.thisWeek * 2 <= r.lastWeek).sort((x, y) => y.lastWeek - y.thisWeek - (x.lastWeek - x.thisWeek))[0];
  const highlights: string[] = [];
  if (rise) highlights.push(`${rise.label} was used by ${ws(rise.thisWeek)}, up from ${rise.lastWeek}.`);
  if (fall) highlights.push(`${fall.label} was used by ${ws(fall.thisWeek)}, down from ${fall.lastWeek}.`);
  return { rows, quiet, highlights };
}
