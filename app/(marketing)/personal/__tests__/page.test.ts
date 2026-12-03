import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import PersonalPage, { metadata } from "../page";

describe("/personal", () => {
  const html = renderToStaticMarkup(createElement(PersonalPage));

  it("offers the three change-safety starting points", () => {
    for (const title of ["Guard my AI coding agent", "Approve before production", "Watch my cloud account"]) expect(html).toContain(title);
  });

  it("is honest about the agent gateway and one-person approvals", () => {
    expect(html).toMatch(/not a sandbox: it cannot stop an agent that\s+ignores it/);
    expect(html).toMatch(/marks each of those decisions in the request and the audit log/);
  });

  it("points work use at the company path and sells nothing personal", () => {
    expect(html).toContain("Single sign-on, SCIM and audit export");
    expect(html).toContain("Regulator evidence packs");
    expect(html).toContain('href="/change-safety"');
    expect(html).toMatch(/no personal subscription/);
    expect(html).not.toMatch(/contact sales|book a demo|talk to sales|compliant|guarantee/i);
  });

  it("states the free production service allowance from the price list", () => {
    expect(html).toContain("10 production services free forever. Workspaces created before 1 July 2027 keep 25 production services free for life.");
  });

  it("sends people to the desktop app, where workspaces are created", () => {
    expect(html).toContain('href="/download"');
    expect(metadata.alternates?.canonical).toBe("/personal");
  });

  it("offers no hosted free AI unless the starter lane is funded, and points to local models", () => {
    expect(html).not.toMatch(/free AI actions/);
    expect(html).toContain('href="/docs/offline-ai#free-local-model"');
    expect(html).toContain("Free starter AI on this device");
  });
});
