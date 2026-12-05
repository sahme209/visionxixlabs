// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { TrustClient } from "../TrustClient";
import { GET as getControlsCsv } from "../controls.csv/route";
import { GET as getSubprocessorFeed } from "../subprocessors.xml/route";
import { GET as getCrosswalkCsv } from "../../change-safety/crosswalk.csv/route";
import CrosswalkPage from "../../change-safety/crosswalk/page";
import ContactPage from "../../contact/page";
import { CONTROL_CATEGORIES, TRUST_CONTROLS, controlCounts, controlLibraryCsv, filterControls } from "@/lib/trust/controlLibrary";
import { SUBPROCESSOR_CHANGES, TRUST_DOCUMENTS, documentRequestHref, subprocessorFeed, trustDocument } from "@/lib/trust/documentLibrary";
import { SOC2_SELF_ASSESSMENT } from "@/lib/trust/soc2SelfAssessment";
import { SUBPROCESSORS } from "@/lib/trust/trustCenter";
import { CROSSWALK_FRAMEWORKS, crosswalkCsv, crosswalkRows } from "@/lib/marketing/regulationCrosswalk";
import { REGULATOR_CONTROLS, REGULATOR_FRAMEWORKS } from "@/lib/compliance/regulatorPack";
import { statusBadgeSvg } from "@/lib/status/statusBadge";
import { DPA_ANNEXES, DPA_SECTIONS } from "@/lib/trust/dpaTemplate";

globalThis.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } root = null; rootMargin = ""; thresholds = []; } as unknown as typeof IntersectionObserver;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const CERTIFICATION_CLAIM = /\b(SOC ?2 (Type I{1,2} )?(compliant|certified|report available)|ISO 27001 certified|STAR (certified|certification achieved)|audited by|we are compliant|guaranteed uptime)\b/i;

/** Every page path a control or document points at must exist, and every /trust anchor must be on the page. */
function assertLinkTarget(href: string, trustIds: Set<string>) {
  const [path, hash] = href.split("#");
  if (path === "/trust") { expect(trustIds.has(hash), `missing #${hash} on /trust`).toBe(true); return; }
  if (path === "/status") return;
  if (path === "/trust/dpa" && hash) { expect([...DPA_SECTIONS, ...DPA_ANNEXES].some((x) => x.id === hash), `missing #${hash} in the DPA`).toBe(true); return; }
  const policy = /^\/trust\/policies\/(pol-0[1-7]|all)$/.exec(path);
  if (policy) return;
  const route = ["app", "app/(marketing)"].map((root) => `${root}${path}`).find((dir) => existsSync(`${dir}/page.tsx`) || existsSync(`${dir}/route.ts`));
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
});

describe("status badge", () => {
  it("renders a fixed label per verdict and never echoes other text", () => {
    expect(statusBadgeSvg("operational")).toContain("V19 status: operational");
    expect(statusBadgeSvg("down")).toContain("outage");
    expect(statusBadgeSvg("bogus" as never)).toContain("unknown");
    expect(statusBadgeSvg("degraded")).toMatch(/^<svg [^>]*role="img"/);
  });
});
