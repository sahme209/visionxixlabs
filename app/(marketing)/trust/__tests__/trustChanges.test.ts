// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { SUBPROCESSOR_CHANGES, TRUST_DOCUMENTS } from "@/lib/trust/documentLibrary";
import { SECURITY_UPDATES } from "@/lib/trust/securityUpdates";
import { REVIEW_PERIODS, isReviewDate, isTrustChangeSource, reviewDateDaysAgo, trustChangeCounts, trustChanges, trustChangesCsv, trustChangesFeed, trustChangesOfType, trustChangesSince } from "@/lib/trust/trustChanges";
import { GET as getChangesFeed } from "../changes.xml/route";
import { TrustChangesBrowser } from "../changes/TrustChangesBrowser";

const CERTIFICATION_CLAIM = /\b(SOC 2 (Type I{1,2} )?(certified|compliant|attested)|ISO(\/IEC)? 27001 certified|we are certified|audited by)\b/i;

function pageExists(href: string): boolean {
  const seg = href.split(/[?#]/)[0].replace(/^\//, "").split("/");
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

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("trust changes", () => {
  it("filters by one type of change and ignores an unknown type", () => {
    const all = trustChanges();
    expect(trustChangesOfType("subprocessor", all).every((c) => c.source === "subprocessor")).toBe(true);
    expect(trustChangesOfType("subprocessor", all)).toHaveLength(SUBPROCESSOR_CHANGES.length);
    expect(trustChangesOfType("nonsense", all)).toHaveLength(all.length);
    expect(isTrustChangeSource("document")).toBe(true);
    expect(isTrustChangeSource("documents")).toBe(false);
  });

  it("offers one-tap review periods that set the date and the shareable link", () => {
    window.history.replaceState(null, "", "/trust/changes");
    render(createElement(TrustChangesBrowser, { today: "2026-12-07" }));
    const group = screen.getByRole("group", { name: "Review period" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(REVIEW_PERIODS.map((p) => p.label));
    fireEvent.click(within(group).getByRole("button", { name: "Last 30 days" }));
    expect(window.location.search).toContain("since=2026-11-07");
    expect((screen.getByLabelText("Date of your last review") as HTMLInputElement).value).toBe("2026-11-07");
    expect(within(group).getByRole("button", { name: "Last 30 days" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("status").textContent).toMatch(/since 2026-11-07|Nothing has changed since 2026-11-07/);
  });

  it("counts review periods back in UTC across month and year boundaries", () => {
    expect(reviewDateDaysAgo("2026-12-07", 7)).toBe("2026-11-30");
    expect(reviewDateDaysAgo("2026-03-01", 1)).toBe("2026-02-28");
    expect(reviewDateDaysAgo("2026-12-07", 365)).toBe("2025-12-07");
  });

  it("opens a shared link on one type and switches back to all", () => {
    window.history.replaceState(null, "", "/trust/changes?type=update");
    render(createElement(TrustChangesBrowser));
    const list = screen.getByRole("list", { name: "Published changes" });
    expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /^Security updates/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("status").textContent).toContain("Showing security updates only.");
    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    expect(window.location.search).not.toContain("type=");
    expect(screen.getByRole("button", { name: /^All/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /^Subprocessor changes/ }));
    expect(window.location.search).toContain("type=subprocessor");
  });

  const all = trustChanges();

  it("includes every published update, subprocessor change and document, newest first", () => {
    expect(all).toHaveLength(SECURITY_UPDATES.length + SUBPROCESSOR_CHANGES.length + TRUST_DOCUMENTS.length);
    expect(trustChangeCounts(all)).toEqual({ update: SECURITY_UPDATES.length, subprocessor: SUBPROCESSOR_CHANGES.length, document: TRUST_DOCUMENTS.length });
    expect(all.every((c, i, a) => i === 0 || a[i - 1].date >= c.date)).toBe(true);
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
    expect(all.every((c) => isReviewDate(c.date))).toBe(true);
  });

  it("links only to pages that exist and claims no certification", () => {
    for (const c of all) expect(pageExists(c.href), c.href).toBe(true);
    expect(trustChangesCsv(all)).not.toMatch(CERTIFICATION_CLAIM);
  });

  it("filters from the review day itself and ignores an invalid date", () => {
    const since = "2026-12-03";
    const filtered = trustChangesSince(since, all);
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.every((c) => c.date >= since)).toBe(true);
    expect(filtered.some((c) => c.date === since)).toBe(true);
    expect(trustChangesSince("2026-02-30", all)).toHaveLength(all.length);
    expect(trustChangesSince("not a date", all)).toHaveLength(all.length);
    expect(trustChangesSince("2999-01-01", all)).toHaveLength(0);
  });

  it("writes a formula-safe CSV with absolute links", () => {
    const csv = trustChangesCsv([{ id: "x", date: "2026-12-05", source: "update", label: "Policy", title: "=HYPERLINK(1)", detail: "ok", href: "/trust" }], "https://example.test");
    expect(csv).toContain(`"'=HYPERLINK(1)"`);
    expect(csv).toContain(`"https://example.test/trust"`);
    expect(csv.split("\n")[0]).toBe(`"Date","Type","Kind","Title","Detail","Link"`);
  });

  it("filters the page by the date in a shared link and says when no subprocessor changed", () => {
    window.history.replaceState(null, "", "/trust/changes?since=2026-12-04");
    render(createElement(TrustChangesBrowser));
    expect((screen.getByLabelText("Date of your last review") as HTMLInputElement).value).toBe("2026-12-04");
    const expected = trustChangesSince("2026-12-04", all);
    expect(within(screen.getByRole("list", { name: "Published changes" })).getAllByRole("listitem")).toHaveLength(expected.length);
    expect(screen.getByRole("status").textContent).toContain(`${expected.length} changes since 2026-12-04`);
    // The "no subprocessor" line shows only when the period really has no subprocessor change.
    const subprocessorChanged = expected.some((c) => c.source === "subprocessor");
    expect(subprocessorChanged).toBe(true); // AWS was added on 2026-12-07
    expect(screen.queryByText("No subprocessor was added, removed or changed in this period.")).toBeNull();
    expect(screen.getByRole("link", { name: "Download the incidents that started since 2026-12-04 (CSV)" }).getAttribute("href")).toBe("/status/incidents.csv?since=2026-12-04");

    fireEvent.change(screen.getByLabelText("Date of your last review"), { target: { value: "2999-01-01" } });
    expect(screen.getByRole("status").textContent).toBe("Nothing has changed since 2999-01-01.");
    expect(window.location.search).toBe("?since=2999-01-01");

    fireEvent.click(screen.getByRole("button", { name: "Clear date" }));
    expect(within(screen.getByRole("list", { name: "Published changes" })).getAllByRole("listitem")).toHaveLength(all.length);
    expect(window.location.search).toBe("");
  });
});

describe("trust changes feed", () => {
  const origin = "https://visionxixlabs.com";

  it("has one entry per change with a date-stamped id, newest first, escaped", () => {
    const changes = trustChanges();
    const feed = trustChangesFeed(origin);
    const ids = [...feed.matchAll(/<entry>\s*<id>([^<]+)<\/id>/g)].map((m) => m[1]);
    expect(ids).toHaveLength(changes.length);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe(`${origin}/trust/changes#${changes[0].id}-${changes[0].date}`);
    expect(feed).toContain(`<updated>${changes[0].date}T00:00:00Z</updated>`);
    expect(feed).not.toMatch(/<content type="text">[^<]*[<>][^<]*<\/content>/);
    expect(feed).not.toMatch(CERTIFICATION_CLAIM);
    const escaped = trustChangesFeed(origin, [{ id: "x", date: "2026-12-06", source: "update", label: "Product", title: "A & B <c>", detail: "\"q\"", href: "/trust" }]);
    expect(escaped).toContain("A &amp; B &lt;c&gt;");
    expect(escaped).toContain("&quot;q&quot;");
  });

  it("is served as Atom and listed in the document library", async () => {
    const res = getChangesFeed();
    expect(res.headers.get("Content-Type")).toContain("application/atom+xml");
    expect(await res.text()).toBe(trustChangesFeed(origin));
    expect(TRUST_DOCUMENTS.find((d) => d.id === "changes-feed")?.href).toBe("/trust/changes.xml");
  });
});
