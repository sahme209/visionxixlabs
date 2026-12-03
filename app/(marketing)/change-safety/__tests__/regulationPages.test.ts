import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RegulationPage, { generateMetadata, generateStaticParams } from "../[regulation]/page";
import ChangeSafetyPage from "../page";
import { REGULATION_PAGES, regulationControlRows } from "@/lib/marketing/regulationPages";
import { REGULATOR_CONTROLS, REGULATOR_FRAMEWORKS } from "@/lib/compliance/regulatorPack";
import sitemap from "@/app/sitemap";

const render = async (slug: string) => renderToStaticMarkup(await RegulationPage({ params: Promise.resolve({ regulation: slug }) }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'");

describe("per-regulation change safety pages", () => {
  it("builds one static page per regulation", () => {
    expect(generateStaticParams()).toEqual(["sox", "pci-dss", "hipaa", "dora", "soc-2"].map((regulation) => ({ regulation })));
    for (const p of REGULATION_PAGES) expect(REGULATOR_FRAMEWORKS).toContain(p.framework);
  });

  it.each(REGULATION_PAGES.map((p) => p.slug))("%s has a canonical URL, all seven controls and its limits", async (slug) => {
    const p = REGULATION_PAGES.find((x) => x.slug === slug)!;
    const meta = await generateMetadata({ params: Promise.resolve({ regulation: slug }) });
    expect(meta.alternates?.canonical).toBe(`/change-safety/${slug}`);
    expect(meta.description!.length).toBeLessThanOrEqual(260);
    const html = await render(slug);
    const rows = regulationControlRows(p);
    expect(rows).toHaveLength(7);
    for (const r of rows) {
      expect(r.reference, `${slug}/${r.key}`).not.toBe("");
      expect(r.reference).toBe(REGULATOR_CONTROLS[r.key].refs[p.framework]);
      expect(html).toContain(r.reference);
    }
    const t = text(html);
    expect(t).toContain("Where V19 stops");
    expect(t).toContain("not legal advice");
    expect(t).toContain("does not make you compliant");
    for (const s of p.sources) expect(s.href).toMatch(/^https:\/\//);
  });

  it("never claims compliance or a certification for V19", async () => {
    for (const p of REGULATION_PAGES) {
      const t = text(await render(p.slug));
      expect(t).not.toMatch(/V19 (is|makes you) (SOC ?2|PCI|HIPAA|DORA|SOX)[- ]?(compliant|certified)/i);
      expect(t).not.toMatch(/\b(guarantee|fully compliant|audit-ready|certified by)\b/i);
      expect(t).not.toMatch(/#1|number one|best-in-class/i);
    }
  });

  it("is honest about V19's own status where it matters", async () => {
    expect(text(await render("soc-2"))).toMatch(/holds no SOC 2 report/);
    expect(text(await render("hipaa"))).toMatch(/does not sign business associate agreements/);
    expect(text(await render("pci-dss"))).toMatch(/not designed to store cardholder data/);
  });

  it("cites DORA Article 17 points as the delegated regulation letters them", () => {
    const dora = (k: keyof typeof REGULATOR_CONTROLS) => REGULATOR_CONTROLS[k].refs.dora;
    expect(dora("reviewed")).toBe("Art. 17(1)(b)");
    expect(dora("tested")).toBe("Art. 17(1)(c)(iii)");
    expect(dora("recorded")).toBe("Art. 17(1)(d)");
    expect(dora("rollback")).toBe("Art. 17(1)(e)");
    expect(dora("emergency")).toBe("Art. 17(1)(f)-(g)");
    // PCI DSS 6.5.2 is the post-change confirmation, not change detection.
    expect(Object.values(REGULATOR_CONTROLS).map((c) => c.refs.pci)).not.toContain("6.5.2");
  });

  it("is linked from the change safety page and listed in the sitemap", () => {
    const hub = renderToStaticMarkup(ChangeSafetyPage());
    const urls = sitemap().map((e) => e.url);
    for (const p of REGULATION_PAGES) {
      expect(hub).toContain(`href="/change-safety/${p.slug}"`);
      expect(urls.some((u) => u.endsWith(`/change-safety/${p.slug}`))).toBe(true);
    }
  });
});
