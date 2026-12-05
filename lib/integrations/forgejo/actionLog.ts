/**
 * Turns a job's plain-text log (Forgejo / Gitea runner format) into steps
 * the cockpit can fold and search: "Set up job", one section per step, and
 * "Complete job", each with its lines, timing and whether it failed. Pure.
 *
 * Runner lines look like `2026-12-05T09:15:38.3590336Z ⭐ Run Main Build`,
 * with `✅  Success - Main Build` / `❌  Failure - Main Build` after each
 * step and `🏁  Job succeeded` / `🏁  Job failed` at the end.
 */

export const MAX_LOG_LINES = 50_000;

/** "runner" lines are the runner's own bookkeeping (expressions, script paths); the cockpit hides them unless asked. */
export type LogLineKind = "plain" | "command" | "group" | "error" | "warning" | "runner";

export interface LogLine { number: number; time: string | null; text: string; kind: LogLineKind }

export interface LogSection {
  title: string;
  status: "success" | "failure" | "skipped" | "unknown";
  lines: LogLine[];
  startedAt: string | null;
  endedAt: string | null;
}

export interface ParsedJobLog {
  sections: LogSection[];
  result: "succeeded" | "failed" | null;
  lineCount: number;
  truncated: boolean;
}

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007/g;
const STAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) ?(.*)$/;
const STEP_START = /^⭐\s+Run (?:Main|Pre|Post) (.+)$/u;
const STEP_END = /^(✅|❌|⏭️?)\s+(Success|Failure|Skipped)\s+-\s+(?:Main|Pre|Post) (.+?)(?: \[[^\]]*\])?$/u;
const JOB_END = /^🏁\s+Job (succeeded|failed)/u;
const CLEANUP = /^Cleaning up container for job /;
const ERROR = /^(::error\b|##\[error\]|Error:|ERROR\b|error:|npm ERR!|FAIL\b|fatal:|Traceback \(most recent call last\))/;
const RUNNER = /^(evaluating expression |expression '.*' (evaluated|rewritten) to |Wrote command |workflow prepared$|.+ received task \d+ of job |Job '.+' (failed|succeeded)$)/;
const WARNING = /^(::warning\b|##\[warning\]|Warning:|WARN\b|warning:)/;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

function kindOf(text: string): { kind: LogLineKind; text: string } {
  if (text.startsWith("::group::")) return { kind: "group", text: text.slice(9) };
  if (text.startsWith("##[group]")) return { kind: "group", text: text.slice(9) };
  if (text === "::endgroup::" || text === "##[endgroup]") return { kind: "group", text: "" };
  if (RUNNER.test(text)) return { kind: "runner", text };
  if (text.startsWith("[command]")) return { kind: "command", text: text.slice(9) };
  if (ERROR.test(text)) return { kind: "error", text: text.replace(/^::error[^:]*::/, "").replace(/^##\[error\]/, "") };
  if (WARNING.test(text)) return { kind: "warning", text: text.replace(/^::warning[^:]*::/, "").replace(/^##\[warning\]/, "") };
  return { kind: "plain", text };
}

export function parseJobLog(raw: string): ParsedJobLog {
  const all = raw.replace(/\r\n?/g, "\n").split("\n");
  if (all.length && all[all.length - 1] === "") all.pop();
  const truncated = all.length > MAX_LOG_LINES;
  const rows = truncated ? all.slice(all.length - MAX_LOG_LINES) : all;
  const sections: LogSection[] = [];
  let current: LogSection = { title: "Set up job", status: "success", lines: [], startedAt: null, endedAt: null };
  sections.push(current);
  let result: ParsedJobLog["result"] = null;
  let number = truncated ? all.length - MAX_LOG_LINES : 0;

  const open = (title: string, time: string | null) => {
    if (current.lines.length === 0 && current.title === "Set up job" && sections.length === 1 && current.startedAt === null) {
      current.title = title;
      current.status = "unknown";
      current.startedAt = time;
      return;
    }
    current.endedAt ??= time;
    current = { title, status: "unknown", lines: [], startedAt: time, endedAt: null };
    sections.push(current);
  };

  for (const row of rows) {
    number += 1;
    const stamped = STAMP.exec(row);
    const time = stamped ? stamped[1] : null;
    const text = stripAnsi(stamped ? stamped[2] : row);
    current.startedAt ??= time;

    const start = STEP_START.exec(text);
    if (start) { open(start[1].trim(), time); continue; }
    const end = STEP_END.exec(text);
    if (end) {
      const status = end[2] === "Success" ? "success" : end[2] === "Failure" ? "failure" : "skipped";
      const section = [...sections].reverse().find((candidate) => candidate.title === end[3].trim()) ?? current;
      section.status = status;
      section.endedAt = time;
      continue;
    }
    const job = JOB_END.exec(text);
    if (job) {
      result = job[1] === "succeeded" ? "succeeded" : "failed";
      current.endedAt ??= time;
      if (current.title === "Complete job") current.status = result === "succeeded" ? "success" : "failure";
      continue;
    }
    if (CLEANUP.test(text) && current.title !== "Complete job") open("Complete job", time);

    const line = kindOf(text);
    if (line.kind === "group" && line.text === "") continue;
    current.lines.push({ number, time, text: line.text, kind: line.kind });
    if (line.kind === "error" && current.status === "unknown") current.status = "failure";
  }

  // Steps the runner never closed: a finished job tells us how the last one ended.
  for (const section of sections) {
    if (section.status !== "unknown") continue;
    if (result === "succeeded") section.status = "success";
    else if (result === "failed" && section === [...sections].reverse().find((candidate) => candidate.title !== "Complete job")) section.status = "failure";
  }
  const last = sections[sections.length - 1];
  if (last.title === "Complete job" && last.status === "unknown" && result) last.status = result === "succeeded" ? "success" : "failure";
  return { sections, result, lineCount: all.length, truncated };
}

/** Seconds between two runner timestamps, or null. */
export function secondsBetween(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const a = Date.parse(start);
  const b = Date.parse(end);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? Math.round((b - a) / 1000) : null;
}

/** "45s", "3m 05s", "1h 02m". */
export function formatDuration(seconds: number | null): string {
  if (seconds === null) return "";
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(seconds / 3600)}h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}m`;
}
