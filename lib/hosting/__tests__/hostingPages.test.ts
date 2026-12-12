import { describe, expect, it } from "vitest";
import { hostingIncidentId, hostingSeverity, pagesFor, planHostingPages, type HostingPageAlert } from "../hostingPages";
import { incidentSource } from "@/lib/onCall/pageNoise";
import { incidentSourceOf } from "@/lib/releaseops/releaseServices";

const alert = (over: Partial<HostingPageAlert> = {}): HostingPageAlert => ({
  id: "ha_1", appId: "app_1", appName: "shop", kind: "down", state: "firing", summary: "Health check failed 3 times", startedAt: new Date("2026-12-12T09:00:00Z"),
  environmentName: "Production", environmentTier: "prod", ...over,
});

describe("hosting pages", () => {
  it("opens one stable incident per firing alert", () => {
    const plan = planHostingPages({ firing: [alert()], open: [] });
    expect(plan.open).toHaveLength(1);
    expect(plan.open[0].id).toBe(hostingIncidentId("ha_1"));
    expect(plan.open[0].id.startsWith("hsinc_")).toBe(true);
    expect(plan.open[0].severity).toBe("high");
    expect(plan.open[0].title).toBe("shop in Production is down");
    expect(plan.open[0].summary).toContain("resolves this incident when the V19 Hosting alert clears");
  });
  it("never pages notices", () => {
    for (const kind of ["crashed", "out_of_memory", "deploy_failed", "canary_rolled_back", "new_error", "release_worse", "usage_limit", "deploy_succeeded"]) {
      expect(pagesFor(kind)).toBe(false);
      expect(planHostingPages({ firing: [alert({ kind })], open: [] }).open).toHaveLength(0);
    }
  });
  it("grades severity by tier and lowers slow and missed jobs", () => {
    expect(hostingSeverity("prod", "error_rate")).toBe("high");
    expect(hostingSeverity("prod", "slow")).toBe("medium");
    expect(hostingSeverity("stage", "job_failed")).toBe("medium");
    expect(hostingSeverity("preprod", "job_missed")).toBe("low");
    expect(hostingSeverity(null, "down")).toBe("low");
  });
  it("resolves only when the alert is read as resolved", () => {
    const plan = planHostingPages({ firing: [], open: [{ id: "hsinc_a", alert: { state: "resolved" } }, { id: "hsinc_b", alert: { state: "firing" } }, { id: "hsinc_c", alert: null }] });
    expect(plan.resolve).toEqual(["hsinc_a"]);
  });
  it("is its own On-call noise source, also in the release record", () => {
    expect(incidentSource("hsinc_x")).toBe("v19_hosting");
    expect(incidentSourceOf("hsinc_x")).toBe("v19_hosting");
    expect(incidentSourceOf("btinc_x")).toBe("v19_batch");
  });
});
