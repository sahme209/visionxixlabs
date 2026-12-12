/**
 * Deploy lanes — words and tones shared by the cockpit and desktop "Who's deploying" boards, so both
 * apps say exactly the same thing. Pure; no React, no I/O.
 */
import { durationWords, externalProviderLabel, MAX_HOLD_MINUTES, MIN_HOLD_MINUTES, ordinal, type DeployLaneBoard, type LaneBoardEntry, type TimelineEntry } from "./laneKernel";

export type BoardEnvironment = DeployLaneBoard["environments"][number];
export type LaneTone = "running" | "success" | "attention" | "failed" | "idle";

/** Board payload as the apps receive it (the board plus whether this person manages lanes). */
export type LaneBoardData = DeployLaneBoard & { canManage: boolean };
export interface LaneTimelineData { environment: { id: string; name: string }; entries: TimelineEntry[] }

/** Longest-hold choices offered in the setting (minutes). */
export const HOLD_CHOICES: readonly number[] = [15, 30, 60, 120, 240, 480].filter((m) => m >= MIN_HOLD_MINUTES && m <= MAX_HOLD_MINUTES);

export function laneTone(env: BoardEnvironment): LaneTone {
  if (env.overlap) return "failed";
  if (env.holder?.state === "active" || env.running.length) return "running";
  if (env.holder?.state === "turn" || env.queue.length) return "attention";
  return "idle";
}

export function laneStatusWord(env: BoardEnvironment): string {
  if (env.overlap) return "Overlap";
  if (env.holder?.state === "active" || env.running.length) return "Deploying";
  if (env.holder?.state === "turn") return env.holder.source === "github_run" && env.needsApproval ? "Awaiting approval" : "Turn given";
  if (env.queue.length) return "Line waiting";
  return "Free";
}

export function laneModeWord(env: Pick<BoardEnvironment, "mode" | "maxHoldMinutes">): string {
  if (env.mode === "one_per_repository") return `One at a time per repository · longest hold ${durationWords(env.maxHoldMinutes)}`;
  return env.mode === "one_at_a_time" ? `One at a time · longest hold ${durationWords(env.maxHoldMinutes)}` : "Several at once";
}

export function entrySource(e: Pick<LaneBoardEntry, "source" | "runId" | "isRollback" | "inSlot" | "slotHeld"> & { provider?: string | null }): string {
  const base = e.source === "github_run" ? `GitHub run${e.runId ? ` ${e.runId}` : ""}` : e.source === "external_gate" ? `${externalProviderLabel(e.provider)} run` : e.source === "pipeline" ? `Pipeline${e.runId ? ` ${e.runId.length > 40 ? `${e.runId.slice(0, 39)}…` : e.runId}` : ""}` : "V19 deploy";
  return e.isRollback ? `${base} · rollback` : e.slotHeld ? `${base} · waiting for a booked slot` : e.inSlot ? `${base} · in ${e.source === "v19_deploy" ? "their" : "a"} booked slot` : base;
}

export function entryWait(e: Pick<LaneBoardEntry, "position" | "minutes">): string {
  return e.position === null ? `for ${durationWords(e.minutes)}` : `waiting ${durationWords(e.minutes)}`;
}

export function entryPlace(e: Pick<LaneBoardEntry, "position">): string {
  return e.position === null ? "Now" : e.position === 1 ? "Next" : ordinal(e.position);
}

/** Can this person take the entry out (their own place) or release it (owners/admins)? */
export function releaseLabel(e: Pick<LaneBoardEntry, "mine" | "position">, canManage: boolean): string | null {
  if (e.position === null) return canManage ? "Release hold" : null;
  if (e.mine) return "Leave line";
  return canManage ? "Remove" : null;
}

export function boardSummary(board: Pick<LaneBoardData, "environments" | "conflicts">): string {
  const deploying = board.environments.filter((e) => e.holder?.state === "active" || e.running.length).length;
  const waiting = board.environments.reduce((n, e) => n + e.queue.length, 0);
  const lanes = board.environments.filter((e) => e.mode !== "off").length;
  const parts = [
    deploying ? `${deploying} ${deploying === 1 ? "environment" : "environments"} deploying` : "Nothing deploying",
    waiting ? `${waiting} waiting` : null,
    `${lanes} of ${board.environments.length} one at a time`,
    board.conflicts.length ? `${board.conflicts.length} ${board.conflicts.length === 1 ? "conflict" : "conflicts"} in 24 h` : null,
  ];
  return parts.filter(Boolean).join(" · ");
}

export const TIMELINE_TONE_WORD: Record<TimelineEntry["tone"], string> = { neutral: "", good: "Done", bad: "Conflict or failure", attention: "Needs a look" };

/** "14:05" today, "Tue 14:05" this week, "3 Dec 14:05" older — in the viewer's own time zone. */
export function timelineTime(iso: string, now: Date): string {
  const d = new Date(iso);
  const hm = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return hm;
  if (now.getTime() - d.getTime() < 6 * 86_400_000) return `${d.toLocaleDateString(undefined, { weekday: "short" })} ${hm}`;
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })} ${hm}`;
}

export const LANE_ERRORS: Record<string, string> = {
  deploy_lanes_unavailable: "Deploy lanes could not be read. Try again in a moment.",
  environment_not_found: "This environment no longer exists. Refresh.",
  claim_not_found: "That place in line has already ended. Refresh.",
  forbidden: "Only owners and admins can change this.",
  invalid_lane_mode: "Choose one at a time, one at a time per repository, or several at once.",
  invalid_max_hold: `The longest hold must be between ${MIN_HOLD_MINUTES} and ${MAX_HOLD_MINUTES} minutes.`,
};
