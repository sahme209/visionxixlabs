// @vitest-environment jsdom
import { createElement } from "react";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SITE_URL } from "@/lib/seo";
vi.mock("@/lib/marketing/changelogSources.server", () => ({ loadMergedPrItems: async () => [], loadDesktopReleaseItems: async () => [] }));
import ChangelogPage from "../(marketing)/changelog/page";
import { ChangelogView } from "../(marketing)/changelog/ChangelogView";
import sitemap from "../sitemap";
import { CHANGELOG } from "@/lib/marketing/changelog";
afterEach(cleanup);

it("lists every curated entry under its date, newest first, with a guide link", async () => {
  render(await ChangelogPage());
  expect(screen.getByRole("heading", { level: 1, name: "What's new in V19" })).toBeTruthy();
  for (const e of CHANGELOG) expect(screen.getByRole("heading", { level: 2, name: e.title })).toBeTruthy();
  const times = [...document.querySelectorAll("main > ol > li > time")].map((t) => t.getAttribute("dateTime"));
  expect(times).toEqual([...times].sort().reverse());
  expect(screen.getByRole("link", { name: "Atom feed" }).getAttribute("href")).toBe("/changelog/feed.xml");
});

it("adds desktop releases and opted-in PR lines on their own dates", () => {
  render(createElement(ChangelogView, {
    releases: [{ date: "2099-01-02", version: "9.9.9", href: "https://github.com/o/r/releases/tag/desktop-v9.9.9" }],
    prItems: [{ date: "2099-01-02", area: "Desktop", text: "Runs open on click.", pr: 7 }, { date: "2099-01-01", area: null, text: "Clearer refusals.", pr: 6 }],
  }));
  expect(screen.getByRole("heading", { level: 2, name: "V19 desktop 9.9.9" })).toBeTruthy();
  expect(screen.getByText("Runs open on click.")).toBeTruthy();
  expect(screen.getByText("Clearer refusals.")).toBeTruthy();
  const first = document.querySelector("main > ol > li > time")?.getAttribute("dateTime");
  expect(first).toBe("2099-01-02");
});

it("keeps entries dated, linked and specific", () => {
  for (const e of CHANGELOG) {
    expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(e.href.startsWith("/")).toBe(true);
    expect(e.items.length).toBeGreaterThan(0);
    if (e.image) expect(existsSync(join(process.cwd(), "public", e.image)), e.image).toBe(true);
  }
});

it("indexes the changelog, the sandbox and the installer guide", () => {
  const urls = sitemap().map((entry) => entry.url);
  expect(urls).toContain(`${SITE_URL}/changelog`);
  expect(urls).toContain(`${SITE_URL}/demo/sandbox`);
  expect(urls).toContain(`${SITE_URL}/docs/desktop-install`);
});
