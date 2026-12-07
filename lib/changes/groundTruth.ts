/**
 * Ground truth (pure kernel). Lays out the Production changes picture shared by the cockpit and the
 * desktop app: what really happened in each watched cloud account on top, what V19 approved on the
 * rail below, and the gate between them. A change that a V19 deployment or governed change explains
 * is tied to it by a line through the gate; a change nobody approved hangs loose. A request the gate
 * refused stops under it, and a watch that went silent turns dotted from the last thing it sent.
 *
 * No I/O and no React here: the renderer (groundTruthRender.ts) only draws what this returns, so
 * both apps show exactly the same picture from the same /changes payload.
 */
import { CHANGE_PROVIDER_LABEL } from "./changesShared";
import { buildCloseUp, type CloseUp, type CloseUpFact, type CloseUpStepInput, type CloseUpTone } from "../closeUp/closeUp";

export interface GtObserved { id: string; provider: string; environment: string; actor: string; action: string; resource: string; occurredAt: string; explained: boolean; explainedBy: string | null; explainedById?: string | null; acknowledgedAt: string | null }
export interface GtGoverned { id: string; environment: string; kind: string; target: string; summary: string; blastRadiusPercent: number; status: string; blockedReason: string | null; createdAt: string; appliedAt?: string | null }
export interface GtWatch { environment: string; lastSeenAt: string | null; state: "receiving" | "quiet" | "never" }

export type GtDotKind = "tied" | "loose" | "reviewed";
export type GtRailState = "applied" | "passed" | "waiting" | "refused" | "halted" | "failed";

export interface GtLane { key: string; label: string; sub: string; y: number; state: "receiving" | "quiet" | "never" | "unwatched"; silentFromX: number | null }
export interface GtDot { id: string; x: number; y: number; kind: GtDotKind; railId: string | null; title: string; actor: string; what: string; when: string; source: string; environment: string }
export interface GtRailNode { id: string; x: number; state: GtRailState; source: "deployment" | "governed"; label: string; showLabel: boolean; note: string | null; title: string; detail: string; when: string }
/** What one dot or rail node opens: the single recorded moments behind it. Turned into a close-up by gtCloseUp. */
export interface GtDetail { title: string; kicker: string; tone: CloseUpTone; steps: CloseUpStepInput[]; facts: Array<CloseUpFact | false> }
export interface GtScene {
  width: number; height: number; x0: number; x1: number; gateY: number; railY: number; labelWidth: number;
  ticks: { x: number; label: string }[];
  lanes: GtLane[]; dots: GtDot[]; rail: GtRailNode[];
  counts: { tied: number; loose: number; reviewed: number; refused: number; halted: number; silent: number };
  hiddenLanes: number;
  /** The loose change to show first: the newest one nobody has reviewed. */
  firstLooseId: string | null;
  details: Record<string, GtDetail>;
}

export const GROUND_TRUTH_DAYS = 30;
const MAX_LANES = 6;
const LANE_GAP = 56;
const DAY = 86_400_000;

