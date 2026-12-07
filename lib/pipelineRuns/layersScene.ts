/**
 * Layers — pure layout kernel (no I/O, no React).
 *
 * The same run as the flight path, seen as floors: the checks that run before any
 * environment, then one floor per environment the run deploys to, in the order the
 * run reaches them. The change is a block that rises from floor to floor; a lift
 * between two floors carries the approvals the upper floor asks for.
 * Everything is read from the run graph; nothing is estimated.
 */
import { flightDuration, portalFor, stageRunMs, type FlightGate, type FlightGateIn, type FlightGraphIn, type FlightNodeIn, type FlightStatus, type TrackKind } from "./flightPath";

export interface LayerFloor { id: string; name: string; sub: string; status: FlightStatus; reached: boolean; points: string; grid: Array<[number, number, number, number]>; labelX: number; labelY: number }
export interface LayerPath { id: string; points: string; kind: TrackKind; x: number }
export interface LayerNode { id: string; nodeId: string | null; x: number; y: number; kind: "done" | "todo" | "failed" | "run"; label: string | null; time: string | null; below: boolean; /** Label distance from the dot, across the track. */ offset: number; tip: string[] }
export interface LayerLift { id: string; x: number; y1: number; y2: number; cy: number; open: boolean; gate: Pick<FlightGate, "state" | "title" | "sub" | "slots"> | null }
export interface LayerCube { x: number; y: number; label: string; state: "waiting" | "moving" | "landed" | "failed" }
export interface LayersScene { width: number; height: number; angle: number; floors: LayerFloor[]; paths: LayerPath[]; nodes: LayerNode[]; lifts: LayerLift[]; cube: LayerCube | null }

const C = Math.cos(Math.PI / 6), S = 0.27, W = 760, D = 180, OX = 200, MAX_PER_COLUMN = 4, MAX_FLOORS = 5;
const REACHED = new Set<FlightStatus>(["success", "failed", "running", "cancelled"]);
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Layers only say something when the run deploys to at least one environment. */
export function layersAvailable(graph: FlightGraphIn): boolean {
  return graph.nodes.some(n => Boolean(n.environment));
}

function floorStatus(nodes: FlightNodeIn[]): FlightStatus {
  const has = (s: FlightStatus) => nodes.some(n => n.status === s);
  if (has("failed")) return "failed";
  if (has("running")) return "running";
  if (has("waiting")) return "waiting";
  if (has("queued")) return "queued";
  if (nodes.every(n => n.status === "success" || n.status === "skipped")) return nodes.some(n => n.status === "success") ? "success" : "skipped";
  if (has("cancelled")) return "cancelled";
  return "pending";
}

