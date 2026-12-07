import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RegulationPage, { generateMetadata, generateStaticParams } from "../[regulation]/page";
import ChangeSafetyPage from "../page";
import RegulationBriefPage, { generateMetadata as briefMetadata, generateStaticParams as briefParams } from "../[regulation]/brief/page";
import { REGULATION_PAGES, regulationControlRows } from "@/lib/marketing/regulationPages";
import { REGULATOR_CONTROLS, REGULATOR_FRAMEWORKS } from "@/lib/compliance/regulatorPack";
import sitemap from "@/app/sitemap";

const render = async (slug: string) => renderToStaticMarkup(await RegulationPage({ params: Promise.resolve({ regulation: slug }) }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'");

describe("per-regulation change safety pages", () => {
  it("builds one static page per regulation", () => {
    expect(generateStaticParams()).toEqual(["sox", "pci-dss", "hipaa", "dora", "soc-2", "iso-27001", "hitrust", "nist-800-53"].map((regulation) => ({ regulation })));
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
      expect(t).not.toMatch(/V19 (is|makes you) (SOC ?2|PCI|HIPAA|DORA|SOX|ISO ?27001|HITRUST|NIST|FedRAMP)[- ]?(compliant|certified|authorized)/i);
      expect(t).not.toMatch(/\b(guarantee|fully compliant|audit-ready|certified by)\b/i);
      expect(t).not.toMatch(/#1|number one|best-in-class/i);
    }
  });

  it("is honest about V19's own status where it matters", async () => {
    expect(text(await render("soc-2"))).toMatch(/holds no SOC 2 report/);
    expect(text(await render("hipaa"))).toMatch(/does not sign business associate agreements/);
    expect(text(await render("pci-dss"))).toMatch(/not designed to store cardholder data/);
    expect(text(await render("iso-27001"))).toMatch(/not ISO 27001 certified/);
    expect(text(await render("hitrust"))).toMatch(/holds no HITRUST certification/);
    expect(text(await render("nist-800-53"))).toMatch(/holds no FedRAMP authorization/);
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

  describe("printable brief", () => {
    const renderBrief = async (slug: string) => renderToStaticMarkup(await RegulationBriefPage({ params: Promise.resolve({ regulation: slug }) }));

    it("exists for every regulation, is linked from its page and listed in the sitemap", async () => {
      expect(briefParams()).toEqual(generateStaticParams());
      const urls = sitemap().map((e) => e.url);
      for (const p of REGULATION_PAGES) {
        expect(await render(p.slug)).toContain(`href="/change-safety/${p.slug}/brief"`);
        expect(urls.some((u) => u.endsWith(`/change-safety/${p.slug}/brief`))).toBe(true);
        const meta = await briefMetadata({ params: Promise.resolve({ regulation: p.slug }) });
        expect(meta.alternates?.canonical).toBe(`/change-safety/${p.slug}/brief`);
        expect(meta.description!.length).toBeLessThanOrEqual(260);
      }
    });

    it.each(REGULATION_PAGES.map((p) => p.slug))("%s brief matches its page: asks, all seven references, limits and full source URLs", async (slug) => {
      const p = REGULATION_PAGES.find((x) => x.slug === slug)!;
      const html = await renderBrief(slug);
      const t = text(html);
      for (const a of p.asks) expect(html).toContain(a.cite.replace(/&/g, "&amp;"));
      for (const r of regulationControlRows(p)) expect(html).toContain(r.reference);
      for (const l of p.limits) expect(t.replace(/\s+/g, " ")).toContain(l.replace(/&/g, "&amp;").replace(/'/g, "'").slice(0, 40));
      // Links do not survive print, so every source URL is printed as text.
      for (const s of p.sources) expect(t).toContain(s.href.replace(/&/g, "&amp;"));
      expect(t).toContain("not legal advice");
      expect(t).toContain("does not make you compliant");
      expect(html).toContain("@media print");
      expect(t).toContain(`https://visionxixlabs.com/change-safety/${slug}#readiness`);
      expect(t).toContain("It is a self-check, not an assessment.");
    });

    it("never claims compliance or a certification for V19", async () => {
      for (const p of REGULATION_PAGES) {
        const t = text(await renderBrief(p.slug));
        expect(t).not.toMatch(/V19 (is|makes you) (SOC ?2|PCI|HIPAA|DORA|SOX|ISO ?27001|HITRUST|NIST|FedRAMP)[- ]?(compliant|certified|authorized)/i);
        expect(t).not.toMatch(/\b(guarantee|fully compliant|audit-ready|certified by)\b/i);
      }
    });
  });
});