const RAIL_STATE: Record<string, GtRailState> = { applied: "applied", allowed: "passed", awaiting_approval: "waiting", blocked: "refused", halted: "halted", failed: "failed", rolled_back: "failed" };
const plain = (s: string) => s.replaceAll("_", " ");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function buildGroundTruth(input: {
  observed: readonly GtObserved[]; changes: readonly GtGoverned[]; watches?: readonly GtWatch[];
  now: Date; width: number; days?: number;
  formatDay?: (d: Date) => string; formatWhen?: (d: Date) => string;
}): GtScene {
  const days = input.days ?? GROUND_TRUTH_DAYS;
  const formatDay = input.formatDay ?? ((d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" }));
  const formatWhen = input.formatWhen ?? ((d: Date) => d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }));
  const width = Math.max(640, Math.round(input.width));
  const labelWidth = width < 900 ? 168 : 216;
  const x0 = labelWidth + 16;
  const x1 = width - 32;
  const end = input.now.getTime();
  const start = end - days * DAY;
  const xOf = (t: number) => x0 + ((Math.min(end, Math.max(start, t)) - start) / (end - start)) * (x1 - x0);
  const inWindow = (t: number) => Number.isFinite(t) && t >= start && t <= end + 60_000;

  // Lanes: one per watched source that sent something, newest activity first, plus watches that sent nothing.
  const observed = input.observed.map((o) => ({ o, t: Date.parse(o.occurredAt) })).filter(({ t }) => inWindow(t));
  const watchByEnv = new Map((input.watches ?? []).map((w) => [w.environment, w]));
  const laneLast = new Map<string, { environment: string; provider: string; last: number }>();
  for (const { o, t } of observed) {
    const key = `${o.environment}\u0000${o.provider}`;
    const lane = laneLast.get(key);
    if (!lane) laneLast.set(key, { environment: o.environment, provider: o.provider, last: t });
    else if (t > lane.last) lane.last = t;
  }
  const withData = new Set([...laneLast.values()].map((l) => l.environment));
  const laneRows = [...laneLast.entries()].map(([key, l]) => ({ key, environment: l.environment, label: CHANGE_PROVIDER_LABEL[l.provider] ?? l.provider, sub: l.environment, last: l.last }));
  for (const w of input.watches ?? []) if (!withData.has(w.environment)) laneRows.push({ key: `${w.environment}\u0000`, environment: w.environment, label: w.environment, sub: w.state === "never" ? "Nothing received yet" : "No changes in this period", last: 0 });
  // The busiest-lately sources are kept; sources of one environment then sit together.
  laneRows.sort((a, b) => b.last - a.last || a.environment.localeCompare(b.environment));
  const envLast = new Map<string, number>();
  for (const l of laneRows) envLast.set(l.environment, Math.max(envLast.get(l.environment) ?? 0, l.last));
  const shown = laneRows.slice(0, MAX_LANES).sort((a, b) => envLast.get(b.environment)! - envLast.get(a.environment)! || a.environment.localeCompare(b.environment) || b.last - a.last);
  const top = 72;
  const lanes: GtLane[] = shown.map((l, i) => {
    const w = watchByEnv.get(l.environment);
    const state = w ? w.state : "unwatched";
    const lastSeen = w?.lastSeenAt ? Date.parse(w.lastSeenAt) : NaN;
    const silentFromX = state === "never" ? x0 : state === "quiet" ? (Number.isFinite(lastSeen) ? xOf(lastSeen) : x0) : null;
    return { key: l.key, label: l.label, sub: l.sub, y: top + i * LANE_GAP, state, silentFromX };
  });
  const laneY = new Map(lanes.map((l) => [l.key, l.y]));
  const lanesBottom = top + Math.max(0, lanes.length - 1) * LANE_GAP;
  const gateY = lanesBottom + 132;
  const railY = gateY + 104;
  const height = railY + 56;

  // The rail: governed changes in the window, plus the deployments that explain an observed change.
  const rail = new Map<string, GtRailNode>();
  const details: Record<string, GtDetail> = {};
  const governedById = new Map(input.changes.map((g) => [`governed:${g.id}`, g]));
  const railSteps = (g: GtGoverned): CloseUpStepInput[] => {
    const state = RAIL_STATE[g.status] ?? "passed";
    const asked: CloseUpStepInput = { at: g.createdAt, label: "Asked for in V19", note: g.summary || undefined };
    if (state === "refused") return [{ ...asked, label: "Asked for in V19, refused at the gate", note: plain(g.blockedReason ?? "refused"), tone: "bad" }];
    if (state === "waiting") return [asked, { label: "Waiting for approval at the gate", tone: "wait", planned: true }];
    if (g.appliedAt) return [asked, { at: g.appliedAt, label: state === "applied" ? "Applied by V19" : state === "halted" ? `Halted at ${g.blastRadiusPercent}% by a health check` : state === "failed" ? `Ended: ${plain(g.status)}` : "Passed the gate", tone: state === "applied" || state === "passed" ? "ok" : "bad" }];
    return [asked];
  };
  for (const g of input.changes) {
    const t = Date.parse(g.appliedAt ?? g.createdAt);
    if (!inWindow(t)) continue;
    const state = RAIL_STATE[g.status] ?? "passed";
    const note = state === "refused" ? clip(plain(g.blockedReason ?? "refused"), 26)
      : state === "halted" ? `halted at ${g.blastRadiusPercent}%`
      : state === "failed" ? plain(g.status)
      : state === "waiting" ? "waiting for approval" : null;
    rail.set(`governed:${g.id}`, { id: `governed:${g.id}`, x: xOf(t), state, source: "governed", label: clip(plain(g.kind), 14), showLabel: false, note, title: `${plain(g.kind)} · ${g.target}`, detail: g.summary, when: formatWhen(new Date(t)) });
  }
  const dots: GtDot[] = [];
  for (const { o, t } of observed) {
    const y = laneY.get(`${o.environment}\u0000${o.provider}`);
    if (y === undefined) continue;
    let railId: string | null = null;
    if (o.explained) {
      const by = o.explainedBy === "governed_change" ? "governed" : "deployment";
      railId = `${by}:${o.explainedById ?? `at-${Math.round(t / 600_000)}`}`;
      const node = rail.get(railId);
      if (!node) rail.set(railId, { id: railId, x: xOf(t), state: "applied", source: by, label: by === "deployment" ? "deploy" : "change", showLabel: false, note: null, title: by === "deployment" ? "V19 deployment" : "Governed change", detail: `Explains the change seen in ${o.environment}.`, when: formatWhen(new Date(t)) });
      else if (node.source === "deployment") node.x = Math.min(node.x, xOf(t));
    }
    const kind: GtDotKind = o.explained ? "tied" : o.acknowledgedAt ? "reviewed" : "loose";
    const what = `${o.action} → ${o.resource}`;
    const tiedTo = railId ? governedById.get(railId) : undefined;
    details[o.id] = {
      kicker: "One change in the cloud", title: `${o.action} on ${o.resource}`, tone: kind === "loose" ? "bad" : kind === "tied" ? "ok" : "none",
      steps: [
        ...(tiedTo ? railSteps(tiedTo) : []),
        { at: o.occurredAt, label: `Seen in ${o.environment}`, by: o.actor, note: kind === "tied" ? (tiedTo ? undefined : `Tied to a V19 ${o.explainedBy === "governed_change" ? "governed change" : "deployment"} made around this time.`) : "No V19 deployment or governed change explains it.", tone: kind === "tied" ? "ok" : "bad" },
        ...(kind === "reviewed" ? [{ at: o.acknowledgedAt, label: "Reviewed by a person" }] : kind === "loose" ? [{ label: "Review still owed", tone: "bad" as const, planned: true }] : []),
      ],
      facts: [
        { label: "Who", value: o.actor, mono: true }, { label: "Action", value: o.action, mono: true }, { label: "Resource", value: o.resource, mono: true },
        { label: "Environment", value: o.environment }, { label: "Heard from", value: CHANGE_PROVIDER_LABEL[o.provider] ?? o.provider },
        !!o.explained && !!o.explainedById && { label: o.explainedBy === "governed_change" ? "Governed change" : "Deployment", value: o.explainedById as string, mono: true },
        { label: "Record", value: o.id, mono: true },
      ],
    };
    dots.push({ id: o.id, x: xOf(t), y, kind, railId, actor: o.actor, what, when: formatWhen(new Date(t)), source: CHANGE_PROVIDER_LABEL[o.provider] ?? o.provider, environment: o.environment,
      title: `${kind === "tied" ? "Tied to an approval" : kind === "reviewed" ? "Nobody approved it; reviewed" : "Nobody approved it"}: ${o.actor}, ${what}` });
  }
  const railNodes = [...rail.values()].sort((a, b) => a.x - b.x);
  // A rail node opens what V19 did and every cloud change tied to it, in order.
  for (const n of railNodes) {
    const g = governedById.get(n.id);
    const seen = observed.filter(({ o }) => o.explained && dots.find((d) => d.id === o.id)?.railId === n.id).sort((a, b) => a.t - b.t);
    const kept = seen.slice(0, 10);
    details[n.id] = {
      kicker: n.source === "governed" ? "One governed change" : "One V19 deployment", title: n.title, tone: n.state === "refused" || n.state === "halted" || n.state === "failed" ? "bad" : n.state === "waiting" ? "wait" : "ok",
      steps: [...(g ? railSteps(g) : []), ...kept.map(({ o }): CloseUpStepInput => ({ at: o.occurredAt, label: `Seen in ${o.environment}: ${o.action}`, by: o.actor, note: o.resource, tone: "ok" }))],
      facts: [
        !!g && { label: "Target", value: (g as GtGoverned).target }, !!g && { label: "Reach", value: `${(g as GtGoverned).blastRadiusPercent}%` }, !!g && { label: "State", value: plain((g as GtGoverned).status) },
        { label: "Cloud changes tied", value: String(seen.length) }, seen.length > kept.length && { label: "Shown", value: `The first ${kept.length} of ${seen.length}` },
        { label: "Record", value: n.id.replace(/^(governed|deployment):/, ""), mono: true },
      ],
    };
  }
  // Print a label only where it has room; every node keeps its full title for hover and screen readers.
  let lastLabelX = -Infinity;
  for (const n of railNodes) if (n.x - lastLabelX >= 76) { n.showLabel = true; lastLabelX = n.x; }

  const ticks: GtScene["ticks"] = [];
  for (let d = 0; d < days; d += 7) ticks.push({ x: xOf(start + d * DAY), label: formatDay(new Date(start + d * DAY)) });

  const loose = dots.filter((d) => d.kind === "loose").sort((a, b) => b.x - a.x);
  return {
    width, height, x0, x1, gateY, railY, labelWidth, ticks, lanes, dots, rail: railNodes,
    counts: {
      tied: dots.filter((d) => d.kind === "tied").length, loose: loose.length, reviewed: dots.filter((d) => d.kind === "reviewed").length,
      refused: railNodes.filter((n) => n.state === "refused").length, halted: railNodes.filter((n) => n.state === "halted" || n.state === "failed").length,
      silent: lanes.filter((l) => l.silentFromX !== null).length,
    },
    hiddenLanes: laneRows.length - shown.length,
    firstLooseId: loose[0]?.id ?? null,
    details,
  };
}

/** The close-up of one dot or rail node, every time to the second; null when the id is not on the scene. */
export function gtCloseUp(scene: GtScene, id: string, now: Date, timeZone?: string): CloseUp | null {
  const d = scene.details[id];
  return d ? buildCloseUp({ id, title: d.title, kicker: d.kicker, tone: d.tone, steps: d.steps, facts: d.facts, now, timeZone }) : null;
}

/** The curve from a change in a cloud lane, through the gate, down to the approval that explains it. */
export function tetherPath(dot: Pick<GtDot, "x" | "y">, railX: number, gateY: number, railY: number): string {
  const bend = Math.min(90, (gateY - dot.y) * 0.5);
  return `M${dot.x.toFixed(1)} ${dot.y} C${dot.x.toFixed(1)} ${dot.y + bend},${railX.toFixed(1)} ${gateY - bend * 0.8},${railX.toFixed(1)} ${gateY} L${railX.toFixed(1)} ${railY}`;
}
