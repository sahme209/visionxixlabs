// @vitest-environment jsdom
import { regulationPage } from "@/lib/marketing/regulationPages";
import { createElement } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { TrustClient } from "../TrustClient";
import { GET } from "../security-questionnaire.csv/route";
import { SECURITY_QUESTIONNAIRE, questionnaireCsv } from "@/lib/trust/securityQuestionnaire";
import { SECURITY_POLICIES } from "@/lib/trust/trustCenter";

globalThis.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } root = null; rootMargin = ""; thresholds = []; } as unknown as typeof IntersectionObserver;
afterEach(cleanup);

describe("security review pack", () => {
  it("has unique ids and links every answer to a page that exists", () => {
    const ids = SECURITY_QUESTIONNAIRE.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const q of SECURITY_QUESTIONNAIRE) {
      const path = q.reference.split("#")[0];
      if (path.startsWith("/change-safety/")) {
        expect(regulationPage(path.slice("/change-safety/".length)), `${q.id} → ${q.reference}`).toBeDefined();
        continue;
      }
      if (path.startsWith("/trust/policies/")) {
        expect(SECURITY_POLICIES.some((p) => p.slug === path.slice("/trust/policies/".length)), `${q.id} → ${q.reference}`).toBe(true);
        continue;
      }
      const dir = path.startsWith("/trust") ? `app/(marketing)${path}` : path === "/status" ? null : `app${path}`;
      // A page, or a route handler for a download such as /status/incidents.csv.
      if (dir) expect(existsSync(`${dir}/page.tsx`) || existsSync(`${dir}/route.ts`), `${q.id} → ${q.reference}`).toBe(true);
    }
  });

  it("states the uncomfortable answers plainly", () => {
    const answer = (id: string) => SECURITY_QUESTIONNAIRE.find((q) => q.id === id)?.answer;
    expect(answer("GOV-01")).toBe("No"); // no SOC 2 / ISO
    expect(answer("GOV-02")).toBe("No"); // no third-party pen test
    expect(answer("GOV-09")).toBe("No"); // no FedRAMP authorization
    expect(answer("DAT-03")).toBe("No"); // no customer-managed keys
    expect(answer("BCP-02")).toBe("No"); // no SLA
    expect(answer("IR-01")).toBe("Partial"); // plan not yet tested in a tabletop
    expect(answer("SDL-04")).toBe("Partial"); // direct Windows installers are not Authenticode-signed
  });

  it("serves a spreadsheet-safe CSV with one row per question", async () => {
    const res = GET();
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("v19-security-questionnaire.csv");
    const lines = (await res.text()).trimEnd().split("\r\n");
    expect(lines).toHaveLength(SECURITY_QUESTIONNAIRE.length + 1);
    expect(lines[0]).toBe('"ID","Domain","Question","Answer","Detail","Reference"');
    expect(lines[1]).toContain('"https://visionxixlabs.com/trust#soc2-self-assessment"');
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

describe("SOC 2 self-assessment", () => {
  it("never reads as an audit and lists real gaps", async () => {
    const { SOC2_SELF_ASSESSMENT, soc2SelfAssessmentCsv } = await import("@/lib/trust/soc2SelfAssessment");
    expect(SOC2_SELF_ASSESSMENT.map((c) => c.id)).toEqual(["CC1", "CC2", "CC3", "CC4", "CC5", "CC6", "CC7", "CC8", "CC9", "A1", "C1"]);
    expect(SOC2_SELF_ASSESSMENT.some((c) => c.status === "gap")).toBe(true);
    for (const c of SOC2_SELF_ASSESSMENT) expect(c.gaps.length).toBeGreaterThan(0);
    const csv = soc2SelfAssessmentCsv();
    for (const line of csv.trimEnd().split("\r\n").slice(1)) expect(line).toContain("not audited");
    expect(csv).not.toMatch(/SOC 2 (compliant|certified)|tested as SOC 2/i);
    render(createElement(TrustClient));
    expect(screen.getByText(/This is our own assessment, not a SOC 2 report/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download self-assessment (CSV)" }).getAttribute("href")).toBe("/trust/soc2-self-assessment.csv");
  });
});

describe("accessibility conformance report", () => {
  it("covers every WCAG 2.2 A and AA criterion and never claims more than was tested", async () => {
    const { ACCESSIBILITY_REPORT, accessibilityReportCsv } = await import("@/lib/trust/accessibilityReport");
    const ids = ACCESSIBILITY_REPORT.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(55); // WCAG 2.2: 31 level A + 24 level AA
    expect(ids).not.toContain("4.1.1"); // removed from WCAG 2.2
    expect(ACCESSIBILITY_REPORT.some((c) => c.result === "not_evaluated")).toBe(true);
    for (const c of ACCESSIBILITY_REPORT) expect(c.evidence.length).toBeGreaterThan(0);
    const csv = accessibilityReportCsv();
    for (const line of csv.trimEnd().split("\r\n").slice(1)) expect(line).toContain("not a third-party audit");
    expect(csv).not.toMatch(/fully (compliant|conformant)|certified/i);
    const { VENDOR_PROFILE } = await import("@/lib/trust/vendorProfile");
    expect(VENDOR_PROFILE.find((v) => v.label.startsWith("Accessibility"))?.href).toBe("/trust#accessibility");
    expect(VENDOR_PROFILE.find((v) => v.label.startsWith("Information security policies"))?.status).toBe("provided");
    expect(VENDOR_PROFILE.find((v) => v.label.startsWith("Form W-9"))?.detail).not.toMatch(/W-8BEN/);
    render(createElement(TrustClient));
    expect(screen.getByRole("heading", { name: "Accessibility" })).toBeTruthy();
    expect(screen.getByText(/our own evaluation, not a third-party audit/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download accessibility report (CSV)" }).getAttribute("href")).toBe("/trust/accessibility-report.csv");
  });
});
