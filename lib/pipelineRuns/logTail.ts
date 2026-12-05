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
  /** Lines GitHub marked with ##[warning] (up to 20), oldest first. */
  warnings: string[];
  /** True when the log had more lines than are shown. */
  truncated: boolean;
}

/** One job's log tail as the run map shows it, or one step's part of it. */
export interface JobLog extends LogTail {
  jobId: number;
  jobName: string;
  failedStep: string | null;
  url: string | null;
  /** Set when the log was cut to one step. */
  step: { number: number; name: string } | null;
  /** True while the job is still running, so more output can follow. */
  live: boolean;
}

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
  const marked = (kind: string) => meaningful
    .filter((l) => l.startsWith(`##[${kind}]`))
    .map((l) => l.slice(`##[${kind}]`.length).trim() || (kind === "error" ? "Error" : "Warning"))
    .slice(-MAX_ERRORS);
  const lines = meaningful.slice(-maxLines).map((l) => l.replace(/^##\[(error|warning|notice|debug|command)\]/, (_, kind: string) => `${kind}: `));
  return { lines, errors: marked("error"), warnings: marked("warning"), truncated: meaningful.length > maxLines };
}

const LINE_TIME = /^\uFEFF?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)/;

/**
 * Keeps the part of a job log written while one step ran. GitHub stamps every
 * log line with a time and reports each step's start and end to the second, so
 * the slice runs from the step's start to the end of its last second. Lines
 * without a time stay with the line above them.
 */
export function sliceLogByTime(text: string, startedAt: string, completedAt: string | null): { text: string; reachedStart: boolean } {
  const start = Date.parse(startedAt);
  const end = completedAt ? Date.parse(completedAt) + 1000 : Infinity;
  if (!Number.isFinite(start)) return { text: "", reachedStart: false };
  const out: string[] = [];
  let keep = false;
  let firstTime: number | null = null;
  for (const line of text.split(/\r?\n/)) {
    const match = LINE_TIME.exec(line);
    if (match) {
      const t = Date.parse(match[1]);
      if (firstTime === null && Number.isFinite(t)) firstTime = t;
      keep = t >= start && t < end;
    }
    if (keep) out.push(line);
  }
  return { text: out.join("\n"), reachedStart: firstTime !== null && firstTime <= start };
}

const MAX_TEST_NAME = 200;
const TEST_FAILURE_PATTERNS: RegExp[] = [
  // Vitest: " FAIL  path/to/file.test.ts > suite > test"
  /^\s*(?:×\s*)?FAIL\s+(\S+\.(?:[cm]?[jt]sx?)\s+>\s+.+?)(?:\s+\d+(?:\.\d+)?\s*m?s)?$/,
  // Jest: "  ● Suite › test"
  /^\s*●\s+(.+›.+)$/,
  // pytest: "FAILED tests/test_x.py::test_name - AssertionError"
  /^FAILED\s+(\S+::\S+)/,
  // Go: "--- FAIL: TestName (0.01s)"
  /^\s*--- FAIL:\s+(\S+)/,
  // RSpec: "rspec ./spec/x_spec.rb:12 # description"
  /^rspec\s+(\.\/\S+:\d+)/,
  // Maven Surefire / JUnit: "[ERROR]   FooTest.bar:42 expected"
  /^\[ERROR\]\s+(\w+(?:Test|Tests|IT)\.\w+)(?::\d+)?\b/,
];

/**
 * Names of the tests a log reports as failed (Vitest, Jest, pytest, Go, RSpec, Maven), in order and
 * without repeats, at most 20. Only lines the test runner itself printed are read; nothing is guessed.
 */
export function failingTestNames(text: string): string[] {
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanLogLine(raw);
    for (const re of TEST_FAILURE_PATTERNS) {
      const m = re.exec(line);
      if (m) { seen.add(m[1].trim().slice(0, MAX_TEST_NAME)); break; }
    }
    if (seen.size >= 20) break;
  }
  return [...seen];
}
