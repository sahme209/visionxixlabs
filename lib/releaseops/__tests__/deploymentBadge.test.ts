import { describe, expect, it } from "vitest";
import { badgeView, renderBadgeSvg, validLabel } from "../deploymentBadge";

const dep = (over: Record<string, unknown> = {}) => ({ status: "completed", conclusion: "success", sourceRef: "main", sourceKind: "branch", sourceCommitSha: "3f2a9c1d0e".padEnd(40, "0"), ...over });

describe("badgeView", () => {
  it("shows the tag for tag deploys and the short commit otherwise", () => {
    expect(badgeView("production", dep({ sourceKind: "tag", sourceRef: "v2.4.0" }))).toEqual({ label: "production", message: "v2.4.0", color: "#16a34a" });
    expect(badgeView("production", dep()).message).toBe("3f2a9c1");
  });
  it("says how the latest deployment went", () => {
    expect(badgeView("p", dep({ conclusion: "failure" }))).toMatchObject({ message: "3f2a9c1 failed", color: "#dc2626" });
    expect(badgeView("p", dep({ conclusion: "cancelled" })).message).toBe("3f2a9c1 cancelled");
    expect(badgeView("p", dep({ status: "in_progress", conclusion: null })).message).toBe("3f2a9c1 deploying");
    expect(badgeView("p", dep({ status: "tracking_unavailable", conclusion: null })).message).toBe("3f2a9c1 unknown");
    expect(badgeView("p", null)).toMatchObject({ message: "not deployed", color: "#6b7280" });
  });
});

describe("renderBadgeSvg", () => {
  it("escapes text so a label or ref can't inject markup", () => {
    const out = renderBadgeSvg({ label: "a<b>", message: "x\"&'<script>", color: "#16a34a" });
    expect(out).not.toContain("<script>");
    expect(out).toContain("a&lt;b&gt;");
    expect(out).toContain("&quot;&amp;&apos;&lt;script&gt;");
  });
  it("ignores a color that isn't a hex value", () => {
    expect(renderBadgeSvg({ label: "a", message: "b", color: "red\" onload=\"x" })).toContain('fill="#6b7280"');
  });
  it("widens with longer text", () => {
    const width = (s: string) => Number(/width="(\d+)"/.exec(s)![1]);
    expect(width(renderBadgeSvg({ label: "production", message: "v2.4.0", color: "#16a34a" }))).toBeGreaterThan(width(renderBadgeSvg({ label: "dev", message: "v1", color: "#16a34a" })));
  });
});

describe("validLabel", () => {
  it("accepts plain labels and refuses markup or overlong ones", () => {
    expect(validLabel("  Production (EU) ")).toBe("Production (EU)");
    expect(validLabel("<b>")).toBeNull();
    expect(validLabel("x".repeat(41))).toBeNull();
    expect(validLabel("")).toBeNull();
  });
});
