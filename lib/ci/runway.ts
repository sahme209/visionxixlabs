/**
 * Runway: every test run on V19 Runners drawn at true time. A run starts in the holding band on top the
 * moment it is asked for, stays there as a dotted line for as long as it waits for a runner, then drops
 * onto the lane of the runner that took it and runs there as a solid bar. One look answers "were my tests
 * slow, or were they waiting?" and "which runner was busy with what". Pure layout: no I/O and no clock
 * of its own. Drawn by runwayRender.ts; RwData is declared here so no client imports server code.
 */
import { buildCloseUp, closeUpSpan, type CloseUp, type CloseUpStepInput, type CloseUpFact, type CloseUpTone } from "../closeUp/closeUp";
import { CI_SUPERSEDED_REASON, ciReasonLabel } from "./ciKernel";

export interface RwStepReport { name: string; status: string; durationMs: number | null }

/** One test run as the cockpit reads it (lib/ci/runwayRead.ts). Times are ISO strings. */
export interface RwJob {
  id: string; owner: string; name: string; commitSha: string; ref: string; prNumber: number | null; event: string;
  /** queued | running | succeeded | failed | cancelled | timed_out */
  status: string;
  serverId: string | null; createdAt: string; claimedAt: string | null; finishedAt: string | null;
  reason?: string | null; statusPosted?: string | null; githubDurationMs?: number | null;
  /** Steps as the runner reported them; only their durations are stored, not their start times. */
  steps?: readonly RwStepReport[] | null;
  /** Step names the repository's pipeline asked for, so a run that has not started still lists them. */
  pipelineSteps?: readonly string[];
}

export interface RwRunner { id: string; name: string; enabled: boolean; scope?: string }
export interface RwData { jobs: RwJob[]; runners: RwRunner[] }

export type RwTone = "none" | "ok" | "bad" | "run" | "wait";

export interface RwMark {
  id: string; tone: RwTone; label: string;
  /** The dotted wait in the holding band: from asked to taken (or to now, or to where it was dropped). */
  waitX0: number; waitX1: number; waitY: number; clippedStart: boolean;
  /** How the wait ended: a runner took it, it is still waiting, or it was dropped before any runner took it. */
  waitEnd: "taken" | "waiting" | "dropped";
  /** The solid run on its runner's lane; null when no runner took it. */
  run: { x0: number; x1: number; y: number; live: boolean } | null;
}

export interface RwLane { id: string; name: string; y: number; note: string; idle: boolean; off: boolean }
export interface RwTick { x: number; label: string }

export interface RwDetail {
  title: string; tone: CloseUpTone; steps: CloseUpStepInput[]; facts: (CloseUpFact | false | null)[];
  /** True when the same run can be queued again: it failed, timed out or was stopped, and no newer commit replaced it. */
  rerun: boolean;
}

export interface RwScene {
  width: number; height: number; railX0: number; railX1: number; nowX: number; nowLabel: string;
  holdY0: number; holdY1: number;
  ticks: RwTick[]; lanes: RwLane[]; marks: RwMark[];
  waiting: number; running: number; shown: number; hours: number;
  headline: string; sub: string;
  details: Record<string, RwDetail>;
}

export const RW_HOURS = [1, 6, 24] as const;
const LABEL_W = 176;
const NOTE_W = 176;
const TOP = 40;
const HOLD_ROW = 14;
const HOLD_ROWS_MAX = 4;
const LANE_H = 40;
const MIN = 60_000;
const TICK_STEPS = [5, 10, 15, 30, 60, 120, 240, 480];

const at = (v: string | null | undefined): number | null => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };

function clock(d: Date, timeZone?: string): string {
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, ...(timeZone ? { timeZone } : {}) });
}

function toneOf(status: string): RwTone {
  if (status === "succeeded") return "ok";
  if (status === "failed" || status === "timed_out") return "bad";
  if (status === "running") return "run";
  if (status === "queued") return "wait";
  return "none";
}

