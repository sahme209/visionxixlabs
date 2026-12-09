// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FeatureAdoptionView } from "../FeatureAdoption";
import { FEATURES, featureAdoption, type FeatureId, type FeatureUse } from "@/lib/founder/featureAdoption";

afterEach(cleanup);
const now = new Date("2026-12-09T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

describe("FeatureAdoptionView", () => {
  it("says so when records could not be read", () => {
    render(createElement(FeatureAdoptionView, { data: null }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
  });

  it("shows reach, change, who uses it and not-read features", () => {
    const uses = Object.fromEntries(FEATURES.map((f) => [f.id, []])) as unknown as Record<FeatureId, FeatureUse[] | null>;
    uses.secrets = [{ org: "org_abcdef123456", at: daysAgo(1) }];
    uses.flags = [{ org: "org_zzzzzz999999", at: daysAgo(40) }];
    uses.runner_tests = null;
    const adoption = featureAdoption({ uses, deployingOrgs: ["org_abcdef123456", "org_other0000001"] }, now);
    render(createElement(FeatureAdoptionView, { data: { adoption, capped: false } }));
    const region = screen.getByRole("region", { name: "Feature adoption" });
    expect(region.textContent).toContain("1 of 2 (50%)");
    expect(region.textContent).toContain("New: 1 started");
    expect(region.textContent).toContain("Down from 1");
    expect(region.textContent).toContain("V19 Runner tests");
    expect(region.textContent).toContain("Not read. These records could not be read, so nothing here means zero.");
    expect(region.querySelector('a[href="/founder/workspaces/org_abcdef123456"]')).not.toBeNull();
    expect(region.textContent).toContain("stopped: used it in the 30 days before, not since");
    expect(screen.getByRole("img", { name: "Workspaces per week, last 8 weeks, oldest first: 0, 0, 0, 0, 0, 0, 0, 1" })).toBeTruthy();
    expect(screen.getAllByRole("img").length).toBe(FEATURES.length - 1);
  });

  it("shows the paying split, and says so when paying customers could not be read", () => {
    const uses = Object.fromEntries(FEATURES.map((f) => [f.id, []])) as unknown as Record<FeatureId, FeatureUse[] | null>;
    uses.secrets = [{ org: "org_abcdef123456", at: daysAgo(1) }];
    uses.flags = [{ org: "org_free00000001", at: daysAgo(1) }];
    const known = featureAdoption({ uses, deployingOrgs: [], payingOrgs: ["org_abcdef123456"] }, now);
    render(createElement(FeatureAdoptionView, { data: { adoption: known, capped: false } }));
    const region = screen.getByRole("region", { name: "Feature adoption" });
    expect(region.textContent).toContain("1 of 1 paying workspace used at least one of these features in the last 30 days.");
    expect(region.textContent).toContain("Used only by free workspaces: V19 Flags.");
    expect(region.textContent).toContain("1 paying");
    expect(region.textContent).toContain("No paying users");
    expect(region.textContent).toContain("1 use, paying");
    cleanup();
    const unknown = featureAdoption({ uses, deployingOrgs: [], payingOrgs: null }, now);
    render(createElement(FeatureAdoptionView, { data: { adoption: unknown, capped: false } }));
    expect(screen.getByRole("status").textContent).toContain("Which of these workspaces pay could not be read");
    expect(screen.getByRole("region", { name: "Feature adoption" }).textContent).not.toContain("No paying users");
  });
});
