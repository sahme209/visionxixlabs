import { describe, expect, it } from "vitest";
import { guardIncidentId, guardIncidentIsFor, guardIncidentKey, guardIncidentKind, guardPageSignals, isGuardIncidentId, pageNoiseLine, planGuardPages, type GuardPageFacts } from "../guardPages";

const now = new Date("2026-12-08T14:00:00Z");
const base: GuardPageFacts = { environmentId: "env_p", environmentName: "Production", watch: [], burn: "none", lastExecutionId: "run_last" };

describe("guard incident ids", () => {
  it("name the kind and the environment, and a new episode gets a new id", () => {
    const key = guardIncidentKey("env_p", "fast_burn", "API");
    const id = guardIncidentId(key, now);
    expect(id.startsWith(key)).toBe(true);
    expect(id).toMatch(/^grdinc_f[0-9a-f]{31}$/);
    expect(isGuardIncidentId(id)).toBe(true);
    expect(guardIncidentKind(id)).toBe("fast_burn");
    expect(guardIncidentIsFor(id, "env_p")).toBe(true);
    expect(guardIncidentIsFor(id, "env_other")).toBe(false);
    expect(guardIncidentId(key, new Date(now.getTime() + 60_000))).not.toBe(id);
    expect(guardIncidentKind("depinc_abc")).toBeNull();
  });
});

describe("guardPageSignals", () => {
  it("opens one high incident per failing Watch service, linked to its release", () => {
    const s = guardPageSignals({ ...base, watch: [{ service: "API", verdict: "failing", reasons: ["2 of 3 checks failed"], executionId: "run_api" }, { service: "Web", verdict: "degraded", reasons: [], executionId: null }] });
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ kind: "watch_failing", severity: "high", executionId: "run_api", title: "API is failing V19 Watch on Production" });
    expect(s[0].summary).toContain("2 of 3 checks failed.");
  });

  it("a fast burn pages high, a slow burn medium, and a service burning fast pages once", () => {
    const s = guardPageSignals({ ...base, burn: { fast: ["API"], slow: ["API", "Web"] } });
    expect(s.map((x) => [x.kind, x.subject, x.severity])).toEqual([["fast_burn", "API", "high"], ["slow_burn", "Web", "medium"]]);
    expect(s[0].executionId).toBe("run_last");
  });
});

describe("planGuardPages", () => {
  const failing = { ...base, watch: [{ service: "API", verdict: "failing", reasons: [], executionId: "run_api" }] };
  const openId = guardIncidentId(guardIncidentKey("env_p", "watch_failing", "API"), now);

  it("opens a new signal once", () => {
    expect(planGuardPages(failing, []).open).toHaveLength(1);
    expect(planGuardPages(failing, [openId])).toEqual({ open: [], resolve: [] });
  });

  it("resolves when the signal clears", () => {
    expect(planGuardPages({ ...base, watch: [{ service: "API", verdict: "healthy", reasons: [], executionId: null }] }, [openId]).resolve).toEqual([openId]);
    // The service was removed entirely: the Watch read still speaks for it.
    expect(planGuardPages(base, [openId]).resolve).toEqual([openId]);
  });

  it("never resolves on a failed read", () => {
    expect(planGuardPages({ ...base, watch: null }, [openId]).resolve).toEqual([]);
    const burnId = guardIncidentId(guardIncidentKey("env_p", "slow_burn", "API"), now);
    expect(planGuardPages({ ...base, burn: null }, [burnId]).resolve).toEqual([]);
    expect(planGuardPages({ ...base, burn: "none" }, [burnId]).resolve).toEqual([burnId]);
  });
});

describe("pageNoiseLine", () => {
  it("says plainly what happened", () => {
    expect(pageNoiseLine({ pages: 0, acknowledged: 0, closedUnanswered: 0, open: 0 }, 30)).toBe("No pages from the production guard in the last 30 days.");
    expect(pageNoiseLine({ pages: 3, acknowledged: 2, closedUnanswered: 1, open: 0 }, 30)).toBe("3 pages from the production guard in the last 30 days, 2 answered, 1 closed on its own before anyone answered.");
  });

  it("flags noise when most pages went unanswered", () => {
    expect(pageNoiseLine({ pages: 5, acknowledged: 1, closedUnanswered: 3, open: 1 }, 30)).toContain("Most pages were not answered");
    expect(pageNoiseLine({ pages: 2, acknowledged: 0, closedUnanswered: 2, open: 0 }, 30)).not.toContain("Most pages");
  });
});

describe("planGuardPages and a person's decision", () => {
  it("a signal a person closed recently is not opened again", () => {
    const failing = { ...base, watch: [{ service: "API", verdict: "failing", reasons: [], executionId: null }] };
    const closed = guardIncidentId(guardIncidentKey("env_p", "watch_failing", "API"), now);
    expect(planGuardPages(failing, [], [closed]).open).toEqual([]);
  });
});
