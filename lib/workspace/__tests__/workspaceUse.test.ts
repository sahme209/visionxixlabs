import { describe, expect, it } from "vitest";
import { decodeSignupWorkspaceCookie, encodeSignupWorkspaceCookie, PERSONAL_WORKSPACE_NAME, workspaceNameForUse } from "@/lib/workspace/workspaceUse";

describe("company or personal workspace choice", () => {
  it("requires a choice, and a 2–80 character company name for a company", () => {
    expect(workspaceNameForUse(undefined, "x")).toMatchObject({ ok: false });
    expect(workspaceNameForUse("company", "A")).toMatchObject({ ok: false });
    expect(workspaceNameForUse("company", "x".repeat(81))).toMatchObject({ ok: false });
    expect(workspaceNameForUse("company", "Bad\u0007Name")).toMatchObject({ ok: false });
    expect(workspaceNameForUse("company", "  Quarry   Pay ")).toEqual({ ok: true, use: "company", name: "Quarry Pay" });
    expect(workspaceNameForUse("personal", "ignored")).toEqual({ ok: true, use: "personal", name: PERSONAL_WORKSPACE_NAME });
  });

  it("round-trips the OAuth sign-up cookie and rejects tampered or invalid values", () => {
    expect(decodeSignupWorkspaceCookie(encodeSignupWorkspaceCookie("company", "Quarry Pay"))).toEqual({ ok: true, use: "company", name: "Quarry Pay" });
    expect(decodeSignupWorkspaceCookie(encodeSignupWorkspaceCookie("personal", ""))).toEqual({ ok: true, use: "personal", name: PERSONAL_WORKSPACE_NAME });
    expect(decodeSignupWorkspaceCookie("not-json")).toBeNull();
    expect(decodeSignupWorkspaceCookie(encodeURIComponent(JSON.stringify({ use: "company", name: "" })))).toBeNull();
    expect(decodeSignupWorkspaceCookie("x".repeat(600))).toBeNull();
    expect(decodeSignupWorkspaceCookie(undefined)).toBeNull();
  });
});
