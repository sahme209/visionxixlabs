import { describe, expect, it } from "vitest";
import { badgeFor, statusBadgeSvg } from "../statusBadge";
import { STATUS_COMPONENT_IDS } from "../statusComponents";

const report = {
  overall: "operational" as const,
  components: [
    { id: "ai_provider", label: "AI models", verdict: "down" as const, detail: "" },
    { id: "billing_plane", label: "Billing", verdict: "operational" as const, detail: "" },
  ],
};

describe("status badge per component", () => {
  it("defaults to the overall verdict", () => {
    expect(badgeFor(report, null)).toEqual({ verdict: "operational", label: "V19 status" });
    expect(badgeFor(null, null)).toEqual({ verdict: "unknown", label: "V19 status" });
  });

  it("shows one component's own verdict under its public name", () => {
    expect(badgeFor(report, "ai_provider")).toEqual({ verdict: "down", label: "V19 AI models" });
    expect(statusBadgeSvg("down", "V19 AI models")).toContain("V19 AI models: outage");
  });

  it("is unknown, never operational, when the component could not be checked", () => {
    expect(badgeFor(report, "cron_self_heal")?.verdict).toBe("unknown");
    expect(badgeFor(null, "billing_plane")?.verdict).toBe("unknown");
  });

  it("refuses ids that are not public components, including prototype keys", () => {
    for (const bad of ["nope", "toString", "__proto__", "constructor", "AI_PROVIDER"]) expect(badgeFor(report, bad)).toBeNull();
    for (const id of STATUS_COMPONENT_IDS) expect(badgeFor(report, id)).not.toBeNull();
  });
});
