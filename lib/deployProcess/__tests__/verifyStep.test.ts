import { describe, expect, it } from "vitest";
import { blankStep, validateProcess, type EnvironmentFacts, type ProcessStep } from "../processKernel";
import { compileForEnvironment, compiledSentence } from "../processCompile";
import { advanceRun, runSentence, verifyMove, VERIFY_REASON_SENTENCE, type RunPart } from "../releaseKernel";

const stg: EnvironmentFacts = { id: "e2", slug: "staging", name: "Staging", tier: "stage", tags: [] };
let n = 0;
function step(kind: ProcessStep["kind"], name: string, extra: Partial<ProcessStep> = {}): ProcessStep {
  n++;
  const s = blankStep(kind, `stp_ver${String(n).padStart(4, "0")}`, name.toLowerCase().replace(/\s+/g, "-"), name);
  if (kind === "script") s.script = { shell: "bash", body: "echo hi" };
  return { ...s, ...extra };
}

describe("verify step (round 20)", () => {
  it("starts with 15 minutes and is required", () => {
    const s = blankStep("verify", "stp_x", "verify", "Verify");
    expect(s.verify).toEqual({ minutes: 15 });
    expect(s.required).toBe(true);
  });

  it("refuses minutes outside 5–120, parallel, targets and outputs", () => {
    const issues = (extra: Partial<ProcessStep>) => validateProcess({ steps: [step("script", "Ship"), step("verify", "Check", extra)] }, [stg]).filter((i) => i.level === "error").map((i) => i.code);
    expect(issues({ verify: { minutes: 4 } })).toContain("verify_minutes");
    expect(issues({ verify: { minutes: 121 } })).toContain("verify_minutes");
    expect(issues({ startTrigger: "with_previous" })).toContain("verify_parallel");
    expect(issues({ roles: ["web"] })).toContain("verify_targets");
    expect(issues({ outputs: ["X"] })).toContain("verify_outputs");
    expect(issues({})).toEqual([]);
  });

  it("splits the run at a verify step and says so on the plan", () => {
    const c = compileForEnvironment({ steps: [step("script", "Ship"), step("verify", "Watch it", { verify: { minutes: 20 } }), step("script", "Next")] }, stg, { releaseVersion: "1.0.0" });
    expect(c.ok).toBe(true);
    expect(c.segments.map((s) => s.stepSlugs)).toEqual([["ship"], ["next"]]);
    expect(c.segments[0]!.pauseAfter).toMatchObject({ slug: "watch-it", verifyMinutes: 20, responsibleGroupId: null, allowDeployer: false });
    expect(compiledSentence(c)).toBe("2 steps on the V19 Runner, with 1 V19 Watch verification.");
  });

  it("a finished part before a verify step moves the run to verifying, not to a person", () => {
    const parts: RunPart[] = [{ stepSlugs: ["ship"], pauseAfter: { slug: "v", name: "Watch it", instructions: "", responsibleGroupId: null, allowDeployer: false, verifyMinutes: 15 } }, { stepSlugs: ["next"], pauseAfter: null }];
    expect(advanceRun({ status: "running", part: 0, parts, execution: { status: "completed", conclusion: "success" } })).toEqual({ kind: "verify", part: 0 });
    expect(runSentence({ status: "verifying", part: 0, parts }, "Staging")).toBe("Checking with V19 Watch in Staging: Watch it.");
  });

  const since = new Date("2026-12-12T10:00:00Z");
  const at = (min: number) => new Date(since.getTime() + min * 60_000);
  it("failing stops at once, even before the time is up", () => {
    expect(verifyMove({ minutes: 15, since, now: at(1), watch: "failing" })).toEqual({ kind: "fail", reason: "verification_failed" });
  });
  it("waits until the time is up", () => {
    expect(verifyMove({ minutes: 15, since, now: at(14), watch: "healthy" })).toEqual({ kind: "none" });
    expect(verifyMove({ minutes: 15, since, now: at(14), watch: "unknown" })).toEqual({ kind: "none" });
  });
  it("healthy at the end continues on its own", () => {
    expect(verifyMove({ minutes: 15, since, now: at(15), watch: "healthy" })).toEqual({ kind: "continue" });
  });
  it("never passes on degraded, not watched or not known: a person decides", () => {
    expect(verifyMove({ minutes: 15, since, now: at(16), watch: "degraded" })).toEqual({ kind: "ask", reason: "verification_degraded" });
    expect(verifyMove({ minutes: 15, since, now: at(16), watch: "not_watched" })).toEqual({ kind: "ask", reason: "verification_not_watched" });
    expect(verifyMove({ minutes: 15, since, now: at(16), watch: "unknown" })).toEqual({ kind: "ask", reason: "verification_unknown" });
    for (const r of ["verification_failed", "verification_degraded", "verification_not_watched", "verification_unknown", "verified_next_part_held"]) expect(VERIFY_REASON_SENTENCE[r]).toBeTruthy();
  });
});
