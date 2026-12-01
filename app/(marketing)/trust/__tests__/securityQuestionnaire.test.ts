// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { TrustClient } from "../TrustClient";
import { GET } from "../security-questionnaire.csv/route";
import { SECURITY_QUESTIONNAIRE, questionnaireCsv } from "@/lib/trust/securityQuestionnaire";

globalThis.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } root = null; rootMargin = ""; thresholds = []; } as unknown as typeof IntersectionObserver;
afterEach(cleanup);

describe("security review pack", () => {
  it("has unique ids and links every answer to a page that exists", () => {
    const ids = SECURITY_QUESTIONNAIRE.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const q of SECURITY_QUESTIONNAIRE) {
      const path = q.reference.split("#")[0];
      const page = path === "/trust" ? "app/(marketing)/trust/page.tsx" : path === "/status" ? null : `app${path}/page.tsx`;
      if (page) expect(existsSync(page), `${q.id} → ${q.reference}`).toBe(true);
    }
  });

  it("states the uncomfortable answers plainly", () => {
    const answer = (id: string) => SECURITY_QUESTIONNAIRE.find((q) => q.id === id)?.answer;
    expect(answer("GOV-01")).toBe("No"); // no SOC 2 / ISO
    expect(answer("GOV-02")).toBe("No"); // no third-party pen test
    expect(answer("DAT-03")).toBe("No"); // no customer-managed keys
    expect(answer("BCP-02")).toBe("No"); // no SLA
    expect(answer("SDL-04")).toBe("Partial"); // direct Windows installers are not Authenticode-signed
  });

  it("serves a spreadsheet-safe CSV with one row per question", async () => {
    const res = GET();
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("v19-security-questionnaire.csv");
    const lines = (await res.text()).trimEnd().split("\r\n");
    expect(lines).toHaveLength(SECURITY_QUESTIONNAIRE.length + 1);
    expect(lines[0]).toBe('"ID","Domain","Question","Answer","Detail","Reference"');
    expect(lines[1]).toContain('"https://visionxixlabs.com/trust#assurance"');
  });

  it("neutralises cells that a spreadsheet would read as a formula", () => {
    expect(questionnaireCsv("=cmd")).toContain(`"'=cmd`);
  });

  it("shows the pack and its download on the trust page", () => {
    render(createElement(TrustClient));
    expect(screen.getByRole("heading", { name: "Security review pack" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download questionnaire (CSV)" }).getAttribute("href")).toBe("/trust/security-questionnaire.csv");
    const table = screen.getByRole("table", { name: "Security questionnaire answers" });
    expect(within(table).getAllByRole("row")).toHaveLength(SECURITY_QUESTIONNAIRE.length + 1);
    expect(screen.getByText("Managed desktop rollout").closest("a")?.getAttribute("href")).toBe("/docs/enterprise-deployment");
  });
});

describe("vendor onboarding", () => {
  it("says plainly which documents are not available yet", async () => {
    const { VENDOR_PROFILE } = await import("@/lib/trust/vendorProfile");
    const status = (label: string) => VENDOR_PROFILE.find((v) => v.label.startsWith(label))?.status;
    expect(status("Form W-9")).toBe("missing");
    expect(status("Certificate of insurance")).toBe("missing");
    expect(status("Legal name")).toBe("provided");
    render(createElement(TrustClient));
    expect(screen.getByRole("heading", { name: "Vendor onboarding" })).toBeTruthy();
    expect(screen.getAllByText("Not available yet").length).toBeGreaterThanOrEqual(2);
  });
});
