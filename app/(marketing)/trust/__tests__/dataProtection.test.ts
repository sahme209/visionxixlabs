// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import DataProtectionPage from "../data/page";
import { DATA_PROTECTION_NOT_PROMISED, DATA_PROTECTION_SECTIONS } from "@/lib/trust/dataProtection";
import { SECURITY_UPDATES } from "@/lib/trust/securityUpdates";

afterEach(cleanup);

const CLAIM = /\b(HIPAA[- ](compliant|certified)|SOC ?2 (Type I{1,2} )?(compliant|certified)|we sign (a )?BAA|we guarantee|is guaranteed|fully secure|unbreakable)\b/i;

function pageExists(href: string): boolean {
  const path = href.split("#")[0].split("?")[0];
  const candidates = [`app${path}/page.tsx`, `app/(marketing)${path}/page.tsx`];
  return candidates.some((c) => existsSync(c));
}

describe("How V19 protects your data (/trust/data)", () => {
  it("renders every section and point", () => {
    render(createElement(DataProtectionPage));
    expect(screen.getByRole("heading", { level: 1, name: "How V19 protects your data" })).toBeTruthy();
    for (const s of DATA_PROTECTION_SECTIONS) {
      expect(screen.getByRole("heading", { level: 2, name: s.heading })).toBeTruthy();
      for (const p of s.points) expect(screen.getByRole("heading", { level: 3, name: p.title })).toBeTruthy();
    }
  });

  it("makes no certification or guarantee claim, and says what it doesn't promise", () => {
    render(createElement(DataProtectionPage));
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(CLAIM);
    expect(text).toContain("not a guarantee");
    expect(DATA_PROTECTION_NOT_PROMISED.join(" ")).toMatch(/do not claim HIPAA compliance/);
  });

  it("links only to pages and anchors that exist", () => {
    const ids = new Set(DATA_PROTECTION_SECTIONS.flatMap((s) => [s.id, ...s.points.map((p) => p.id)]));
    expect(ids.size).toBe(DATA_PROTECTION_SECTIONS.reduce((n, s) => n + 1 + s.points.length, 0));
    for (const s of DATA_PROTECTION_SECTIONS) {
      for (const p of s.points) {
        if (!p.href) continue;
        expect(pageExists(p.href), p.href).toBe(true);
        expect(p.linkText).toBeTruthy();
      }
    }
    expect(readFileSync("app/docs/settings/page.tsx", "utf8")).toContain('id="delete-workspace"');
  });

  it("is in the sitemap, on the Trust Center and linked from the round 4 update", () => {
    expect(readFileSync("app/sitemap.ts", "utf8")).toContain('page("/trust/data"');
    expect(readFileSync("app/(marketing)/trust/TrustClient.tsx", "utf8")).toContain('href: "/trust/data"');
    expect(SECURITY_UPDATES.find((u) => u.id === "2026-12-08-delete-workspace-with-receipt")?.href).toBe("/trust/data");
  });
});
