import { describe, expect, it } from "vitest";
import { requiredChecksState } from "../githubWriteClient";

const run = (name: string, conclusion: string | null, status = "completed") => ({ name, status, conclusion, html_url: `https://github.com/x/y/runs/${name}` });

describe("requiredChecksState", () => {
  it("ignores checks the policy doesn't name (a cancelled deploy stage no longer blocks)", () => {
    expect(requiredChecksState(["unit-tests"], [], [run("unit-tests", "success"), run("Deploy production / stage", "cancelled")]).state).toBe("success");
  });
  it("fails when any run of a required check failed", () => {
    expect(requiredChecksState(["unit-tests"], [], [run("unit-tests", "success"), run("unit-tests", "failure")]).state).toBe("failure");
  });
  it("is pending while a required check runs, and missing when it never reported", () => {
    expect(requiredChecksState(["unit-tests"], [], [run("unit-tests", null, "in_progress")]).state).toBe("pending");
    expect(requiredChecksState(["unit-tests", "scan"], [], [run("unit-tests", "success")])).toEqual({ state: "required_missing", detailsUrl: null, missingCheck: "scan", reportedChecks: ["unit-tests"] });
  });
  it("accepts legacy commit status contexts", () => {
    expect(requiredChecksState(["ci/jenkins"], [{ state: "success", context: "ci/jenkins", target_url: null }], []).state).toBe("success");
    expect(requiredChecksState(["ci/jenkins"], [{ state: "error", context: "ci/jenkins", target_url: null }], []).state).toBe("failure");
  });
});

import { missingCheckMessage } from "@/lib/releaseops/deploymentPolicyGuard";
describe("missingCheckMessage", () => {
  it("names the expected check, what GitHub reported, and the case mismatch", () => {
    const text = missingCheckMessage("test", ["Test", "lint"]);
    expect(text).toContain('"test"');
    expect(text).toContain("GitHub reported: Test, lint.");
    expect(text).toContain('change the policy\'s check name to "Test"');
  });
  it("says when nothing reported", () => {
    expect(missingCheckMessage("scan", [])).toContain("GitHub reported no checks for this commit.");
  });
});
