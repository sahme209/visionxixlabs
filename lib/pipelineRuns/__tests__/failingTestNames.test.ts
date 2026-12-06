import { describe, expect, it } from "vitest";
import { failingTestNames } from "../logTail";

describe("failingTestNames", () => {
  it("reads the test names each runner prints for a failure", () => {
    const log = [
      "2026-12-05T10:00:00.1234567Z \u001b[41m\u001b[1m FAIL \u001b[22m\u001b[49m components/billing/__tests__/Panel.test.ts \u001b[2m>\u001b[22m budget \u001b[2m>\u001b[22m reloads the current values",
      "2026-12-05T10:00:00.2Z  FAIL  components/billing/__tests__/Panel.test.ts > budget > reloads the current values",
      "  ● Checkout › applies the coupon",
      "FAILED tests/test_api.py::test_retry - AssertionError: 1 != 2",
      "--- FAIL: TestDeploy (0.02s)",
      "rspec ./spec/models/user_spec.rb:12 # User is valid",
      "[ERROR]   PaymentTest.refund:42 expected:<1> but was:<2>",
      " Test Files  1 failed | 803 passed (853)",
      "FAIL is a word here but not a test line",
    ].join("\n");
    expect(failingTestNames(log)).toEqual([
      "components/billing/__tests__/Panel.test.ts > budget > reloads the current values",
      "Checkout › applies the coupon",
      "tests/test_api.py::test_retry",
      "TestDeploy",
      "./spec/models/user_spec.rb:12",
      "PaymentTest.refund",
    ]);
  });

  it("returns nothing for a log without test failures", () => {
    expect(failingTestNames("npm ERR! network timeout\n##[error]Process completed with exit code 1.")).toEqual([]);
  });
});
