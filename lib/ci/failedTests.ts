/**
 * Which tests failed, read from the end of a V19 Runner log. Pure: no I/O.
 *
 * The runner reports steps, not tests, so "Test failed" used to be all V19 could say. Most test tools print one line
 * per failing test in a known shape; this reads those lines (Vitest, Jest, pytest, Go, Cargo, RSpec, Maven Surefire
 * and dotnet test) so the pull request can name the tests without anyone opening the log.
 *
 * Honesty rules: it only repeats names the log itself calls failing. Finding none is `null` (nothing to say), never
 * "no tests failed". The log is a tail, so when it was cut the list says there may be more.
 */
import { CI_ATTEMPT_LOG_BYTES, CI_LOG_TAIL_CHARS } from "./ciKernel";

export const FAILED_TESTS_SHOWN = 10;
const NAME_MAX = 200;
const FILE_MAX = 200;
/** Lines longer than this are not test names (minified output, data dumps). */
const LINE_MAX = 600;

export interface FailedTest {
  /** The test's name as the tool printed it. null when a whole file failed to run. */
  name: string | null;
  /** The file (or file:line) when the tool printed one. */
  file: string | null;
}

export interface FailedTests {
  /** The first failing tests, in the order the log names them. At most `FAILED_TESTS_SHOWN`. */
  tests: FailedTest[];
  /** How many more the log names beyond `tests`. */
  more: number;
  /** The log V19 keeps was cut, so tests that failed earlier in the run may be missing. */
  partial: boolean;
  /** One sentence for the pull request. */
  summary: string;
}

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

/** Jest prints sections that start like a failing test but aren't one. */
const JEST_NOT_A_TEST = /^(Console|Test suite failed to run|Cannot log after tests are done|Validation (Error|Warning)|Deprecation Warning)\b/;

/**
 * Reads the failing tests a log names. `logLimit` is the size the log is cut to (200 KB for a job, 16 KB for an
 * earlier attempt); a log at that size is treated as cut.
 */
