// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { TrustClient } from "../TrustClient";
import DpaTemplatePage from "../dpa/page";
import { GET as getPolicy, generateStaticParams } from "../policies/[slug]/route";
import { GET as getDpa } from "../dpa.md/route";
import { CSA_STAR, SECURITY_POLICIES, SUBPROCESSORS } from "@/lib/trust/trustCenter";
import { dpaMarkdown } from "@/lib/trust/dpaTemplate";
import { VENDOR_PROFILE } from "@/lib/trust/vendorProfile";

globalThis.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } root = null; rootMargin = ""; thresholds = []; } as unknown as typeof IntersectionObserver;
afterEach(cleanup);

// "Not audited by a third party." (the Open seal note) is the opposite of a claim, so only an
// un-negated "audited by" counts.
const CERTIFICATION_CLAIM = /\b(SOC ?2 (Type I{1,2} )?(compliant|certified|report available)|ISO 27001 certified|STAR (certified|certification achieved)|(?<!\bnot )audited by)\b/i;

describe("trust center documents", () => {
  it("publishes every adopted policy as a download with an honest header", async () => {
    expect(SECURITY_POLICIES).toHaveLength(7);
    for (const p of SECURITY_POLICIES) expect(existsSync(`docs/security-policies/${p.file}`), p.file).toBe(true);
    expect(generateStaticParams().map((x) => x.slug)).toEqual([...SECURITY_POLICIES.map((p) => p.slug), "all"]);
    const res = await getPolicy(new Request("http://x"), { params: Promise.resolve({ slug: "pol-04" }) });
    expect(res.headers.get("content-type")).toContain("text/markdown");
    expect(res.headers.get("content-disposition")).toContain("POL-04");
    const text = await res.text();
    expect(text).toContain("not an audit report or a certification");
    expect(text).toContain("# Incident Response Plan");
    const all = await (await getPolicy(new Request("http://x"), { params: Promise.resolve({ slug: "all" }) })).text();
    for (const p of SECURITY_POLICIES) expect(all).toContain(p.id);
    expect((await getPolicy(new Request("http://x"), { params: Promise.resolve({ slug: "../README" }) })).status).toBe(404);
  });

  it("publishes a DPA template whose breach notice and deletion match the policy and the Terms", async () => {
    const md = await (await getDpa()).text();
    expect(md).toBe(dpaMarkdown());
    expect(md).toContain("within 72 hours");
    expect(readFileSync("docs/security-policies/04-incident-response.md", "utf8")).toContain("within 72 hours");
    expect(md).toContain("within 90 days of termination");
    expect(readFileSync("app/terms/page.tsx", "utf8")).toContain("we keep Customer Data for 30 days so it can be exported, then delete it from active systems within a further 60 days");
    expect(md).toContain("It becomes binding only when both parties sign");
    expect(md).toMatch(/does not hold a SOC 2 report/);
    render(createElement(DpaTemplatePage));
    expect(screen.getByRole("heading", { level: 1, name: "Data Processing Agreement" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Annex 3. Subprocessors" })).toBeTruthy();
  });

  it("shows policies, CSA STAR status, DPA and disclosure sections without claiming a certification", () => {
    const { container } = render(createElement(TrustClient));
    for (const name of ["At a glance", "Security policies", "CSA STAR self-assessment", "Data processing agreement", "Report a vulnerability"]) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy();
    }
    expect(screen.getByText("Download all seven (Markdown)").closest("a")?.getAttribute("href")).toBe("/trust/policies/all");
    expect(container.textContent).toContain(`answered all ${CSA_STAR.answers.total} questions`);
    expect(container.textContent).toContain("Level 1 is a self-assessment, not a certification or audit");
    expect(container.textContent).toContain("Safe harbor");
    expect(container.textContent).not.toMatch(CERTIFICATION_CLAIM);
    const table = screen.getByRole("table", { name: "Subprocessors" });
    for (const p of SUBPROCESSORS) expect(table.textContent).toContain(p.location);
  });

  it("keeps the CSA STAR status literal until the registry lists us", () => {
    expect(CSA_STAR.status).toBe("submitted");
    expect(CSA_STAR.answers.yes + CSA_STAR.answers.no + CSA_STAR.answers.notApplicable).toBe(CSA_STAR.answers.total);
  });

  it("vendor onboarding points at the published DPA and policies", () => {
    const item = (label: string) => VENDOR_PROFILE.find((v) => v.label.startsWith(label));
    expect(item("Data processing agreement")?.href).toBe("/trust/dpa");
    expect(item("Information security policies")?.status).toBe("provided");
    expect(item("SOC 2 or ISO 27001 report")?.status).toBe("missing");
  });
});
