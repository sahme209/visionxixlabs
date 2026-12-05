import { describe, expect, it } from "vitest";
import { componentLabel, incidentImpactText, incidentStatusText } from "@/lib/status/statusComponents";

describe("customer wording for status values", () => {
  it("names incident and update statuses in plain language", () => {
    expect(incidentStatusText("investigating")).toBe("Investigating");
    expect(incidentStatusText("identified")).toBe("Cause identified");
    expect(incidentStatusText("monitoring")).toBe("Monitoring a fix");
    expect(incidentStatusText("resolved")).toBe("Resolved");
    expect(incidentStatusText("post_mortem")).toBe("Post mortem");
  });
  it("names impact levels", () => {
    expect(incidentImpactText("minor")).toBe("Minor impact");
    expect(incidentImpactText("major")).toBe("Major impact");
    expect(incidentImpactText("severe")).toBe("Severe impact");
  });
  it("falls back to the id for an unknown component", () => {
    expect(componentLabel("ai_provider")).toBe("AI models");
    expect(componentLabel("retired_thing")).toBe("retired_thing");
  });
});