export function layersScene(graph: FlightGraphIn): LayersScene {
  const order: Array<string | null> = [];
  for (const n of [...graph.nodes].sort((a, b) => a.column - b.column || a.row - b.row)) { const key = n.environment || null; if (!order.includes(key)) order.push(key); }
  // Stages without an environment are the checks every environment builds on: they are the ground floor.
  const keys = [...(order.includes(null) ? [null] : []), ...order.filter((k): k is string => k !== null)].slice(0, MAX_FLOORS);
  const count = Math.max(1, keys.length);
  const LIFT = count > 1 ? Math.min(210, 420 / (count - 1)) : 0;
  const height = Math.round(56 + W * S + LIFT * (count - 1) + D * S + 64);
  const OY = Math.round(height - D * S - 56);
  const iso = (u: number, v: number, z: number): [number, number] => [r1(OX + (u + v) * C), r1(OY - (u - v) * S - z)];
  const pt = (u: number, v: number, z: number) => iso(u, v, z).join(",");
  const mid = D / 2;
  const scene: LayersScene = { width: 1180, height, angle: r1((-Math.atan(S / C) * 180) / Math.PI), floors: [], paths: [], nodes: [], lifts: [], cube: null };
  const sha = graph.run.commit ? graph.run.commit.slice(0, 7) : "change";
  let cube: LayerCube | null = null;
  let blocked = false;
  let prevEnd: [number, number] | null = null;

  keys.forEach((key, f) => {
    const z = f * LIFT;
    const nodes = graph.nodes.filter(n => (n.environment || null) === key);
    const reached = nodes.some(n => REACHED.has(n.status));
    const status = floorStatus(nodes);
    const done = nodes.filter(n => n.status === "success").length;
    const starts = nodes.map(n => n.startOffsetMs).filter((n): n is number => n != null);
    const ends = nodes.map(n => n.endOffsetMs).filter((n): n is number => n != null);
    const took = reached && starts.length && ends.length ? Math.max(...ends) - Math.min(...starts) : null;
    const [lx, ly] = iso(0, 0, z);
    const grid: LayerFloor["grid"] = [];
    for (let u = 95; u < W; u += 95) grid.push([...iso(u, 0, z), ...iso(u, D, z)] as [number, number, number, number]);
    scene.floors.push({
      id: `f${f}`, name: key ?? "Build and checks", reached, status,
      sub: `${done} of ${nodes.length} stage${nodes.length === 1 ? "" : "s"} done${took != null && status === "success" ? ` · ${flightDuration(took)}` : ""}`,
      points: [pt(0, 0, z), pt(W, 0, z), pt(W, D, z), pt(0, D, z)].join(" "), grid, labelX: lx - 150, labelY: ly,
    });

    const forward = f % 2 === 0;
    const start = forward ? 40 : W - 40, end = forward ? W - 40 : 40, dir = forward ? 1 : -1;
    const gates: FlightGateIn[] = []; const seen = new Set<string>();
    for (const n of nodes) for (const g of n.gates) { const k = `${g.kind}:${g.environment}:${g.requestId ?? ""}`; if (!seen.has(k)) { seen.add(k); gates.push(g); } }
    const portal = gates.length ? portalFor(`lg${f}`, gates, graph.observedAt, null) : null;
    const [sx, sy] = iso(start, mid, z);
    if (f > 0 && prevEnd) {
      const open = reached || (portal ? portal.state === "approved" : !blocked);
      scene.lifts.push({ id: `lift${f}`, x: prevEnd[0], y1: prevEnd[1], y2: sy, cy: r1((prevEnd[1] + sy) / 2), open: open && !blocked, gate: portal ? { state: portal.state, title: portal.title, sub: portal.sub, slots: portal.slots } : null });
      if (!cube && !blocked && !reached && portal && portal.state === "pending") cube = { x: prevEnd[0], y: prevEnd[1], label: sha, state: "waiting" };
    }

    const cols = [...new Set(nodes.map(n => n.column))].sort((a, b) => a - b);
    // Columns where stages run side by side get more of the floor, so their fan-out reads clearly.
    const weights = cols.map(c => (nodes.filter(n => n.column === c).length > 1 ? 2.2 : 1));
    const unit = Math.abs(end - start) / (weights.reduce((a, b) => a + b, 0) + 0.6);
    const edges: number[] = [0.3]; for (const wgt of weights) edges.push(edges[edges.length - 1] + wgt);
    const uOf = (i: number) => start + dir * unit * (edges[i] + weights[i] / 2);
    const jOf = (i: number) => (i <= 0 ? start : i >= cols.length ? end : start + dir * unit * edges[i]);
    cols.forEach((c, i) => {
      const inCol = nodes.filter(n => n.column === c).sort((a, b) => a.row - b.row);
      const shown = inCol.slice(0, MAX_PER_COLUMN);
      const u = uOf(i), delta = unit * weights[i] * 0.3;
      const crowded = cols.some(o => nodes.filter(n => n.column === o).length > 1);
      shown.forEach((n, j) => {
        const v = shown.length === 1 ? mid : mid + (j - (shown.length - 1) / 2) * Math.min(30, 78 / (shown.length - 1));
        const kind: TrackKind = n.status === "success" ? "done" : n.status === "running" ? "run" : n.status === "failed" ? "failed" : n.status === "skipped" || n.status === "cancelled" ? "idle" : "todo";
        scene.paths.push({ id: `p${f}-${i}-${j}`, kind, x: iso(u, v, z)[0], points: [pt(jOf(i), mid, z), pt(u - dir * delta, v, z), pt(u + dir * delta, v, z), pt(jOf(i + 1), mid, z)].join(" ") });
        const [x, y] = iso(u, v, z);
        const run = stageRunMs(n, graph.observedAt);
        const time = n.status === "success" ? flightDuration(run) : n.status === "running" ? `running ${flightDuration(run)}` : n.status === "failed" ? "failed" : n.status === "skipped" ? "skipped" : n.baselineMs != null ? `usually ${flightDuration(n.baselineMs)}` : null;
        // Side-by-side stages share one label so the floor stays readable; each dot still opens its own stage.
        const solo = inCol.length === 1;
        const group = !solo && j === 0;
        const groupMs = Math.max(0, ...inCol.map(o => stageRunMs(o, graph.observedAt)));
        const label = solo ? (n.title.length > 22 ? `${n.title.slice(0, 21).trimEnd()}…` : n.title) : group ? `${inCol.length} side by side` : null;
        scene.nodes.push({ id: `n${n.id}`, nodeId: n.id, x, y, kind: n.status === "success" ? "done" : n.status === "failed" ? "failed" : n.status === "running" ? "run" : "todo", label, time: solo ? time : group && inCol.every(o => o.status === "success") ? `longest ${flightDuration(groupMs)}` : null, below: solo && (crowded || i % 2 === 1), offset: solo && crowded ? 38 : 22, tip: [n.title, time ?? ""].filter(Boolean) });
        if (!cube && !blocked && n.status === "failed") cube = { x, y, label: sha, state: "failed" };
        if (!blocked && n.status === "running" && (!cube || cube.state === "moving")) cube = { x, y, label: sha, state: "moving" };
      });
    });
    const [ex, ey] = iso(end, mid, z);
    scene.nodes.push({ id: `e${f}a`, nodeId: null, x: sx, y: sy, kind: reached ? "done" : "todo", label: null, time: null, below: false, offset: 22, tip: [] });
    scene.nodes.push({ id: `e${f}b`, nodeId: null, x: ex, y: ey, kind: status === "success" ? "done" : "todo", label: null, time: null, below: false, offset: 22, tip: [] });
    if (!cube && !blocked && status !== "success" && status !== "skipped" && !reached) cube = { x: prevEnd ? prevEnd[0] : sx, y: prevEnd ? prevEnd[1] : sy, label: sha, state: "waiting" };
    if (status !== "success" && status !== "skipped") blocked = true;
    prevEnd = [ex, ey];
  });
  if (!cube && prevEnd && graph.run.status === "success") cube = { x: (prevEnd as [number, number])[0], y: (prevEnd as [number, number])[1], label: sha, state: "landed" };
  scene.cube = cube;
  return scene;
}
