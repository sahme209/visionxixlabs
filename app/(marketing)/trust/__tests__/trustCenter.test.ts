// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { TrustClient } from "../TrustClient";
import { TRUST_LAST_REVIEWED, trustProfile } from "@/lib/trust/trustProfile";

// framer-motion's whileInView needs an IntersectionObserver; jsdom has none.
globalThis.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } root = null; rootMargin = ""; thresholds = []; } as unknown as typeof IntersectionObserver;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("trust center", () => {
  // The live status strip fetches /api/status; keep it pending in tests.
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  it("shows enterprise controls with their docs, subprocessors and how to report a vulnerability", () => {
    render(createElement(TrustClient));
    expect(screen.getByRole("heading", { name: "Enterprise controls" })).toBeTruthy();
    for (const [name, href] of [["Company single sign-on", "/docs/sso-setup"], ["SCIM provisioning", "/docs/members#scim"], ["Audit log for your SIEM", "/docs/audit-logs#siem"]]) {
      expect(screen.getByText(name).closest("a")?.getAttribute("href")).toBe(href);
    }
    const table = screen.getByRole("table", { name: "Subprocessors" });
    for (const vendor of ["Vercel", "Neon", "Stripe", "Resend"]) expect(table.textContent).toContain(vendor);
    expect(screen.getByRole("heading", { name: "Report a vulnerability" })).toBeTruthy();
    expect(screen.getByText("SOC 2 / ISO 27001")).toBeTruthy();
  });
  it("leads with the review pack as the main action and shows the newest review date", () => {
    render(createElement(TrustClient));
    const primary = screen.getByRole("link", { name: "Download review pack" });
    expect(primary.getAttribute("href")).toBe("/trust/review-pack.zip");
    expect(primary.className).toContain("public-feature-action");
    expect(screen.getByRole("link", { name: "One-page summary" }).getAttribute("href")).toBe("/trust/summary");
    expect(screen.getByRole("link", { name: "Answer a questionnaire" }).getAttribute("href")).toBe("/trust/questionnaire-assistant");
    expect(screen.getByText(`Last reviewed ${TRUST_LAST_REVIEWED}.`)).toBeTruthy();
    expect(TRUST_LAST_REVIEWED).toBe(trustProfile().lastReviewed);
  });
  it("publishes a valid security.txt that points back here", () => {
    const txt = readFileSync("public/.well-known/security.txt", "utf8");
    expect(txt).toMatch(/^Contact: https:\/\/visionxixlabs\.com\/contact\?intent=security$/m);
    const expires = /^Expires: (.+)$/m.exec(txt)?.[1];
    expect(new Date(expires!).getTime()).toBeGreaterThan(Date.now());
    expect(txt).toMatch(/^Policy: https:\/\/visionxixlabs\.com\/trust#report-vulnerability$/m);
  });
});
