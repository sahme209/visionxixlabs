// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { TrustClient } from "../TrustClient";
import { GET as getControlsCsv } from "../controls.csv/route";
import { GET as getSubprocessorFeed } from "../subprocessors.xml/route";
import { GET as getCrosswalkCsv } from "../../change-safety/crosswalk.csv/route";
import CrosswalkPage from "../../change-safety/crosswalk/page";
import ContactPage from "../../contact/page";
import { CONTROL_CATEGORIES, TRUST_CONTROLS, controlCounts, controlLibraryCsv, filterControls } from "@/lib/trust/controlLibrary";
import { SUBPROCESSOR_CHANGES, SUBPROCESSOR_NOTICE_DAYS, TRUST_DOCUMENTS, documentRequestHref, subprocessorFeed, trustDocument } from "@/lib/trust/documentLibrary";
import { SOC2_SELF_ASSESSMENT } from "@/lib/trust/soc2SelfAssessment";
import { SUBPROCESSORS } from "@/lib/trust/trustCenter";
import { CROSSWALK_FRAMEWORKS, crosswalkCsv, crosswalkRows } from "@/lib/marketing/regulationCrosswalk";
import { REGULATOR_CONTROLS, REGULATOR_FRAMEWORKS } from "@/lib/compliance/regulatorPack";
import { statusBadgeSvg } from "@/lib/status/statusBadge";
import { DPA_ANNEXES, DPA_SECTIONS } from "@/lib/trust/dpaTemplate";
import { TRUST_SEARCH_INDEX, TRUST_SEARCH_SUGGESTIONS, searchTrust } from "@/lib/trust/trustSearch";
import { SECURITY_UPDATES } from "@/lib/trust/securityUpdates";
import TrustSummaryPage from "../summary/page";
import { SECURITY_QUESTIONNAIRE } from "@/lib/trust/securityQuestionnaire";

globalThis.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } root = null; rootMargin = ""; thresholds = []; } as unknown as typeof IntersectionObserver;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const CERTIFICATION_CLAIM = /\b(SOC ?2 (Type I{1,2} )?(compliant|certified|report available)|ISO 27001 certified|STAR (certified|certification achieved)|audited by|we are compliant|guaranteed uptime)\b/i;

/** Walks a URL path through the app folders, taking a [param] folder where no fixed one matches. */
function resolveRouteDir(root: string, path: string): string | null {
  let dir = root;
  for (const seg of path.split("/").filter(Boolean)) {
    if (existsSync(`${dir}/${seg}`)) { dir = `${dir}/${seg}`; continue; }
    const dynamic = existsSync(dir) ? readdirSync(dir).find((d) => /^\[[^.].*\]$/.test(d)) : undefined;
    if (!dynamic) return null;
    dir = `${dir}/${dynamic}`;
  }
  return dir;
}

/** Every page path a control or document points at must exist, and every /trust anchor must be on the page. */
function assertLinkTarget(href: string, trustIds: Set<string>) {
  const [pathAndQuery, hash] = href.split("#");
  const path = pathAndQuery.split("?")[0];
  if (path === "/trust") { expect(trustIds.has(hash), `missing #${hash} on /trust`).toBe(true); return; }
  if (path === "/status" || path === "/contact") return;
  if (path === "/trust/dpa" && hash) { expect([...DPA_SECTIONS, ...DPA_ANNEXES].some((x) => x.id === hash), `missing #${hash} in the DPA`).toBe(true); return; }
  const policy = /^\/trust\/policies\/(pol-0[1-7]|all)$/.exec(path);
  if (policy) return;
  const route = ["app", "app/(marketing)"].map((root) => resolveRouteDir(root, path)).find((dir) => dir && (existsSync(`${dir}/page.tsx`) || existsSync(`${dir}/route.ts`)));
  expect(route, `no page for ${path}`).toBeTruthy();
  if (hash && route) expect(readFileSync(`${route}/page.tsx`, "utf8"), `missing #${hash} on ${path}`).toMatch(new RegExp(`id(=|: )["\`{][^"\`]*${hash}`));
}

