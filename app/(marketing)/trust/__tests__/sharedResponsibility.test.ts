import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import SharedResponsibilityPage from "../responsibility/page";
import { GET } from "../responsibility.csv/route";
import { SHARED_RESPONSIBILITY, rowControls, sharedResponsibilityCsv } from "@/lib/trust/sharedResponsibility";
import { TRUST_CONTROLS } from "@/lib/trust/controlLibrary";
import sitemap from "@/app/sitemap";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, "&");

describe("shared responsibility", () => {
  it("rests every row on real controls and fills every column", () => {
    const ids = new Set(TRUST_CONTROLS.map((c) => c.id));
    expect(new Set(SHARED_RESPONSIBILITY.map((r) => r.id)).size).toBe(SHARED_RESPONSIBILITY.length);
    for (const r of SHARED_RESPONSIBILITY) {
      expect(r.controls.length, r.id).toBeGreaterThan(0);
      for (const c of r.controls) expect(ids.has(c), `${r.id}/${c}`).toBe(true);
      for (const v of [r.area, r.v19, r.you, r.selfHosted]) expect(v.trim().length, r.id).toBeGreaterThan(0);
    }
  });

  it("shows the status of every control that is not fully in place", () => {
    const t = text(renderToStaticMarkup(SharedResponsibilityPage()));
    for (const r of SHARED_RESPONSIBILITY) {
      expect(t).toContain(r.area);
      for (const c of rowControls(r)) {
        if (c.status !== "in_place") expect(t).toContain(`${c.id} · ${c.statusLabel}`);
      }
    }
    // The rows that lean on unfinished controls say so in their own words too.
    const backups = SHARED_RESPONSIBILITY.find((r) => r.id === "backups")!;
    expect(backups.v19).toMatch(/has not been tested/);
    expect(t).not.toMatch(/\b(certified|guarantee|fully compliant|SOC 2 compliant)\b/i);
    expect(t).toContain("not audited");
  });

  it("links only to pages that exist and is in the sitemap", () => {
    const html = renderToStaticMarkup(SharedResponsibilityPage());
    for (const href of [...html.matchAll(/href="(\/[^"#?]*)/g)].map((m) => m[1])) {
      if (href === "/trust/responsibility.csv") continue;
      const p = href === "/" ? "app/page.tsx" : href;
      const candidates = [`app${p}/page.tsx`, `app/(marketing)${p}/page.tsx`, `app${p}/route.ts`, `app/(marketing)${p}/route.ts`];
      expect(candidates.some((c) => existsSync(c)), href).toBe(true);
    }
    expect(sitemap().some((e) => e.url.endsWith("/trust/responsibility"))).toBe(true);
  });

  it("downloads as a formula-safe CSV with one line per area", async () => {
    const csv = sharedResponsibilityCsv();
    const lines = csv.trimEnd().split("\r\n");
    expect(lines).toHaveLength(SHARED_RESPONSIBILITY.length + 1);
    expect(lines[0]).toBe('"Area","V19 does","You do","If you self-host (preview)","Controls"');
    expect(csv).toContain("INF-06 Not yet");
    const res = GET();
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
    expect(await res.text()).toBe(csv);
  });
});
