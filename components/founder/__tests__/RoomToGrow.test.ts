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
  it("tags a workspace with the feature it used most, and only then", () => {
    const out = html({
      rising: { workspaces: 0, paid12mCents: 0, top: [] },
      free: { workspaces: 2, top: [
        { organizationId: "org_free_flags", recent: 40, prior: 0, paid12mCents: 0, topFeature: { label: "V19 Flags", last30: 12 } },
        { organizationId: "org_free_plain", recent: 30, prior: 0, paid12mCents: 0 },
      ] },
      headline: "Two free.",
    });
    expect(out).toContain("uses V19 Flags");
    expect(out).toContain("12 uses in the last 30 days");
    expect(out.match(/>uses /g)).toHaveLength(1);
    expect(out).not.toContain("Most of them lean on");
  });
  it("says which feature most of them lean on", () => {
    const out = html({
      rising: { workspaces: 0, paid12mCents: 0, top: [] },
      free: { workspaces: 3, top: [{ organizationId: "org_a", recent: 40, prior: 0, paid12mCents: 0, topFeature: { label: "V19 Flags", last30: 9 } }] },
      headline: "Three free.", leadingFeature: { label: "V19 Flags", workspaces: 2, of: 3 },
    });
    expect(out).toContain("Most of them lean on");
    expect(out).toContain("for 2 of the 3 workspaces here with feature use recorded");
  });
  it("is one sentence when there is nothing", () => {
    const out = html({ rising: { workspaces: 0, paid12mCents: 0, top: [] }, free: { workspaces: 0, top: [] }, headline: "Nothing right now." });
    expect(out).toContain("Nothing right now.");
    expect(out).not.toContain("See all");
  });
});