const RESULT: Record<string, string> = { queued: "waiting for a runner", running: "running", succeeded: "passed", failed: "failed", cancelled: "stopped", timed_out: "timed out" };
const what = (j: RwJob) => (j.prNumber !== null ? `${j.name} #${j.prNumber}` : `${j.name} ${j.ref}`);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

export interface RwInput {
  data: RwData; now: Date; width: number;
  /** How far back the picture reaches, in hours. */
  hours?: number;
  /** IANA zone for the clock labels; the viewer's own when absent. */
  timeZone?: string;
}

export function buildRunway(input: RwInput): RwScene {
  const now = input.now.getTime();
  const hours = Math.max(1, input.hours ?? 6);
  const width = Math.max(560, Math.round(input.width));
  const from = now - hours * 60 * MIN;
  const railX0 = LABEL_W; const railX1 = width - NOTE_W;
  const tx = (t: number) => railX0 + ((Math.min(Math.max(t, from), now) - from) / (now - from)) * (railX1 - railX0);

  // A run belongs to the window when any part of it (waiting or running) falls inside it.
  const jobs = input.data.jobs.flatMap((j) => {
    const created = at(j.createdAt); if (created === null) return [];
    const claimed = at(j.claimedAt); const finished = at(j.finishedAt);
    const open = j.status === "queued" || j.status === "running";
    const end = open ? now : finished ?? claimed ?? created;
    return end >= from && created <= now ? [{ j, created, claimed, finished, open, end }] : [];
  }).sort((a, b) => a.created - b.created || a.j.id.localeCompare(b.j.id));

  // Holding band: waits packed into as few rows as fit without touching.
  const rowEnds: number[] = [];
  const holdRow = jobs.map((job) => {
    const x0 = tx(job.created); const x1 = tx(job.claimed ?? job.end);
    let row = rowEnds.findIndex((endX) => endX + 10 <= x0);
    if (row < 0) row = rowEnds.length < HOLD_ROWS_MAX ? rowEnds.length : rowEnds.indexOf(Math.min(...rowEnds));
    rowEnds[row] = Math.max(x1, x0);
    return row;
  });
  const holdRows = Math.max(1, rowEnds.length);
  const holdY0 = TOP; const holdY1 = TOP + holdRows * HOLD_ROW + 12;

  // Lanes: every runner switched on for tests, plus any runner that took a run in this window.
  const used = new Set(jobs.map((x) => x.j.serverId).filter((id): id is string => Boolean(id)));
  const known = input.data.runners.filter((r) => r.enabled || used.has(r.id));
  const unknown = [...used].filter((id) => !known.some((r) => r.id === id));
  const laneList = [...known.map((r) => ({ id: r.id, name: r.name, off: !r.enabled })), ...unknown.map((id) => ({ id, name: "A removed runner", off: true }))];
  const laneY = (i: number) => holdY1 + 12 + i * LANE_H + LANE_H / 2;
  const lanes: RwLane[] = laneList.map((lane, i) => {
    const mine = jobs.filter((x) => x.j.serverId === lane.id && x.claimed !== null);
    const busy = mine.reduce((sum, x) => sum + Math.max(0, Math.min(x.finished ?? now, now) - Math.max(x.claimed as number, from)), 0);
    const note = mine.length === 0 ? (lane.off ? "Switched off" : "Idle in this window") : `${mine.length} ${mine.length === 1 ? "run" : "runs"} · busy ${closeUpSpan(busy)}`;
    return { id: lane.id, name: lane.name, y: laneY(i), note, idle: mine.length === 0, off: lane.off };
  });

  const details: Record<string, RwDetail> = {};
  const marks: RwMark[] = jobs.map((x, i) => {
    const { j } = x;
    const lane = j.serverId ? lanes.find((l) => l.id === j.serverId) : undefined;
    const tone = toneOf(j.status);
    const waitMs = (x.claimed ?? x.end) - x.created;
    const runMs = x.claimed !== null ? (x.finished ?? now) - x.claimed : null;
    const run = x.claimed !== null && lane ? { x0: tx(x.claimed), x1: Math.max(tx(x.claimed) + 3, tx(x.finished ?? now)), y: lane.y, live: j.status === "running" } : null;
    const label = `${what(j)}, ${RESULT[j.status] ?? j.status}: waited ${closeUpSpan(waitMs)}${runMs !== null ? `, ${j.status === "running" ? "running for" : "ran"} ${closeUpSpan(runMs)}` : ""}`;
    details[j.id] = detailOf(j, lane?.name ?? null, waitMs, runMs, tone);
    return {
      id: j.id, tone, label,
      waitX0: tx(x.created), waitX1: tx(x.claimed ?? x.end), waitY: holdY0 + 10 + holdRow[i]! * HOLD_ROW, clippedStart: x.created < from,
      waitEnd: x.claimed !== null ? "taken" : j.status === "queued" ? "waiting" : "dropped",
      run,
    };
  });

  const span = now - from;
  const stepMin = TICK_STEPS.find((m) => ((m * MIN) / span) * (railX1 - railX0) >= 64) ?? 480;
  const ticks: RwTick[] = [];
  const first = Math.ceil(from / (stepMin * MIN)) * stepMin * MIN;
  for (let t = first; t < now; t += stepMin * MIN) if (tx(now) - tx(t) > 36) ticks.push({ x: tx(t), label: clock(new Date(t), input.timeZone) });

  const waiting = jobs.filter((x) => x.j.status === "queued").length;
  const running = jobs.filter((x) => x.j.status === "running").length;
  const taken = jobs.filter((x) => x.claimed !== null).map((x) => (x.claimed as number) - x.created);
  const longestWaiting = Math.max(0, ...jobs.filter((x) => x.j.status === "queued").map((x) => now - x.created));
  const headline = waiting > 0
    ? `${waiting} test ${waiting === 1 ? "run is" : "runs are"} waiting for a runner`
    : running > 0 ? `${running} test ${running === 1 ? "run is" : "runs are"} running, none waiting` : "No test run is waiting for a runner";
  const windowWord = hours === 1 ? "the last hour" : `the last ${hours} hours`;
  const sub = jobs.length === 0
    ? `No test runs in ${windowWord}.`
    : waiting > 0
      ? `The longest has waited ${closeUpSpan(longestWaiting)}. ${jobs.length} ${jobs.length === 1 ? "run" : "runs"} in ${windowWord}.`
      : taken.length > 0
        ? `In ${windowWord}: ${jobs.length} ${jobs.length === 1 ? "run" : "runs"}, a runner took a typical one after ${closeUpSpan(median(taken))}, the slowest after ${closeUpSpan(Math.max(...taken))}.`
        : `In ${windowWord}: ${jobs.length} ${jobs.length === 1 ? "run" : "runs"}, none taken by a runner.`;
  const height = (lanes.length > 0 ? laneY(lanes.length - 1) + LANE_H / 2 : holdY1 + 12) + 8;
  return { width, height, railX0, railX1, nowX: tx(now), nowLabel: clock(input.now, input.timeZone), holdY0, holdY1, ticks, lanes, marks, waiting, running, shown: jobs.length, hours, headline, sub, details };
}

