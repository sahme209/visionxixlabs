// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ProductUsageView } from "../ProductUsage";
import { productUsage } from "@/lib/founder/productUsage";

afterEach(cleanup);
const now = new Date("2026-12-05T12:00:00Z");

describe("ProductUsageView", () => {
  it("says so when records could not be read", () => {
    render(createElement(ProductUsageView, { data: null }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
  });

  it("shows deployments, top workspaces and hosting failures", () => {
    const usage = productUsage({
      executions: [
        { org: "org_abcdef123456", at: "2026-12-04T10:00:00Z", status: "completed", conclusion: "success", source: "desktop", rollback: false },
        { org: "org_abcdef123456", at: "2026-12-04T11:00:00Z", status: "completed", conclusion: "failure", source: "agent", rollback: false },
      ],
      servers: [{ org: "org_abcdef123456", status: "active", lastSeenAt: "2026-12-05T11:59:00Z" }],
      apps: [{ org: "org_abcdef123456" }],
      rollouts: [{ org: "org_abcdef123456", at: "2026-12-05T10:00:00Z", status: "failed", kind: "preview", repo: "acme/web", reason: "health check failed" }],
    }, now);
    render(createElement(ProductUsageView, { data: { usage, capped: false } }));
    const deploy = screen.getByRole("region", { name: "Governed deployments" });
    expect(deploy.textContent).toContain("50%");
    expect(deploy.textContent).toContain("Started from: Desktop app 1 · V19 agent 1.");
    // The rollbacks card describes rollbacks, not where deployments started.
    expect(within(deploy).getByText("Rollbacks").parentElement?.textContent).toContain("0% of deployments");
    const top = screen.getByRole("region", { name: "Workspaces deploying most" });
    expect(within(top).getByRole("link", { name: "Workspace …123456" }).getAttribute("href")).toBe("/founder/workspaces/org_abcdef123456");
    const hosting = screen.getByRole("region", { name: "V19 Hosting" });
    expect(hosting.textContent).toContain("health check failed");
    expect(hosting.textContent).toContain("acme/web (preview)");
  });
});
