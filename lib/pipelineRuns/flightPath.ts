/**
 * Flight path — pure layout kernel (no I/O, no React).
 *
 * Turns one pipeline run graph into the geometry of a single track drawn at true
 * time scale: stages that ran side by side fan out into lanes, time spent waiting
 * for a runner is a dotted lead-in, approval gates are portals with one key slot
 * per approval, and the change itself is a capsule at the point the run has reached.
 *
 * Every length comes from the run's own numbers (queuedMs, durationMs, baselineMs,
 * gate waitingSince/decidedAt). Nothing is estimated: a stage that has not started
 * is drawn dotted and labelled with its usual duration only when one is known.
 * The cockpit and the desktop app both draw this scene with flightPathRender.ts.
 */

export type FlightStatus = "pending" | "queued" | "running" | "waiting" | "success" | "failed" | "cancelled" | "skipped";
export type FlightGateState = "pending" | "approved" | "rejected" | "expired" | "other";

export interface FlightGateIn { kind: string; environment: string; state: FlightGateState; requestId?: string; awaitingSecondApprover?: boolean; waitingSince?: string | null; decidedAt?: string | null }
export interface FlightNodeIn {
  id: string; title: string; status: FlightStatus; column: number; row: number; environment: string | null;
  durationMs: number | null; startedAt?: string | null; queuedMs: number | null; startOffsetMs: number | null; endOffsetMs: number | null; baselineMs: number | null;
  jobs: ReadonlyArray<unknown>; gates: ReadonlyArray<FlightGateIn>; failedStep?: string | null; waitReason?: string | null;
}
export interface FlightGraphIn {
  observedAt: string;
  run: { status: FlightStatus; commit: string | null; durationMs: number | null; startedAt: string | null };
  nodes: ReadonlyArray<FlightNodeIn>;
  runGates: ReadonlyArray<FlightGateIn>;
  insights: { criticalPath: ReadonlyArray<string>; approvalWaitMs: number };
}

export type TrackKind = "done" | "run" | "queue" | "todo" | "idle" | "failed";
export interface FlightTrack { id: string; d: string; kind: TrackKind; critical: boolean; x: number; nodeId: string | null }
export interface FlightLight { id: string; d: string; lengthPx: number; delayMs: number }
export interface FlightLane {
  nodeId: string; title: string; sub: string; status: FlightStatus; critical: boolean;
  x: number; y: number; w: number;
  /** Where the stage usually ends, when a median is known and it fits on the lane. */
  usualX: number | null;
  /** Head of a running stage. */
  headX: number | null;
  /** Where a failed stage stopped. */
  failX: number | null;
  tip: string[];
}
export interface FlightStation { id: string; x: number; y: number; r: number; kind: "done" | "todo" | "failed" | "run" }
export interface FlightMark { id: string; x: number; label: string | null; environment: string | null;
  /** One tick per minute of this column, at true scale; every fifth is a long one. */
  ticks: Array<{ x: number; major: boolean }> }
export type SlotState = "filled" | "next" | "empty" | "rejected";
export interface FlightGate { id: string; x: number; cx: number; w: number; state: FlightGateState; title: string; sub: string; slots: SlotState[]; nodeId: string | null }
export type CapsuleState = "at_gate" | "moving" | "landed" | "failed" | "queued";
export interface FlightCapsule { x: number; y: number; label: string; state: CapsuleState }
export interface FlightTotals { totalMs: number; runningMs: number; runnerWaitMs: number; peopleWaitMs: number }
export interface FlightScene {
  width: number; height: number; y: number;
  tracks: FlightTrack[]; lights: FlightLight[]; lanes: FlightLane[]; stations: FlightStation[]; marks: FlightMark[]; gates: FlightGate[];
  capsule: FlightCapsule | null; totals: FlightTotals;
  /** Stages left out of a crowded column, per column start x. */
  more: Array<{ x: number; y: number; count: number }>;
}

