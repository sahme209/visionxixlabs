/**
 * Pipeline run map — failure log tail (pure, no I/O).
 *
 * Turns a raw GitHub Actions job log into the few lines a person needs to see
 * why a step failed: the end of the log plus every line GitHub marked as an
 * error, without timestamps or terminal colour codes. GitHub already masks the
 * repository's secrets in its logs; nothing here un-masks or adds anything.
 */

export interface LogTail {
  /** The last lines of the log, oldest first. */
  lines: string[];
  /** Lines GitHub marked with ##[error] (up to 20), oldest first. */
  errors: string[];
  /** True when the log had more lines than are shown. */
  truncated: boolean;
}

/** One job's log tail as the run map shows it. */
export interface JobLog extends LogTail { jobId: number; jobName: string; failedStep: string | null; url: string | null }

export const LOG_TAIL_LINES = 80;
const MAX_LINE_CHARS = 400;
const MAX_ERRORS = 20;

const TIMESTAMP = /^﻿?\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/;
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

export function cleanLogLine(raw: string): string {
  const line = raw.replace(TIMESTAMP, "").replace(ANSI, "").replace(CONTROL, "").trimEnd();
  return line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line;
}

/** Workflow-command noise that says nothing about the failure. */
function isNoise(line: string): boolean {
  return /^##\[(group|endgroup)\]/.test(line) || line === "";
}

export function extractLogTail(text: string, maxLines = LOG_TAIL_LINES): LogTail {
  const all = text.split(/\r?\n/).map(cleanLogLine);
  const meaningful = all.filter((l) => !isNoise(l));
  const errors = meaningful
    .filter((l) => l.startsWith("##[error]"))
    .map((l) => l.slice("##[error]".length).trim() || "Error")
    .slice(-MAX_ERRORS);
  const lines = meaningful.slice(-maxLines).map((l) => l.replace(/^##\[(error|warning|notice|debug|command)\]/, (_, kind: string) => `${kind}: `));
  return { lines, errors, truncated: meaningful.length > maxLines };
}