export function failedTestsFromLog(log: string | null | undefined, options: { logLimit?: number } = {}): FailedTests | null {
  if (!log) return null;
  const limit = options.logLimit ?? CI_LOG_TAIL_CHARS;
  const found = new Map<string, FailedTest>();
  /** Files a tool called failing as a whole; only kept when no test of that file is named. */
  const failedFiles: string[] = [];
  let jestFile: string | null = null;
  const add = (name: string | null, file: string | null) => {
    const test = { name: name ? clip(name.trim(), NAME_MAX) : null, file: file ? clip(file.trim(), FILE_MAX) : null };
    if (!test.name && !test.file) return;
    const key = `${test.file ?? ""}\u0000${test.name ?? ""}`;
    if (!found.has(key)) found.set(key, test);
  };

  for (const raw of log.split("\n")) {
    if (raw.length > LINE_MAX) continue;
    const line = raw.replace(ANSI, "").replace(/\r$/, "");
    let m: RegExpMatchArray | null;

    // Vitest: " FAIL  src/a.test.ts > suite > name" (a test) or " FAIL  src/a.test.ts [ src/a.test.ts ]" (the file).
    // Jest: "FAIL src/a.test.js" (the file; its tests follow as "● suite › name").
    if ((m = line.match(/^\s*FAIL\s+(?:\|[^|]+\|\s+)?(\S+\.[A-Za-z0-9]+)(?:\s+>\s+(.+?))?(?:\s+\[.*\])?(?:\s+\(?[\d.]+\s*m?s\)?)?\s*$/))) {
      const file = m[1]!;
      if (m[2]) add(m[2], file);
      else { failedFiles.push(file); jestFile = file; }
      continue;
    }
    if ((m = line.match(/^\s{0,4}●\s+(.+?)\s*$/))) {
      const name = m[1]!;
      if (/^Test suite failed to run\b/.test(name)) { if (jestFile) failedFiles.push(jestFile); }
      else if (!JEST_NOT_A_TEST.test(name)) add(name, jestFile);
      continue;
    }
    // pytest short summary: "FAILED tests/test_a.py::TestX::test_y - AssertionError: …" (ERROR for a broken fixture or import).
    if ((m = line.match(/^(?:FAILED|ERROR)\s+(\S+?\.py)(?:::(\S+?))?(?:\s+-\s.*)?\s*$/))) {
      if (m[2]) add(m[2].replace(/::/g, " > "), m[1]!);
      else failedFiles.push(m[1]!);
      continue;
    }
    // Go: "--- FAIL: TestName (0.01s)", subtests indented as "    --- FAIL: TestName/case (0.00s)".
    if ((m = line.match(/^\s*--- FAIL:\s+(\S+)\s+\(/))) { add(m[1]!, null); continue; }
    // Cargo: "test module::name ... FAILED".
    if ((m = line.match(/^test\s+(\S+)\s+\.\.\.\s+FAILED\s*$/))) { add(m[1]!, null); continue; }
    // RSpec: "rspec ./spec/a_spec.rb:12 # Thing does something".
    if ((m = line.match(/^rspec\s+(\S+:\d+)\s+#\s+(.+?)\s*$/))) { add(m[2]!, m[1]!); continue; }
    // Maven Surefire: "[ERROR]   CalculatorTest.adds:15 expected: <3> but was: <2>".
    if ((m = line.match(/^\[ERROR\]\s{2,}((?:[A-Za-z_$][\w$]*\.)+[A-Za-z_$][\w$]*):\d+\b/))) { add(m[1]!, null); continue; }
    // dotnet test: "  Failed Namespace.Class.Method [12 ms]".
    if ((m = line.match(/^\s*Failed\s+((?:[A-Za-z_][\w`]*\.)+[A-Za-z_][\w`]*(?:\(.*\))?)\s+\[\s*[\d.<]+\s*m?s\]\s*$/))) { add(m[1]!, null); continue; }
  }

  // Go reports a parent test as failed whenever a subtest failed: keep the subtests, drop the parent.
  const names = [...found.values()];
  const all = names.filter((test) => test.file !== null || !names.some((other) => other !== test && other.file === null && other.name!.startsWith(`${test.name}/`)));
  // A file that failed as a whole only counts when none of its tests is named (it didn't get as far as running them).
  for (const file of new Set(failedFiles)) {
    if (!all.some((test) => test.file === clip(file, FILE_MAX))) all.push({ name: null, file: clip(file, FILE_MAX) });
  }
  if (!all.length) return null;

  const tests = all.slice(0, FAILED_TESTS_SHOWN);
  const partial = log.length >= limit - 64;
  return { tests, more: all.length - tests.length, partial, summary: failedTestsSummary(all, partial, limit) };
}

function failedTestsSummary(all: readonly FailedTest[], partial: boolean, limit: number): string {
  const named = all.filter((test) => test.name !== null).length;
  const files = all.length - named;
  const parts = [
    named ? `${named} failing ${named === 1 ? "test" : "tests"}` : null,
    files ? `${files} ${files === 1 ? "file" : "files"} that didn't run` : null,
  ].filter(Boolean).join(" and ");
  const kept = limit <= CI_ATTEMPT_LOG_BYTES ? `${Math.round(CI_ATTEMPT_LOG_BYTES / 1024)} KB` : "200 KB";
  return `The log names ${parts}.${partial ? ` V19 keeps the last ${kept} of the log, so there may be more.` : ""}`;
}

/** How one failing test reads on a row: "suite > name in src/a.test.ts", or "src/a.test.ts didn't run". */
export function failedTestLabel(test: FailedTest): string {
  if (test.name === null) return `${test.file} didn't run`;
  return test.file ? `${test.name} · ${test.file}` : test.name;
}

/**
 * The failing tests to show for a job: from its own log when it failed or timed out; for a flaky pass, from the
 * first failed attempt that names any (those are the tests that flaked). null when there is nothing to name.
 */
export function failedTestsForJob(job: { status: string; logTail: string | null; attempts?: ReadonlyArray<{ attempt: number; status: string; logTail: string | null }> }): (FailedTests & { attempt: number | null }) | null {
  if (job.status === "failed" || job.status === "timed_out") {
    const tests = failedTestsFromLog(job.logTail);
    return tests ? { ...tests, attempt: null } : null;
  }
  if (job.status !== "succeeded") return null;
  for (const attempt of job.attempts ?? []) {
    if (attempt.status !== "failed" && attempt.status !== "timed_out") continue;
    const tests = failedTestsFromLog(attempt.logTail, { logLimit: CI_ATTEMPT_LOG_BYTES });
    if (tests) return { ...tests, attempt: attempt.attempt };
  }
  return null;
}
