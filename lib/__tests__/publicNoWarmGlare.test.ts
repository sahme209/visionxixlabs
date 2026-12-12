import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Owner direction, 2026-12-05: no orange or amber glare on the website. Tinted surfaces, glows and
 * gradients in warm colours are not allowed; a warning sits on a neutral surface with a small dot.
 * Add a directory here once it has been cleaned so the tints cannot come back.
 */
const ROOT = join(__dirname, "../..");
const CLEAN = [
  "app/(marketing)/disciplines", "app/(marketing)/team-of-one", "app/(marketing)/_components", "app/(marketing)/compare",
  "app/(marketing)/personal", "app/(marketing)/start", "app/(marketing)/check", "app/(marketing)/proof", "app/(marketing)/change-safety", "app/(marketing)/switch", "app/(marketing)/support", "app/(marketing)/supporters",
  "app/terms", "app/privacy", "app/security", "app/(marketing)/plans", "app/accessibility", "app/blog", "app/press", "app/team", "app/principles", "app/handbook", "app/manifesto", "app/resources", "app/accept-invite", "app/demo", "app/docs", "app/not-found.tsx", "app/page.tsx",
  "components/docs", "components/marketing", "components/support",
  "components/BackgroundBlobs.tsx", "components/TestimonialsCarousel.tsx", "components/ServicePipeline.tsx", "components/CloudHeroCTAs.tsx",
];
const WARM_UTILITY = /(?<![\w-])(?:bg|from|via|to|shadow|border(?:-[trblxy])?|ring|outline)-(?:amber|orange|yellow)-\d+\/[\d.[\]]+/g;

/** Round 39, 2026-12-06: these website files no longer use the brand orange or coral utilities at all. */
const NO_BRAND_WARM = [
  "app/docs/quickstart-checklist/page.tsx",
  "components/marketing/SandboxNavigation.tsx",
  "components/home/MobileHome.tsx",
  "components/EnterpriseTrustSignals.tsx",
  "app/(marketing)/team-of-one/TeamOfOneClient.tsx",
  "app/(marketing)/disciplines/DisciplinesClient.tsx",
  "components/TestimonialsCarousel.tsx",
  "components/motion/SectionRail.tsx",
  "components/marketing/HomepageInteractiveDemo.tsx",
  "app/docs/page.tsx",
  "components/marketing/FeatureRow.tsx",
  "components/CaseStudyBlock.tsx",
  "components/ArchitectureReferenceCard.tsx",
  "components/StickyMobileCTA.tsx",
  "components/ServicePipeline.tsx",
  "components/FAQAccordion.tsx",
  "app/(marketing)/trust/TrustClient.tsx",
  "app/not-found.tsx",
];

function sourceFiles(path: string): string[] {
  const full = join(ROOT, path);
  if (statSync(full).isFile()) return [path];
  return readdirSync(full).flatMap((name) => {
    if (name === "__tests__" || name === "node_modules") return [];
    const child = join(path, name);
    if (statSync(join(ROOT, child)).isDirectory()) return sourceFiles(child);
    return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [child] : [];
  });
}

describe("no warm glare on the website", () => {
  it("has no amber, orange or yellow tinted utilities in cleaned website sources", () => {
    const hits = CLEAN.flatMap(sourceFiles).flatMap((file) =>
      (readFileSync(join(ROOT, file), "utf8").match(WARM_UTILITY) ?? []).map((match) => `${file}: ${match}`),
    );
    expect(hits).toEqual([]);
  });

  it("has no amber, orange or yellow text or borders at all on pages swept in round 88", () => {
    const swept = ["app/(marketing)/plans", "app/accessibility", "app/(marketing)/support/confirmation", "app/blog/page.tsx", "app/press", "app/team", "app/principles"];
    const anyWarm = /(?<![\w-])(?:text|bg|border|ring|from|via|to)-(?:amber|orange|yellow)-\d+/g;
    const hits = swept.flatMap(sourceFiles).flatMap((file) =>
      (readFileSync(join(ROOT, file), "utf8").match(anyWarm) ?? []).map((match) => `${file}: ${match}`),
    );
    expect(hits).toEqual([]);
  });

  it("has no brand orange or coral utilities in website files cleaned of them", () => {
    const hits = NO_BRAND_WARM.filter((file) => /brand-(?:orange|coral)/.test(readFileSync(join(ROOT, file), "utf8")));
    expect(hits).toEqual([]);
  });

  it("keeps brand-orange tints and glows out of the shared stylesheet", () => {
    const css = readFileSync(join(ROOT, "app/globals.css"), "utf8");
    expect(css.match(/rgba\(\s*(?:245,\s*78,\s*0|255,\s*120,\s*61|249,\s*115,\s*22)\s*,/g) ?? []).toEqual([]);
  });

  it("keeps the public accent neutral", () => {
    const css = readFileSync(join(ROOT, "app/v19-craft.css"), "utf8");
    expect(css).toContain("--craft-sun: #e8e5de;");
    expect(css).not.toMatch(/rgb\(236 210 164/);
  });
});