describe("trust center control library", () => {
  it("is honest: every control self-assessed, gaps shown, unique ids and categories", () => {
    const counts = controlCounts();
    expect(counts.total).toBe(TRUST_CONTROLS.length);
    expect(counts.not_yet).toBeGreaterThan(0);
    expect(counts.partial).toBeGreaterThan(0);
    expect(new Set(TRUST_CONTROLS.map((c) => c.id)).size).toBe(TRUST_CONTROLS.length);
    for (const c of TRUST_CONTROLS) {
      expect(CONTROL_CATEGORIES.some((k) => k.id === c.category)).toBe(true);
      expect(c.detail).not.toMatch(CERTIFICATION_CLAIM);
    }
    const csv = controlLibraryCsv();
    expect(csv.split("\r\n")[0]).toContain("our mapping");
    expect(csv).toContain("not audited");
  });

  it("agrees with the SOC 2 self-assessment on the known gaps", () => {
    const byId = new Map(TRUST_CONTROLS.map((c) => [c.id, c.status]));
    expect(byId.get("ENG-08")).toBe("not_yet"); // no penetration test
    expect(byId.get("INF-06")).toBe("not_yet"); // no tested restore
    expect(byId.get("ORG-08")).toBe("not_yet"); // no insurance
    const cc7 = SOC2_SELF_ASSESSMENT.find((c) => c.id === "CC7")!;
    expect(cc7.gaps).toMatch(/penetration test/);
  });

  it("links every control and document to something that exists", () => {
    const source = readFileSync("app/(marketing)/trust/TrustClient.tsx", "utf8") + readFileSync("app/(marketing)/trust/TrustOverview.tsx", "utf8");
    const ids = new Set([...source.matchAll(/id="([a-z0-9-]+)"/g)].map((m) => m[1]));
    for (const c of TRUST_CONTROLS) assertLinkTarget(c.evidence, ids);
    for (const d of TRUST_DOCUMENTS) if (d.href) assertLinkTarget(d.href, ids);
  });

  it("filters by category, status and free text", () => {
    expect(filterControls(TRUST_CONTROLS, { category: "data" }).every((c) => c.category === "data")).toBe(true);
    expect(filterControls(TRUST_CONTROLS, { status: "not_yet" }).length).toBe(controlCounts().not_yet);
    expect(filterControls(TRUST_CONTROLS, { query: "cc6.1" }).every((c) => c.soc2 === "CC6.1")).toBe(true);
    expect(filterControls(TRUST_CONTROLS, { query: "zzz-no-match" })).toHaveLength(0);
  });

  it("renders the board, filters it, and shows the document library with request links", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(createElement(TrustClient));
    const board = screen.getByRole("heading", { name: "Security controls" }).closest("section")!;
    const total = TRUST_CONTROLS.length;
    expect(within(board).getByText(`Showing ${total} of ${total} controls`)).toBeTruthy();
    fireEvent.click(within(board).getByRole("button", { name: /^Not yet/ }));
    expect(within(board).getByText(`Showing ${controlCounts().not_yet} of ${total} controls`)).toBeTruthy();
    fireEvent.change(within(board).getByLabelText("Search controls"), { target: { value: "penetration" } });
    expect(within(board).getByText(`Showing 1 of ${total} controls`)).toBeTruthy();
    expect(board.textContent).toContain("V19 holds neither certification");

    const library = screen.getByRole("heading", { name: "Document library" }).closest("section")!;
    const request = within(library).getByRole("link", { name: "Request Completed CAIQ v4.1 (CSA STAR Level 1)" });
    expect(request.getAttribute("href")).toBe("/contact?topic=security&document=caiq");
    expect(within(library).getByRole("link", { name: "Download Security control library" }).getAttribute("href")).toBe("/trust/controls.csv");
    expect(library.textContent).toContain("SOC 2 Type I or Type II report");
    expect(library.textContent).toContain("Not available yet");
  });

  it("shows live status from the public probe", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ overall: "operational", generatedAt: "2026-12-05T10:00:00.000Z", components: [{ id: "api", label: "API", verdict: "operational" }, { id: "autonomy_loop", label: "Loop", verdict: "unknown", informational: true }] }), { status: 200 })));
    render(createElement(TrustClient));
    expect(await screen.findByText("All systems operational")).toBeTruthy();
    expect(screen.getByText(/1 of 1 components operational/)).toBeTruthy();
  });

  it("serves the control CSV and a valid subprocessor feed", async () => {
    const csv = await getControlsCsv();
    expect(csv.headers.get("content-disposition")).toContain("v19-security-controls.csv");
    expect(await csv.text()).toBe(controlLibraryCsv());
    const feed = await (await getSubprocessorFeed()).text();
    expect(feed).toBe(subprocessorFeed("https://visionxixlabs.com"));
    expect(feed).toContain("<feed xmlns=\"http://www.w3.org/2005/Atom\">");
    for (const s of SUBPROCESSORS) expect(feed).toContain(s.name.replace(/&/g, "&amp;"));
    expect(SUBPROCESSOR_CHANGES.every((c, i, a) => i === 0 || a[i - 1].date >= c.date)).toBe(true);
  });
});

