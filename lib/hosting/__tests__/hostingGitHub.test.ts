import { describe, expect, it } from "vitest";
import { commentMarker, commitState, previewComment, statusContext, statusDescription } from "../hostingGitHub";

describe("GitHub feedback", () => {
  it("maps rollout statuses to commit states", () => {
    expect(commitState("pending")).toBe("pending");
    expect(commitState("building")).toBe("pending");
    expect(commitState("healthy")).toBe("success");
    expect(commitState("failed")).toBe("failure");
    expect(commitState("superseded")).toBeNull();
  });
  it("keeps one status per app and place", () => {
    expect(statusContext("web", { kind: "preview" })).toBe("V19 Hosting / web (preview)");
    expect(statusContext("web", { kind: "release", environment: "staging" })).toBe("V19 Hosting / web (staging)");
  });
  it("fits GitHub's description limit on one line", () => {
    const d = statusDescription("failed", "build failed\n" + "x".repeat(300));
    expect(d.length).toBeLessThanOrEqual(140);
    expect(d).not.toContain("\n");
    expect(statusDescription("healthy", null)).toBe("Deployed and passing its health check");
  });
  it("writes a comment that can be found again and links the preview only when ready", () => {
    const base = { appId: "app1", appName: "web | admin", commitSha: "a".repeat(40), previewUrl: "https://pr-3.example.sslip.io", deploymentUrl: "https://v19.test/d", reason: null, at: new Date("2026-12-05T10:00:00Z") };
    const ready = previewComment({ ...base, status: "healthy" });
    expect(ready.startsWith(commentMarker("app1"))).toBe(true);
    expect(ready).toContain("[Visit preview](https://pr-3.example.sslip.io)");
    expect(ready).toContain("web \\| admin");
    expect(ready).toContain("`aaaaaaa`");
    const building = previewComment({ ...base, status: "building" });
    expect(building).not.toContain("Visit preview");
    const failed = previewComment({ ...base, status: "failed", reason: "step exited with code 1" });
    expect(failed).toContain("> step exited with code 1");
  });
});
