import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const page = readFileSync("app/status/page.tsx", "utf8");

describe("/status header", () => {
  it("shows the last check in UTC, never the server's local time without a zone", () => {
    expect(page).not.toMatch(/toLocaleString\(\)/);
    expect(page).toMatch(/<StatusLiveRefresh generatedAt=\{report\.generatedAt\} label=\{utc\(new Date\(report\.generatedAt\)\)\} \/>/);
    const live = readFileSync("components/status/StatusLiveRefresh.tsx", "utf8");
    expect(live).toContain("Last checked <time dateTime={generatedAt}>{label}</time>");
  });

  it("keeps an open tab current instead of only claiming it refreshes", () => {
    const live = readFileSync("components/status/StatusLiveRefresh.tsx", "utf8");
    expect(live).toContain("routerRef.current.refresh()");
    expect(live).toContain('document.visibilityState === "visible"');
  });

  it("offers incident updates as the main action and the anchor it points to exists", () => {
    expect(page).toContain('href="#status-subscribe" className="public-feature-action');
    expect(page).toContain('id="status-subscribe"');
  });

  it("advertises the incident feed, Statuspage summary and maintenance calendar to readers and aggregators", () => {
    expect(page).toMatch(/alternates: \{ types: \{ "application\/atom\+xml": "\/status\/feed\.xml", "application\/json": STATUSPAGE_SUMMARY_PATH, "text\/calendar": MAINTENANCE_CALENDAR_PATH \} \}/);
  });
});

describe("/status puts urgent things first", () => {
  it("shows open incidents and scheduled maintenance above the component list", () => {
    const open = page.indexOf('id="status-open"');
    const maintenance = page.indexOf('id="status-maintenance"');
    const components = page.indexOf('id="status-components"');
    expect(open).toBeGreaterThan(0);
    expect(open).toBeLessThan(components);
    expect(maintenance).toBeLessThan(components);
    expect(page).toContain("componentsByUrgency(report.components).map(");
  });
});