describe("document requests", () => {
  it("prefills the contact form only from the fixed library", async () => {
    render(await ContactPage({ searchParams: Promise.resolve({ topic: "security", document: "caiq" }) }));
    expect((screen.getByRole("textbox", { name: /what went wrong/i }) as HTMLTextAreaElement).value).toContain("Please send me: Completed CAIQ v4.1");
    cleanup();
    render(await ContactPage({ searchParams: Promise.resolve({ topic: "security", document: "<script>" }) }));
    expect((screen.getByRole("textbox", { name: /what went wrong/i }) as HTMLTextAreaElement).value).toBe("");
    expect(trustDocument("controls")?.access).toBe("download");
    expect(documentRequestHref({ id: "w9" })).toBe("/contact?topic=security&document=w9");
  });

  it("still opens the Security topic for the security.txt link", async () => {
    render(await ContactPage({ searchParams: Promise.resolve({ intent: "security" }) }));
    expect(screen.getByRole("button", { name: "Security" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("framework crosswalk", () => {
  it("is built from the regulator pack references for every framework", () => {
    const rows = crosswalkRows();
    expect(rows).toHaveLength(7);
    expect(CROSSWALK_FRAMEWORKS.map((f) => f.id)).toEqual([...REGULATOR_FRAMEWORKS]);
    for (const r of rows) for (const f of REGULATOR_FRAMEWORKS) expect(r.refs[f]).toBe(REGULATOR_CONTROLS[r.key].refs[f] ?? "");
    for (const f of CROSSWALK_FRAMEWORKS) if (f.href) expect(existsSync(`app/(marketing)/change-safety/[regulation]/page.tsx`)).toBe(true);
    expect(crosswalkCsv()).toContain("Not a statement of compliance");
  });

  it("renders the matrix and serves the CSV", async () => {
    render(createElement(CrosswalkPage));
    const table = screen.getByRole("table");
    expect(within(table).getByRole("link", { name: "DORA" }).getAttribute("href")).toBe("/change-safety/dora");
    expect(table.textContent).toContain("A.8.32");
    expect(document.body.textContent).toMatch(/Vision XIX Labs holds none of these certifications/);
    expect(document.body.textContent).not.toMatch(CERTIFICATION_CLAIM);
    expect(await (await getCrosswalkCsv()).text()).toBe(crosswalkCsv());
  });

  it("names every framework in its description and links each one-page brief and readiness self-check", async () => {
    const { metadata } = await import("../../change-safety/crosswalk/page");
    for (const f of CROSSWALK_FRAMEWORKS) expect(String(metadata.description)).toContain(f.short);
    render(createElement(CrosswalkPage));
    for (const f of CROSSWALK_FRAMEWORKS.filter((x) => x.href)) {
      const briefs = screen.getAllByRole("link", { name: f.short }).map((a) => a.getAttribute("href"));
      expect(briefs).toContain(`${f.href}/brief`);
      expect(briefs).toContain(`${f.href}#readiness`);
    }
  });
});

describe("status badge", () => {
  it("renders a fixed label per verdict and never echoes other text", () => {
    expect(statusBadgeSvg("operational")).toContain("V19 status: operational");
    expect(statusBadgeSvg("down")).toContain("outage");
    expect(statusBadgeSvg("bogus" as never)).toContain("unknown");
    expect(statusBadgeSvg("degraded")).toMatch(/^<svg [^>]*role="img"/);
  });
});

describe("trust search and security updates", () => {
  const trustIds = () => {
    const source = readFileSync("app/(marketing)/trust/TrustClient.tsx", "utf8") + readFileSync("app/(marketing)/trust/TrustOverview.tsx", "utf8");
    return new Set([...source.matchAll(/id="([a-z0-9-]+)"/g)].map((m) => m[1]));
  };

  it("finds the published answer for common review questions", () => {
    expect(searchTrust("Do you support SSO?")[0].id).toBe("IAM-01");
    expect(searchTrust("pentest").map((r) => r.id)).toEqual(expect.arrayContaining(["GOV-02", "ENG-08"]));
    expect(searchTrust("AI training")[0].id).toBe("DAT-06");
    expect(searchTrust("")).toEqual([]);
    // Availability and outage wording finds the measured uptime and incident answers, never a promise.
    expect(searchTrust("What was your availability last quarter?").slice(0, 3).map((r) => r.id)).toContain("doc-uptime-history");
    expect(searchTrust("How much downtime have you had?").slice(0, 3).map((r) => r.id)).toEqual(expect.arrayContaining(["BCP-02"]));
    // Common questionnaire wording that used to return nothing now finds the published answer.
    expect(searchTrust("Are you GDPR compliant?")[0].id).toBe("GOV-07");
    expect(searchTrust("Do you sign a BAA?")[0].id).toBe("DAT-07");
    expect(searchTrust("What is your RTO and RPO?").length).toBeGreaterThan(0);
    expect(searchTrust("What happens to our data if we cancel?")[0].id).toBe("DAT-05");
    expect(searchTrust("How do you handle secrets and keys?").slice(0, 3).map((r) => r.id)).toContain("DAT-03");
    // A word nothing matches, with no synonym, still returns nothing.
    expect(searchTrust("zebra quokka")).toEqual([]);
    expect(searchTrust("Do you use AWS?")[0]?.id).toBe("sub-Amazon Web Services");
    expect(searchTrust("Which cloud provider hosts the service?")[0]?.id).toBe("DAT-04");
    expect(searchTrust("How do you notify customers of outages?").slice(0, 5).map((r) => r.id)).toEqual(expect.arrayContaining(["IR-01", "IR-02"]));
    expect(searchTrust("the of and")).toEqual([]);
    expect(searchTrust("How are encryption keys managed and rotated?")[0]?.id).toBe("DAT-08");
    expect(searchTrust("Can the AI agent deploy to production without approval?")[0]?.id).toBe("AI-01");
    expect(searchTrust("Can we govern GitHub Copilot or Cursor agents?")[0]?.id).toBe("AI-03");
    expect(searchTrust("Can a background agent merge or deploy while nobody is watching?")[0]?.id).toBe("AI-04");
    expect(searchTrust("zzzz qqqq")).toEqual([]);
    for (const s of TRUST_SEARCH_SUGGESTIONS) expect(searchTrust(s).length, s).toBeGreaterThan(0);
  });

  it("finds each change-safety framework page without outranking the questionnaire answers", () => {
    expect(searchTrust("HIPAA")[0].href).toBe("/change-safety/hipaa");
    expect(searchTrust("DORA change management")[0].href).toBe("/change-safety/dora");
    expect(searchTrust("readiness self-check").some((r) => r.kind === "framework")).toBe(true);
    expect(searchTrust("Do you have a SOC 2 report?")[0].kind).toBe("answer");
    expect(searchTrust("Are you ISO 27001 certified?")[0].kind).toBe("answer");
    for (const e of TRUST_SEARCH_INDEX.filter((x) => x.kind === "framework")) {
      expect(e.body).toMatch(/holds no certification or authorization/);
      expect(`${e.title} ${e.verdict} ${e.body}`).not.toMatch(CERTIFICATION_CLAIM);
    }
  });

  it("indexes only existing pages, with unique keys", () => {
    const ids = trustIds();
    expect(new Set(TRUST_SEARCH_INDEX.map((e) => `${e.kind}-${e.id}`)).size).toBe(TRUST_SEARCH_INDEX.length);
    for (const e of TRUST_SEARCH_INDEX) assertLinkTarget(e.href, ids);
  });

  it("lists shipped updates newest first, honestly, linking to something real", () => {
    const ids = trustIds();
    expect(new Set(SECURITY_UPDATES.map((u) => u.id)).size).toBe(SECURITY_UPDATES.length);
    expect(SECURITY_UPDATES.every((u, i, a) => i === 0 || a[i - 1].date >= u.date)).toBe(true);
    for (const u of SECURITY_UPDATES) {
      expect(`${u.title} ${u.body}`).not.toMatch(CERTIFICATION_CLAIM);
      expect(u.date <= new Date().toISOString().slice(0, 10)).toBe(true);
      assertLinkTarget(u.href, ids);
    }
  });

  it("searches from the page and shows the updates", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(createElement(TrustClient));
    fireEvent.change(screen.getByLabelText("Ask the Trust Center"), { target: { value: "single sign-on" } });
    const results = screen.getByRole("list", { name: "Trust Center search results" });
    expect(within(results).getByRole("link", { name: "Do you support single sign-on with our identity provider?" }).getAttribute("href")).toBe("/docs/sso-setup");
    fireEvent.change(screen.getByLabelText("Ask the Trust Center"), { target: { value: "zzzz" } });
    expect(screen.getByText(/No published answer matches/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Penetration test" }));
    expect(within(screen.getByRole("list", { name: "Trust Center search results" })).getAllByRole("listitem").length).toBeGreaterThan(0);
    const updates = screen.getByRole("heading", { name: "Security updates" }).closest("section")!;
    expect(within(updates).getByRole("link", { name: SECURITY_UPDATES[0].title })).toBeTruthy();
  });
});

describe("trust at-a-glance AI agents card", () => {
  it("links to the summary's AI agents section, which exists, and counts the questionnaire answers", () => {
    render(createElement(TrustClient));
    const card = screen.getAllByRole("link").find((a) => a.getAttribute("href") === "/trust/summary#summary-ai-agents");
    expect(card).toBeTruthy();
    const ai = SECURITY_QUESTIONNAIRE.filter((q) => q.domain === "AI agents");
    expect(card!.textContent).toContain(`${ai.length} answers`);
    expect(card!.textContent).toContain("Partial");
    expect(ai.find((q) => q.id === "AI-03")?.answer).toBe("Partial");
    expect(readFileSync("app/(marketing)/trust/summary/page.tsx", "utf8")).toContain('id="summary-ai-agents"');
  });
});

describe("one-page trust summary", () => {
  it("states incident notice, the untested plan and the incident list", () => {
    render(createElement(TrustSummaryPage));
    const section = screen.getByRole("heading", { name: "Incident response" }).parentElement?.textContent ?? "";
    expect(section).toContain("within 72 hours");
    expect(section).toContain("https://visionxixlabs.com/trust/dpa#incidents");
    expect(section).toContain("https://visionxixlabs.com/status/incidents.csv");
    expect(section).toContain("last 12 months");
    const eng07 = TRUST_CONTROLS.find((c) => c.id === "ENG-07");
    expect(section).toContain(eng07?.status === "in_place" ? "has been tested" : "has not been tested in a tabletop exercise yet");
  });

  it("states the subprocessor notice period from the same constant the DPA test checks", () => {
    render(createElement(TrustSummaryPage));
    const section = screen.getByRole("heading", { name: "Subprocessors" }).parentElement?.textContent ?? "";
    expect(section).toContain(`at least ${SUBPROCESSOR_NOTICE_DAYS} days before it handles customer data`);
    expect(section).toContain("https://visionxixlabs.com/trust/subprocessors.xml");
  });

  it("summarises the AI agent answers from the questionnaire with their honest answers", () => {
    render(createElement(TrustSummaryPage));
    const section = screen.getByRole("heading", { name: "AI agents" }).parentElement?.textContent ?? "";
    for (const id of ["AI-01", "AI-02", "AI-03", "AI-04"]) expect(section).toContain(id);
    expect(section).toContain("Partial.");
    expect(section).toContain("https://visionxixlabs.com/docs/permissions-model#build-mode");
    expect(section).toContain("https://visionxixlabs.com/docs/agent-gateway#guard-hook");
  });

  it("summarises the same source with the gaps and no certification claims", () => {
    render(createElement(TrustSummaryPage));
    const text = document.body.textContent ?? "";
    const counts = controlCounts();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Vision XIX Labs LLC");
    expect(text).toContain(`${counts.in_place} of ${counts.total} in place`);
    expect(text).toContain("not audited");
    expect(text).toContain("Independent audits: none");
    expect(text).not.toMatch(CERTIFICATION_CLAIM);
    for (const c of TRUST_CONTROLS.filter((x) => x.status === "not_yet")) expect(text).toContain(c.id);
    for (const sp of SUBPROCESSORS) expect(text).toContain(sp.name);
    expect(screen.getByRole("button", { name: "Print or save as PDF" })).toBeTruthy();
    expect(trustDocument("summary")?.href).toBe("/trust/summary");
  });

  it("points to the framework evidence, shared responsibility and change feed, claiming none of the certifications", () => {
    render(createElement(TrustSummaryPage));
    const text = document.body.textContent ?? "";
    expect(text).toContain("holds none of these certifications or authorizations");
    expect(text).toContain("NIST 800-53");
    expect(text).toContain("https://visionxixlabs.com/trust/responsibility");
    expect(text).toContain("https://visionxixlabs.com/trust/changes.xml");
    expect(text).toContain("https://visionxixlabs.com/change-safety/sox#readiness");
    expect(text).toContain("it is a self-check, not an assessment");
  });

  it("gives an announced subprocessor's start date and objection deadline on paper", () => {
    render(createElement(TrustSummaryPage));
    const text = document.body.textContent ?? "";
    expect(text).toContain("Amazon Web Services");
    expect(text).toContain("Announced 2026-12-07, handles customer data from 2026-12-21; objections by 2026-12-20.");
  });
});
