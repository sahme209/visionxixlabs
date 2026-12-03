import { describe, expect, it } from "vitest";
import { isViewerRole, viewerRestriction } from "../../../desktop/src/lib/viewerAccess";

describe("viewer restrictions", () => {
  it("covers read-only and finance viewers only", () => {
    expect(isViewerRole("read_only")).toBe(true);
    expect(isViewerRole("finance_viewer")).toBe(true);
    for (const role of ["owner", "admin", "operator", "security_reviewer"] as const) expect(isViewerRole(role)).toBe(false);
    expect(isViewerRole(undefined)).toBe(false);
  });
  it("gives one plain reason per action, starting with Viewers can't", () => {
    for (const action of ["deploy", "plan_release", "runbook_draft"] as const) expect(viewerRestriction("read_only", action)).toMatch(/^Viewers can't /);
    expect(viewerRestriction("operator", "deploy")).toBeUndefined();
  });
});
