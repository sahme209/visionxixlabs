import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import RivalComparisonPage, { generateMetadata, generateStaticParams } from "../[rival]/page";
import { RIVAL_COMPARISONS } from "@/lib/marketing/rivalComparisons";
import { SERVICE_PRICING } from "@/lib/billing/servicePricing";
import { IMPORT_GRACE_MONTHS } from "@/lib/import/importPlan";

const render = async (rival: string) => renderToStaticMarkup(await RivalComparisonPage({ params: Promise.resolve({ rival }) }));

describe("V19 vs rival pages", () => {
  it("builds one static page per comparison", () => {
    expect(generateStaticParams()).toEqual([{ rival: "harness" }, { rival: "octopus-deploy" }, { rival: "github-actions" }]);
  });

  it.each(RIVAL_COMPARISONS.map((c) => c.slug))("%s has a canonical URL, both fit lists and the audit note", async (slug) => {
    const c = RIVAL_COMPARISONS.find((x) => x.slug === slug)!;
    const meta = await generateMetadata({ params: Promise.resolve({ rival: slug }) });
    expect(meta.alternates?.canonical).toBe(`/compare/${slug}`);
    const html = await render(slug);
    expect(html).toContain("Pick V19 if");
    expect(html).toContain(`Stay with ${c.rival} if`);
    expect(c.pickRival.length).toBeGreaterThan(0);
    expect(html).toMatch(/\d{1,2} December 2026/);
    expect(html).toContain(`href="${c.next.href}"`);
  });

  it("matches the audit counts in the parity files", () => {
    const count = (file: string, status: string) => Number(readFileSync(file, "utf8").match(new RegExp(`\\| ${status} \\| (\\d+) \\|`))?.[1]);
    const h = "docs/product/parity/harness-verified.md", o = "docs/product/parity/octopus-verified.md", g = "docs/product/parity/github-verified.md";
    const sum = (f: string) => count(f, "HAS") + count(f, "USES");
    const harness = RIVAL_COMPARISONS[0].audit.summary, octopus = RIVAL_COMPARISONS[1].audit.summary, github = RIVAL_COMPARISONS[2].audit.summary;
    expect(harness).toContain(`${sum(h)} fully covered, ${count(h, "PARTIAL")} partly, ${count(h, "MISSING")} missing`);
    expect(octopus).toContain(`${sum(o)} fully covered, ${count(o, "PARTIAL")} partly, ${count(o, "MISSING")} missing`);
    expect(github).toContain(`${sum(g)} of them fully, ${count(g, "PARTIAL")} partly`);
  });

  it("states V19's pricing and import offer from the live constants", async () => {
    const html = await render("harness");
    expect(html).toContain(`free for ${IMPORT_GRACE_MONTHS} months`);
    expect(SERVICE_PRICING.chargingStarts.startsWith("2027-07")).toBe(true);
    expect(html).toContain("from July 2027");
  });

  it("makes no price, ranking or compliance claims about anyone", async () => {
    for (const c of RIVAL_COMPARISONS) {
      const html = (await render(c.slug)).replace(/<[^>]+>/g, " ");
      expect(html).not.toMatch(/\$\d[\d,]*\s*(per|\/)\s*(user|seat)/i);
      expect(html).not.toMatch(/(cheaper|faster|better) than|#1|number one|best-in-class/i);
      expect(html).not.toMatch(/SOC ?2 (compliant|certified)|certified/i);
    }
  });
});