export const FLIGHT = { PAD: 48, FAN: 32, LANE: 64, GATE_W: 152, MIN_COL: 184, TARGET: 1240, LONGEST: 260, MAX_LANES: 6, TOP: 72, BOTTOM: 56 } as const;

const REACHED = new Set<FlightStatus>(["success", "failed", "running", "cancelled"]);
const WORD: Record<FlightStatus, string> = { pending: "Not started", queued: "Waiting for a runner", running: "Running", waiting: "Waiting for approval", success: "Succeeded", failed: "Failed", cancelled: "Cancelled", skipped: "Skipped" };

export function flightDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "–";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}
function between(from: string | null | undefined, to: string | null | undefined): number | null {
  if (!from || !to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}
const r1 = (n: number) => Math.round(n * 10) / 10;
const line = (x1: number, y: number, x2: number) => `M${r1(x1)},${r1(y)} L${r1(x2)},${r1(y)}`;
const curve = (x1: number, y1: number, x2: number, y2: number) => { const k = (x2 - x1) / 2; return `M${r1(x1)},${r1(y1)} C${r1(x1 + k)},${r1(y1)} ${r1(x2 - k)},${r1(y2)} ${r1(x2)},${r1(y2)}`; };

/** How long a stage has run: the provider's figure, or time since it started while it is still running. */
export function stageRunMs(node: FlightNodeIn, observedAt: string): number {
  if (node.durationMs != null) return Math.max(0, node.durationMs);
  if (node.status === "running") return between(node.startedAt, observedAt) ?? 0;
  return 0;
}

function gateKey(g: FlightGateIn): string { return `${g.kind}:${g.environment}:${g.requestId ?? ""}`; }

export function portalFor(id: string, gates: FlightGateIn[], observedAt: string, nodeId: string | null): Omit<FlightGate, "x" | "cx" | "w"> {
  const state: FlightGateState = gates.some(g => g.state === "rejected") ? "rejected" : gates.some(g => g.state === "pending") ? "pending" : gates.every(g => g.state === "approved") ? "approved" : gates.some(g => g.state === "expired") ? "expired" : "other";
  const slots: SlotState[] = [];
  for (const g of gates) {
    if (g.state === "approved") slots.push("filled");
    else if (g.state === "rejected") slots.push("rejected");
    else if (g.state === "pending") { if (g.awaitingSecondApprover) slots.push("filled"); slots.push("next"); }
    else slots.push("empty");
  }
  const names = [...new Set(gates.map(g => g.environment).filter(Boolean))];
  const waits = gates.map(g => between(g.waitingSince, g.decidedAt ?? (g.state === "pending" ? observedAt : null))).filter((n): n is number => n != null);
  const waited = waits.length ? Math.max(...waits) : null;
  const filled = slots.filter(s => s === "filled").length;
  let sub: string;
  if (state === "approved") sub = waited != null ? `approved after ${flightDuration(waited)}` : "approved";
  else if (state === "pending") sub = `${filled} of ${slots.length} approval${slots.length === 1 ? "" : "s"}${waited != null ? ` · waiting ${flightDuration(waited)}` : ""}`;
  else if (state === "rejected") sub = "rejected";
  else if (state === "expired") sub = "expired";
  else sub = "";
  return { id, state, title: clip(names.join(", ") || "Approval", 22), sub, slots: slots.slice(0, 4), nodeId };
}

export function flightScene(graph: FlightGraphIn): FlightScene {
  const { PAD, FAN, LANE, GATE_W, MIN_COL, TARGET, LONGEST, MAX_LANES, TOP, BOTTOM } = FLIGHT;
  const critical = new Set(graph.insights.criticalPath);
  const columnIds = [...new Set(graph.nodes.map(n => n.column))].sort((a, b) => a - b);
  const columns = columnIds.map(c => graph.nodes.filter(n => n.column === c).sort((a, b) => a.row - b.row));
  // A running stage keeps room up to where it usually ends, so the distance still to fly is visible.
  const span = (n: FlightNodeIn) => (REACHED.has(n.status) ? (n.queuedMs ?? 0) + Math.max(stageRunMs(n, graph.observedAt), n.status === "running" ? (n.baselineMs ?? 0) : 0) : (n.baselineMs ?? 0));
  const colMs = columns.map(nodes => Math.max(0, ...nodes.map(span)));

  // Gates sit in front of the column whose stages they hold. Run-level gates go in front of the first column not reached yet.
  const colGates: FlightGateIn[][] = columns.map(nodes => { const seen = new Map<string, FlightGateIn>(); for (const n of nodes) for (const g of n.gates) seen.set(gateKey(g), g); return [...seen.values()]; });
  let tailGates: FlightGateIn[] = [];
  if (graph.runGates.length) {
    const at = columns.findIndex(nodes => nodes.every(n => !REACHED.has(n.status)));
    if (at >= 0) colGates[at] = [...colGates[at], ...graph.runGates.filter(g => !colGates[at].some(o => gateKey(o) === gateKey(g)))];
    else tailGates = [...graph.runGates];
  }
  const portals = colGates.filter(g => g.length).length + (tailGates.length ? 1 : 0);

  const fixed = PAD * 2 + columns.length * FAN * 2 + portals * GATE_W;
  const sumMs = colMs.reduce((a, b) => a + b, 0);
  // One scale for the whole run (pixels per millisecond). The longest column always gets room to read;
  // a long run scrolls sideways rather than squeezing every stage to the same width.
  const K = sumMs > 0 ? Math.min(0.0015, Math.max(Math.max(0, TARGET - fixed) / sumMs, LONGEST / Math.max(...colMs))) : 0;

  const lanesMax = Math.min(MAX_LANES, Math.max(1, ...columns.map(c => c.length)));
  const height = TOP + Math.max(3, lanesMax) * LANE + BOTTOM;
  const Y = TOP + (height - TOP - BOTTOM) / 2;

  const scene: FlightScene = { width: 0, height, y: Y, tracks: [], lights: [], lanes: [], stations: [], marks: [], gates: [], capsule: null, totals: { totalMs: 0, runningMs: 0, runnerWaitMs: 0, peopleWaitMs: 0 }, more: [] };
  const track = (d: string, kind: TrackKind, x: number, nodeId: string | null, crit: boolean) => { scene.tracks.push({ id: `t${scene.tracks.length}`, d, kind, critical: crit, x, nodeId }); };
  const light = (x1: number, y: number, x2: number) => { if (x2 - x1 >= 14) scene.lights.push({ id: `l${scene.lights.length}`, d: line(x1, y, x2), lengthPx: x2 - x1, delayMs: (scene.lights.length % 5) * 320 }); };

  let x: number = PAD;
  let lastEnv: string | null = null;
  const at: { capsule: FlightCapsule | null; reached: boolean } = { capsule: null, reached: true };
  let runnerWaitMs = 0;
  const sha = graph.run.commit ? graph.run.commit.slice(0, 7) : "change";
  track(line(8, Y, PAD), graph.nodes.some(n => REACHED.has(n.status)) ? "done" : "todo", 8, null, true);

  const placePortal = (gates: FlightGateIn[], id: string, nodeId: string | null) => {
    const p = portalFor(id, gates, graph.observedAt, nodeId);
    const open = p.state === "approved";
    track(line(x, Y, x + GATE_W), open ? "done" : "todo", x, null, true);
    if (open) light(x, Y, x + GATE_W);
    scene.gates.push({ ...p, x, cx: x + GATE_W / 2, w: GATE_W });
    if (p.state === "pending" && !at.capsule) at.capsule = { x, y: Y, label: sha, state: "at_gate" };
    if (!open) at.reached = false;
    x += GATE_W;
  };

  columns.forEach((all, ci) => {
    if (colGates[ci].length) placePortal(colGates[ci], `g${ci}`, all.find(n => n.gates.length)?.id ?? null);

    // A crowded column shows the stages that matter most; the rest are counted.
    const rank = (n: FlightNodeIn) => (n.status === "failed" ? 0 : n.status === "running" ? 1 : n.status === "waiting" || n.status === "queued" ? 2 : 3);
    const shown = all.length > MAX_LANES ? [...all].sort((a, b) => rank(a) - rank(b) || span(b) - span(a)).slice(0, MAX_LANES - 1).sort((a, b) => a.row - b.row) : all;
    const hidden = all.length - shown.length;
    const m = shown.length + (hidden ? 1 : 0);
    const w = Math.max(MIN_COL, colMs[ci] * K + FAN * 2);
    const x0 = x, x1 = x + w, a = x0 + FAN, b = x1 - FAN;
    const maxChars = Math.max(10, Math.floor((w - FAN) / 7));
    const maxSub = Math.max(10, Math.floor((w - FAN + 6) / 7.4));
    const anyReached = all.some(n => REACHED.has(n.status));
    const offsets = all.map(n => n.startOffsetMs).filter((n): n is number => n != null);
    const envs = [...new Set(all.map(n => n.environment).filter((e): e is string => Boolean(e)))];
    const env = envs.length === 1 ? envs[0] : null;
    const ticks: FlightMark["ticks"] = [];
    if (anyReached && K > 0) { const every = 60_000 * K >= 5 ? 1 : 5; for (let k = 0; k * 60_000 <= colMs[ci] && ticks.length < 200; k += every) ticks.push({ x: a + k * 60_000 * K, major: k % 5 === 0 }); }
    scene.marks.push({ id: `m${ci}`, x: x0, label: anyReached && offsets.length ? `+${flightDuration(Math.min(...offsets))}` : null, environment: env && env !== lastEnv && !colGates[ci].length ? clip(env, 20) : null, ticks });
    lastEnv = env;

    const ends = shown.filter(n => n.status === "success").map(n => (n.queuedMs ?? 0) + stageRunMs(n, graph.observedAt));
    const longest = ends.length ? Math.max(...ends) : -1;
    const allDone = all.every(n => n.status === "success" || n.status === "skipped");
    let countedWait = false;

    shown.forEach((n, i) => {
      const y = m === 1 ? Y : Y + (i - (m - 1) / 2) * LANE;
      const crit = critical.size === 0 || critical.has(n.id);
      const reached = REACHED.has(n.status);
      const q = reached ? (n.queuedMs ?? 0) * K : 0;
      const run = stageRunMs(n, graph.observedAt);
      const d = reached ? run * K : 0;
      const end = Math.min(b, a + q + d);
      const mine = (n.queuedMs ?? 0) + run;
      const lead = n.status === "success" && mine === longest;
      // lead-in from the shared track to this lane
      track(m === 1 ? line(x0, Y, a) : curve(x0, Y, a, y), reached ? "done" : "todo", x0, n.id, crit);
      let headX: number | null = null, failX: number | null = null;
      if (!reached) {
        track(line(a, y, b), "todo", a, n.id, crit);
      } else {
        if (q > 2) track(line(a, y, Math.min(b, a + q)), "queue", a, n.id, crit);
        const kind: TrackKind = n.status === "success" ? "done" : n.status === "running" ? "run" : n.status === "failed" ? "failed" : "idle";
        if (end - (a + q) > 0.5) track(line(Math.min(b, a + q), y, end), kind, a + q, n.id, crit);
        if (n.status === "success") { light(Math.min(b, a + q), y, end); scene.stations.push({ id: `s${n.id}`, x: end, y, r: 3.5, kind: "done" }); }
        if (n.status === "running") headX = end;
        if (n.status === "failed") failX = end;
        if (end < b - 1) track(line(end, y, b), n.status === "success" ? "idle" : "todo", end, n.id, crit);
      }
      // lead-out back to the shared track: bright only for the stage the column was waiting on
      track(m === 1 ? line(b, Y, x1) : curve(b, y, x1, Y), n.status === "success" ? (lead && allDone ? "done" : "idle") : "todo", b, n.id, crit);

      if (lead && !countedWait) { runnerWaitMs += n.queuedMs ?? 0; countedWait = true; }
      const usual = n.baselineMs != null && reached ? a + q + n.baselineMs * K : null;
      const waitedLong = (n.queuedMs ?? 0) >= 60_000;
      let sub: string;
      if (n.status === "success") sub = `${flightDuration(run)}${waitedLong ? ` · waited ${flightDuration(n.queuedMs)} for a runner` : ""}`;
      else if (n.status === "running") sub = `running · ${flightDuration(run)}`;
      else if (n.status === "failed") sub = n.failedStep ? `failed at ${n.failedStep}` : `failed after ${flightDuration(run)}`;
      else if (n.status === "cancelled") sub = "cancelled";
      else if (n.status === "skipped") sub = "skipped";
      else if (n.status === "waiting") sub = "waiting for approval";
      else if (n.status === "queued") sub = "waiting for a runner";
      else sub = n.baselineMs != null ? `usually ${flightDuration(n.baselineMs)}` : "not started";
      const tip = [n.title, reached ? `${WORD[n.status]} · ${flightDuration(run)}` : WORD[n.status]];
      if (n.baselineMs != null) tip.push(`Usually ${flightDuration(n.baselineMs)}`);
      if ((n.queuedMs ?? 0) > 0) tip.push(`Waited ${flightDuration(n.queuedMs)} for a runner`);
      if (n.jobs.length > 1) tip.push(`${n.jobs.length} jobs`);
      if (n.status === "failed" && n.failedStep) tip.push(`Failed at ${n.failedStep}`);
      if (!reached && n.waitReason) tip.push(n.waitReason);
      scene.lanes.push({ nodeId: n.id, title: clip(n.title, maxChars), sub: clip(sub, maxSub), status: n.status, critical: crit, x: a, y, w: b - a, usualX: usual != null && usual > a + 6 && usual < b - 2 ? usual : null, headX, failX, tip });

      if (!at.capsule && n.status === "failed") at.capsule = { x: end, y, label: sha, state: "failed" };
    });
    if (hidden) {
      const y = Y + ((m - 1) - (m - 1) / 2) * LANE;
      track(curve(x0, Y, a, y), "idle", x0, null, false); track(line(a, y, b), "idle", a, null, false); track(curve(b, y, x1, Y), "idle", b, null, false);
      scene.more.push({ x: a, y, count: hidden });
    }
    if (!allDone && all.some(n => n.status === "running") && !at.capsule) {
      const heads = scene.lanes.filter(l => l.headX != null && all.some(n => n.id === l.nodeId));
      const front = heads.sort((p, q2) => (q2.headX ?? 0) - (p.headX ?? 0))[0];
      if (front?.headX != null) at.capsule = { x: front.headX, y: front.y, label: sha, state: "moving" };
    }
    if (!at.capsule && at.reached && !anyReached && graph.run.status !== "success") at.capsule = { x: x0, y: Y, label: sha, state: "queued" };
    if (!allDone) at.reached = false;
    scene.stations.push({ id: `c${ci}`, x: x1, y: Y, r: 6, kind: all.some(n => n.status === "failed") ? "failed" : allDone && all.some(n => n.status === "success") ? "done" : all.some(n => n.status === "running") ? "run" : "todo" });
    x = x1;
  });
  if (tailGates.length) placePortal(tailGates, "gtail", null);

  const landed = graph.run.status === "success";
  const width = Math.max(x + PAD, 720);
  track(line(x, Y, width - 8), landed ? "done" : "todo", x, null, true);
  if (!at.capsule && landed) at.capsule = { x, y: Y, label: sha, state: "landed" };
  scene.capsule = at.capsule;
  scene.width = width;

  const totalMs = graph.run.durationMs ?? between(graph.run.startedAt, graph.observedAt) ?? 0;
  const peopleWaitMs = Math.min(totalMs, Math.max(0, graph.insights.approvalWaitMs));
  const runner = Math.min(Math.max(0, totalMs - peopleWaitMs), runnerWaitMs);
  scene.totals = { totalMs, peopleWaitMs, runnerWaitMs: runner, runningMs: Math.max(0, totalMs - peopleWaitMs - runner) };
  return scene;
}