const STEP_WORD: Record<string, string> = { succeeded: "passed", failed: "failed", skipped: "skipped", running: "running", timed_out: "timed out" };

/**
 * Whether "Run tests again" is worth offering for a run. It mirrors the server's own refusals
 * (ciRerunRefusal in ciKernel.ts), which still decide: not while it waits or runs, not after it passed,
 * not when a newer commit replaced it, and not without a pipeline to run.
 */
export function rwMayRerun(j: Pick<RwJob, "status" | "reason" | "pipelineSteps">): boolean {
  if (j.status !== "failed" && j.status !== "timed_out" && j.status !== "cancelled") return false;
  if (j.reason === CI_SUPERSEDED_REASON) return false;
  return (j.pipelineSteps?.length ?? 0) > 0;
}

function detailOf(j: RwJob, runner: string | null, waitMs: number, runMs: number | null, tone: RwTone): RwDetail {
  const sha = j.commitSha.slice(0, 7);
  const steps: CloseUpStepInput[] = [{
    at: j.createdAt, label: j.prNumber !== null ? `Tests asked for pull request #${j.prNumber}` : `Tests asked for a push to ${j.ref}`,
    by: "V19, when GitHub reported the commit", note: `${j.owner}/${j.name} at ${sha}`,
  }];
  const reason = ciReasonLabel(j.reason);
  const reasonNote = reason ? `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.` : undefined;
  if (j.claimedAt) {
    steps.push({ at: j.claimedAt, label: "A runner took it", by: runner ?? "A removed runner", tone: "ok" });
    if (j.status === "running") steps.push({ label: "The runner reports the result", by: runner ?? undefined, planned: true });
    else steps.push({ at: j.finishedAt, label: j.status === "succeeded" ? "Tests passed" : j.status === "failed" ? "Tests failed" : j.status === "timed_out" ? "Tests timed out" : "Stopped", by: j.status === "cancelled" ? undefined : runner ?? undefined, note: reasonNote, tone: j.status === "succeeded" ? "ok" : j.status === "cancelled" ? "none" : "bad" });
  } else if (j.status === "queued") {
    steps.push({ label: "A runner takes it", note: "It waits until a runner that tests this kind of commit is free.", tone: "wait", planned: true });
  } else {
    steps.push({ at: j.finishedAt, label: "Dropped before any runner took it", note: reasonNote });
  }
  const reported = j.steps ?? [];
  const names = j.pipelineSteps && j.pipelineSteps.length >= reported.length ? j.pipelineSteps : reported.map((s) => s.name);
  const stepFacts: CloseUpFact[] = names.map((name, i) => {
    const r = reported[i];
    const word = r ? STEP_WORD[r.status] ?? r.status : j.status === "queued" || j.status === "running" ? "not started" : "did not run";
    const took = r && r.durationMs !== null && r.status !== "skipped" ? `${r.status === "running" ? " for " : r.status === "succeeded" ? " in " : " after "}${closeUpSpan(r.durationMs)}` : "";
    return { label: `Step ${i + 1} of ${names.length} · ${name}`, value: `${word.charAt(0).toUpperCase()}${word.slice(1)}${took}` };
  });
  return {
    title: `${j.owner}/${j.name} · ${j.prNumber !== null ? `pull request #${j.prNumber}` : j.ref} · ${RESULT[j.status] ?? j.status}`,
    tone: tone === "ok" ? "ok" : tone === "bad" ? "bad" : tone === "wait" ? "wait" : "none",
    rerun: rwMayRerun(j),
    steps,
    facts: [
      { label: j.claimedAt ? "Waited for a runner" : j.status === "queued" ? "Waiting so far" : "Waited", value: closeUpSpan(waitMs) },
      runMs !== null && { label: j.status === "running" ? "Running for" : "Ran for", value: closeUpSpan(runMs) },
      ...stepFacts,
      names.length > 0 && { label: "Step times", value: "Runners report how long each step took, not when it started." },
      typeof j.githubDurationMs === "number" && j.githubDurationMs > 0 && { label: "GitHub Actions, same commit", value: closeUpSpan(j.githubDurationMs) },
      j.statusPosted === "posted" && { label: "Result on GitHub", value: "Posted as v19/tests" },
      j.statusPosted === "not_posted" && { label: "Result on GitHub", value: "Not posted" },
      { label: "Commit", value: j.commitSha, mono: true },
      { label: "Record", value: j.id, mono: true },
    ],
  };
}

/** The close-up of one test run: asked, taken, finished, to the second, with each step's reported time. */
export function rwCloseUp(scene: RwScene, id: string, now: Date, timeZone?: string): CloseUp | null {
  const d = scene.details[id];
  if (!d) return null;
  return buildCloseUp({ id, kicker: "One test run", title: d.title, tone: d.tone, steps: d.steps, facts: d.facts, now, timeZone });
}
