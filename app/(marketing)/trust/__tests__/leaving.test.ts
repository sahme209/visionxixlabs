// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import LeavingPage from "../leaving/page";
import { EXPORT_EXCLUDED, EXPORT_TABLES } from "@/lib/compliance/workspaceFullExport";
import { LEAVING_STEPS, SOURCE_ESCROW } from "@/lib/trust/leaving";
import { trustProfile } from "@/lib/trust/trustProfile";
import { SECURITY_QUESTIONNAIRE } from "@/lib/trust/securityQuestionnaire";

afterEach(cleanup);

describe("If you leave V19 (/trust/leaving)", () => {
  it("lists every exported file and every excluded secret", () => {
    render(createElement(LeavingPage));
    expect(screen.getByRole("heading", { level: 1, name: "If you leave V19" })).toBeTruthy();
    for (const t of EXPORT_TABLES) expect(screen.getByText(`tables/${t.name}.ndjson`)).toBeTruthy();
    const text = document.body.textContent ?? "";
    for (const e of EXPORT_EXCLUDED) expect(text).toContain(e);
    expect(text).toContain("no row limit");
  });

  it("matches the Terms: 30 days to export, deletion within a further 60", () => {
    const terms = readFileSync("app/terms/page.tsx", "utf8");
    expect(terms).toContain("keep Customer Data for 30 days so it can be exported, then delete it from active systems within a further 60 days");
    const close = LEAVING_STEPS.find((s) => s.id === "close")!;
    expect(close.body).toContain("30 days");
    expect(close.body).toContain("further 60 days");
  });

  it("never describes escrow as in place", () => {
    expect(SOURCE_ESCROW.agentSigned).toBe(false);
    expect(SOURCE_ESCROW.available).toBe("on_request");
    render(createElement(LeavingPage));
    const text = document.body.textContent ?? "";
    expect(text).toContain("No escrow agent is signed yet");
    expect(text).not.toMatch(/escrow (is )?(in place|active|live)/i);
    expect(text).not.toMatch(/SOC ?2 (certified|compliant)|ISO ?27001 certified|guaranteed uptime/i);
  });

  it("links only to pages that exist and uses the security contact topic", () => {
    render(createElement(LeavingPage));
    const hrefs = Array.from(document.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "");
    expect(hrefs).toContain("/contact?topic=security");
    for (const href of hrefs) {
      const path = href.split(/[?#]/)[0];
      const candidates = [`app${path}/page.tsx`, `app/(marketing)${path}/page.tsx`];
      expect(candidates.some(existsSync), href).toBe(true);
    }
  });

  it("is published in profile.json and the questionnaire", () => {
    const p = trustProfile();
    expect(p.portability.page).toBe("https://visionxixlabs.com/trust/leaving");
    expect(p.portability.fullExport.rowLimit).toBeNull();
    expect(p.portability.fullExport.tables).toHaveLength(EXPORT_TABLES.length);
    expect(p.portability.sourceEscrow.agentSigned).toBe(false);
    const dat05 = SECURITY_QUESTIONNAIRE.find((q) => q.id === "DAT-05")!;
    expect(dat05.detail).toContain("no row limit");
    expect(dat05.reference).toBe("/trust/leaving");
  });
});
