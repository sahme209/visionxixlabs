import { describe, expect, it } from "vitest";
import { planWatchPages, watchIncidentId, watchShouldPage, type WatchPageAction } from "../watchPages";
import { incidentSource } from "@/lib/onCall/pageNoise";

const action = (over: Partial<WatchPageAction> = {}): WatchPageAction => ({
  triggerId: "wt_1", action: "notify", outcome: "notified", reasons: ["2 of 3 checks failed."], serviceName: "api", repositoryFullName: "acme/api",
  environmentName: "Staging", environmentTier: "stage", environmentTags: [], ...over,
});

describe("watch pages", () => {
  it("opens one stable incident per Watch action", () => {
    const p = planWatchPages({ actions: [action()], open: [] }).open;
    expect(p).toHaveLength(1);
    expect(p[0].id).toBe(watchIncidentId("wt_1"));
    expect(p[0].severity).toBe("medium");
    expect(p[0].title).toBe("api in Staging is failing V19 Watch after a release");
    expect(p[0].summary).toContain("V19 notified the team.");
  });
  it("leaves guarded production to the guard and never pages a rollback by hand", () => {
    expect(watchShouldPage(action({ environmentTier: "prod", environmentTags: ["guard:strict"] }))).toBe(false);
    expect(watchShouldPage(action({ environmentTier: "prod" }))).toBe(true);
    expect(watchShouldPage(action({ action: "manual_rollback" }))).toBe(false);
  });
  it("resolves only when the service reads healthy", () => {
    const r = planWatchPages({ actions: [], open: [{ id: "a", verdict: "healthy" }, { id: "b", verdict: "failing" }, { id: "c", verdict: null }, { id: "d", verdict: "unknown" }] }).resolve;
    expect(r).toEqual(["a"]);
  });
  it("is its own noise source", () => expect(incidentSource("wtinc_x")).toBe("v19_watch"));
});
