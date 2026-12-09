import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RoomToGrowView } from "../RoomToGrow";

const html = (data: Parameters<typeof RoomToGrowView>[0]["data"]) => renderToStaticMarkup(createElement(RoomToGrowView, { data }));

describe("RoomToGrowView", () => {
  it("renders nothing when the list could not be read", () => {
    expect(html(null)).toBe("");
  });
  it("shows both groups with links to the filtered list and each workspace", () => {
    const out = html({
      rising: { workspaces: 1, paid12mCents: 40_000, top: [{ organizationId: "org_rise_big", recent: 60, prior: 20, paid12mCents: 40_000 }] },
      free: { workspaces: 1, top: [{ organizationId: "org_free_busy", recent: 80, prior: 10, paid12mCents: 0 }] },
      headline: "Two things.",
    });
    expect(out).toContain("Room to grow");
    expect(out).toContain("Two things.");
    expect(out).toContain('href="/founder/workspaces?filter=usage_rising&amp;sort=paid"');
    expect(out).toContain('href="/founder/workspaces?filter=free_active&amp;sort=active"');
    expect(out).toContain('href="/founder/workspaces/org_rise_big"');
    expect(out).toContain("$400");
    expect(out).toContain("not a promise of more revenue");
  });
  it("is one sentence when there is nothing", () => {
    const out = html({ rising: { workspaces: 0, paid12mCents: 0, top: [] }, free: { workspaces: 0, top: [] }, headline: "Nothing right now." });
    expect(out).toContain("Nothing right now.");
    expect(out).not.toContain("See all");
  });
});
