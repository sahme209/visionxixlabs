import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { GET } from "../profile.json/route";
import { TRUST_CONTROLS, controlCounts } from "@/lib/trust/controlLibrary";
import { TRUST_DOCUMENTS } from "@/lib/trust/documentLibrary";
import { reviewPackFiles } from "@/lib/trust/reviewPack";
import { SECURITY_QUESTIONNAIRE } from "@/lib/trust/securityQuestionnaire";
import { SECURITY_POLICIES, SUBPROCESSORS } from "@/lib/trust/trustCenter";
import { REGULATION_PAGES, regulationControlRows } from "@/lib/marketing/regulationPages";
import { TRUST_PROFILE_SCHEMA, trustProfile, trustProfileJson } from "@/lib/trust/trustProfile";

const ORIGIN = "https://visionxixlabs.com";
const CERTIFICATION_CLAIM = /\b(SOC 2 (Type I{1,2} )?(certified|compliant|attested)|ISO(\/IEC)? 27001 certified|we are certified|audited by)\b/i;

function routeExists(href: string): boolean {
  const p = href.replace(ORIGIN, "").split(/[?#]/)[0];
  if (p === "" || p === "/") return true;
  if (p.startsWith("/.well-known/")) return fs.existsSync(path.join(process.cwd(), "public", p));
  const seg = p.replace(/^\//, "").split("/");
  for (const group of ["app/(marketing)", "app"]) {
    let dir = path.join(process.cwd(), group);
    let ok = true;
    for (const s of seg) {
      const direct = path.join(dir, s);
      if (fs.existsSync(direct)) { dir = direct; continue; }
      const dyn = fs.existsSync(dir) ? fs.readdirSync(dir).find((d) => /^\[.+\]$/.test(d)) : undefined;
      if (!dyn) { ok = false; break; }
      dir = path.join(dir, dyn);
    }
    if (ok && (fs.existsSync(path.join(dir, "page.tsx")) || fs.existsSync(path.join(dir, "route.ts")))) return true;
  }
  return false;
}

describe("trust profile", () => {
  const profile = trustProfile();

  it("publishes availability as measured, with no SLA, and every link resolves", () => {
    const a = profile.availability;
    expect(a.uptimeSla).toBe(false);
    expect(a.statement).toMatch(/No contractual uptime or support SLA/);
    expect(a.statement).toMatch(/never as up/);
    expect(a.statuspageApi).toHaveLength(8);
    expect(a.uptimeWindowsDays).toEqual([7, 30, 90]);
    expect(a.uptimeCounting).toMatch(/first hourly check/);
    expect(a.uptimeCounting).toMatch(/counts against the figure/);
    expect(a.uptimeCounting).toMatch(/since <date>/);
    const urls = [a.statusPage, a.uptimeHistoryCsv, a.statusJson, a.incidentFeed, a.maintenanceCalendar, a.badge, a.uptimeBadge, ...a.statuspageApi];
    for (const u of urls) {
      expect(u.startsWith(ORIGIN), u).toBe(true);
      expect(routeExists(u), u).toBe(true);
    }
  });

  it("covers every control, answer, subprocessor, policy and document", () => {
    expect(profile.schema).toBe(TRUST_PROFILE_SCHEMA);
    expect(profile.controls.items).toHaveLength(TRUST_CONTROLS.length);
    expect(profile.controls.counts).toEqual(controlCounts());
    expect(profile.questionnaire.items).toHaveLength(SECURITY_QUESTIONNAIRE.length);
    expect(profile.subprocessors).toHaveLength(SUBPROCESSORS.length);
    expect(profile.subprocessors.find((s) => s.name === "Amazon Web Services")?.inUseFrom).toBe("2026-12-21");
    expect(profile.subprocessors.filter((s) => s.inUseFrom === null).length).toBeGreaterThan(0);
    expect(profile.policies.items).toHaveLength(SECURITY_POLICIES.length);
    expect(profile.documents).toHaveLength(TRUST_DOCUMENTS.length);
  });

  it("claims no certification and keeps the gaps and No answers", () => {
    expect(profile.assurance.certifications).toEqual([]);
    expect(profile.assurance.thirdPartyPenetrationTest).toBe(false);
    expect(profile.assurance.selfAssessments.every((a) => a.audited === false)).toBe(true);
    expect(profile.controls.items.some((c) => c.status === "not_yet")).toBe(true);
    expect(profile.questionnaire.items.some((q) => q.answer === "No")).toBe(true);
    expect(trustProfileJson()).not.toMatch(CERTIFICATION_CLAIM);
  });

  it("lists every change-safety framework with the regulation page's references and no certification", () => {
    const cs = profile.changeSafety;
    expect(cs.statement).toMatch(/holds none of these certifications or authorizations/);
    expect(cs.readinessCheck).toMatch(/Nothing is sent to V19/);
    expect(cs.readinessCheck).toMatch(/not an assessment or legal advice/);
    expect(cs.frameworks.map((f) => f.id)).toEqual(REGULATION_PAGES.map((p) => p.framework));
    for (const page of REGULATION_PAGES) {
      const f = cs.frameworks.find((x) => x.id === page.framework)!;
      expect(f.certificationHeld).toBe(false);
      expect(f.readinessCheck).toBe(`${ORIGIN}/change-safety/${page.slug}#readiness`);
      expect(Object.keys(f.references)).toEqual(cs.controls);
      for (const row of regulationControlRows(page)) expect(f.references[row.key]).toBe(row.reference);
    }
    expect(profile.sharedResponsibility.csv).toBe(`${ORIGIN}/trust/responsibility.csv`);
  });

  it("keeps Node-only code out of the profile's imports so the Trust page can bundle it", () => {
    for (const file of ["lib/compliance/regulatorFrameworks.ts", "lib/marketing/regulationPages.ts", "lib/trust/sharedResponsibility.ts", "lib/trust/trustProfile.ts"]) {
      expect(fs.readFileSync(path.join(process.cwd(), file), "utf8"), file).not.toMatch(/from "node:|regulatorPack"/);
    }
  });

  it("links only to pages and files that exist", () => {
    const urls: string[] = [];
    JSON.stringify(profile, (_k, v) => {
      if (typeof v === "string" && v.startsWith(ORIGIN)) urls.push(v);
      return v;
    });
    expect(urls.length).toBeGreaterThan(50);
    for (const u of new Set(urls)) expect(routeExists(u), u).toBe(true);
  });

  it("is served as JSON, listed in the document library and included in the review pack", async () => {
    const res = GET();
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(await res.text()).toBe(trustProfileJson());
    expect(TRUST_DOCUMENTS.find((d) => d.id === "profile")?.href).toBe("/trust/profile.json");
    expect(reviewPackFiles()["trust-profile.json"]).toBe(trustProfileJson());
  });
});

describe("trust profile incident response", () => {
  it("matches the DPA, the plan's control status and the incident list", async () => {
    const { trustProfile, CUSTOMER_NOTICE_HOURS } = await import("@/lib/trust/trustProfile");
    const { DPA_SECTIONS } = await import("@/lib/trust/dpaTemplate");
    const { TRUST_CONTROLS } = await import("@/lib/trust/controlLibrary");
    const ir = trustProfile("https://visionxixlabs.com").incidentResponse;
    const incidents = DPA_SECTIONS.find((s) => s.id === "incidents");
    expect(incidents?.paragraphs.join(" ")).toContain(`within ${CUSTOMER_NOTICE_HOURS} hours`);
    const eng07 = TRUST_CONTROLS.find((c) => c.id === "ENG-07");
    expect(ir.planControlStatus).toBe(eng07?.status);
    expect(ir.tabletopTested).toBe(eng07?.status === "in_place");
    expect(ir.tabletopTested).toBe(false);
    expect(ir.incidentList).toBe("https://visionxixlabs.com/status/incidents.csv");
    expect(ir.firstUpdateMedian).toBe("https://visionxixlabs.com/status#status-past");
    expect(ir.firstUpdateMedianDays).toBe(90);
    expect(ir.incidentListSince).toBe("https://visionxixlabs.com/status/incidents.csv?since={YYYY-MM-DD}");
  });
});

describe("trust profile AI agents", () => {
  it("lists every AI agents answer as given, keeps the defaults off and never calls the Agent's own done claim verified", () => {
    const ai = trustProfile(ORIGIN).aiAgents;
    const expected = SECURITY_QUESTIONNAIRE.filter((q) => q.domain === "AI agents");
    expect(expected.length).toBeGreaterThanOrEqual(4);
    expect(ai.answers.map((a) => [a.id, a.answer])).toEqual(expected.map((q) => [q.id, q.answer]));
    expect(ai.answers.find((a) => a.id === "AI-03")?.answer).toBe("Partial");
    expect(ai.productionChangesNeedPerson).toBe(true);
    expect(ai.backgroundGoalsDefault).toBe("off");
    expect(ai.sandboxRunsDefault).toBe("off");
    expect(ai.agentDoneClaimVerified).toBe(false);
    expect(ai.statement).not.toMatch(CERTIFICATION_CLAIM);
    for (const u of [ai.buildMode, ai.backgroundGoals, ai.sandboxRuns, ai.thirdPartyAgents]) expect(routeExists(u), u).toBe(true);
  });
});
