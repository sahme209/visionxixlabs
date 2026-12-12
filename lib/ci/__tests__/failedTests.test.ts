import { describe, expect, it } from "vitest";
import { FAILED_TESTS_SHOWN, failedTestLabel, failedTestsForJob, failedTestsFromLog } from "../failedTests";

describe("failedTestsFromLog", () => {
  it("names Vitest's failing tests with their file, colour codes and all", () => {
    const log = [
      " \u001b[31m❯\u001b[39m src/math.test.ts (3 tests | 2 failed) 12ms",
      "⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯",
      " \u001b[41m FAIL \u001b[49m src/math.test.ts > add > carries over ten",
      "AssertionError: expected 11 to be 12",
      " FAIL  src/math.test.ts > add > handles negatives",
      " FAIL  src/math.test.ts > add > carries over ten",
    ].join("\n");
    const out = failedTestsFromLog(log)!;
    expect(out.tests).toEqual([
      { name: "add > carries over ten", file: "src/math.test.ts" },
      { name: "add > handles negatives", file: "src/math.test.ts" },
    ]);
    expect(out.summary).toBe("The log names 2 failing tests.");
    expect(out.partial).toBe(false);
  });

  it("says a file didn't run when the tool only names the file", () => {
    const out = failedTestsFromLog(" FAIL  src/broken.test.ts [ src/broken.test.ts ]\nError: Cannot find module './gone'")!;
    expect(out.tests).toEqual([{ name: null, file: "src/broken.test.ts" }]);
    expect(out.summary).toBe("The log names 1 file that didn't run.");
    expect(failedTestLabel(out.tests[0]!)).toBe("src/broken.test.ts didn't run");
  });

  it("reads Jest's tests under their file and skips its console sections", () => {
    const log = ["FAIL src/cart.test.js", "  ● Console", "  ● Cart › totals › adds tax", "    expect(received).toBe(expected)", "  ● Cart › empties", "PASS src/ok.test.js"].join("\n");
    expect(failedTestsFromLog(log)!.tests).toEqual([
      { name: "Cart › totals › adds tax", file: "src/cart.test.js" },
      { name: "Cart › empties", file: "src/cart.test.js" },
    ]);
  });

  it("reads Jest's file that failed to run", () => {
    expect(failedTestsFromLog("FAIL src/cart.test.js\n  ● Test suite failed to run\n    SyntaxError")!.tests).toEqual([{ name: null, file: "src/cart.test.js" }]);
  });

  it("reads pytest's short summary", () => {
    const out = failedTestsFromLog("FAILED tests/test_pay.py::TestRefund::test_partial - AssertionError: assert 1 == 2\nERROR tests/test_db.py\nFAILED tests/test_pay.py::test_total")!;
    expect(out.tests).toEqual([
      { name: "TestRefund > test_partial", file: "tests/test_pay.py" },
      { name: "test_total", file: "tests/test_pay.py" },
      { name: null, file: "tests/test_db.py" },
    ]);
    expect(out.summary).toBe("The log names 2 failing tests and 1 file that didn't run.");
  });

  it("keeps Go's subtests and drops the parent they fail", () => {
    const out = failedTestsFromLog("--- FAIL: TestParse (0.00s)\n    --- FAIL: TestParse/empty_input (0.00s)\n--- FAIL: TestSave (0.10s)\nFAIL\texample.com/pkg\t0.2s")!;
    expect(out.tests.map((t) => t.name)).toEqual(["TestParse/empty_input", "TestSave"]);
  });

  it("reads Cargo, RSpec, Maven and dotnet", () => {
    expect(failedTestsFromLog("test parser::tests::empty ... FAILED\ntest parser::tests::ok ... ok")!.tests).toEqual([{ name: "parser::tests::empty", file: null }]);
    expect(failedTestsFromLog("rspec ./spec/cart_spec.rb:12 # Cart adds tax")!.tests).toEqual([{ name: "Cart adds tax", file: "./spec/cart_spec.rb:12" }]);
    expect(failedTestsFromLog("[ERROR]   CalculatorTest.adds:15 expected: <3> but was: <2>\n[ERROR] Tests run: 4, Failures: 1")!.tests).toEqual([{ name: "CalculatorTest.adds", file: null }]);
    expect(failedTestsFromLog("  Failed Shop.Tests.CartTests.AddsTax [12 ms]\n  Passed Shop.Tests.CartTests.Ok [1 ms]")!.tests).toEqual([{ name: "Shop.Tests.CartTests.AddsTax", file: null }]);
  });

  it("has nothing to say when the log names no failing test", () => {
    expect(failedTestsFromLog(null)).toBeNull();
    expect(failedTestsFromLog("")).toBeNull();
    expect(failedTestsFromLog("npm ERR! code ELIFECYCLE\nerror TS2322: Type 'string' is not assignable\nFAILED to connect\nTests failed")).toBeNull();
  });

  it("shows the first ten and counts the rest", () => {
    const log = Array.from({ length: 14 }, (_, i) => `FAILED tests/test_a.py::test_${i}`).join("\n");
    const out = failedTestsFromLog(log)!;
    expect(out.tests).toHaveLength(FAILED_TESTS_SHOWN);
    expect(out.more).toBe(4);
    expect(out.summary).toBe("The log names 14 failing tests.");
  });

  it("says there may be more when the log was cut", () => {
    const log = `${"x".repeat(60)}\n`.repeat(4000).slice(0, 199_960) + "\nFAILED tests/test_a.py::test_1";
    const out = failedTestsFromLog(log.slice(-200_000))!;
    expect(out.partial).toBe(true);
    expect(out.summary).toBe("The log names 1 failing test. V19 keeps the last 200 KB of the log, so there may be more.");
  });

  it("ignores very long lines and clips long names", () => {
    expect(failedTestsFromLog(`FAILED tests/a.py::${"t".repeat(700)}`)).toBeNull();
    const out = failedTestsFromLog(`FAILED tests/a.py::${"t".repeat(400)}`)!;
    expect(out.tests[0]!.name!.length).toBe(200);
  });
});

describe("failedTestsForJob", () => {
  const log = " FAIL  src/a.test.ts > retries the call";

  it("reads a failed job's own log", () => {
    expect(failedTestsForJob({ status: "failed", logTail: log })).toMatchObject({ attempt: null, tests: [{ name: "retries the call", file: "src/a.test.ts" }] });
    expect(failedTestsForJob({ status: "timed_out", logTail: log })?.tests).toHaveLength(1);
  });

  it("for a flaky pass, names the tests of the attempt that failed", () => {
    const out = failedTestsForJob({ status: "succeeded", logTail: "all green", attempts: [{ attempt: 1, status: "cancelled", logTail: log }, { attempt: 2, status: "failed", logTail: log }] });
    expect(out).toMatchObject({ attempt: 2, tests: [{ name: "retries the call" }] });
  });

  it("says nothing for a plain pass, a cancelled job or a job still running", () => {
    expect(failedTestsForJob({ status: "succeeded", logTail: log })).toBeNull();
    expect(failedTestsForJob({ status: "cancelled", logTail: log })).toBeNull();
    expect(failedTestsForJob({ status: "running", logTail: log })).toBeNull();
    expect(failedTestsForJob({ status: "failed", logTail: "exit 1" })).toBeNull();
  });
});
