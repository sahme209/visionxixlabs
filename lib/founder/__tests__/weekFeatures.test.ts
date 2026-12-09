import { describe, expect, it } from "vitest";
import { FEATURES, weekFeatures, type FeatureId, type FeatureUse } from "../featureAdoption";

const now = new Date("2026-12-09T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const empty = () => Object.fromEntries(FEATURES.map((f) => [f.id, [] as FeatureUse[]])) as Record<FeatureId, FeatureUse[] | null>;
const use = (org: string, d: number): FeatureUse => ({ org, at: daysAgo(d) });

describe("weekFeatures", () => {
  it("counts distinct customer workspaces per week and sorts the most used first", () => {
    const uses = empty();
    uses.secrets = [use("a", 1), use("a", 2), use("b", 3), use("c", 6), use("d", 9), use("ws_sandbox_x", 1)];
    uses.flags = [use("a", 1)];
    uses.preview = [use("a", 8), use("b", 10), use("c", 13)];
    const w = weekFeatures(uses, now);
    expect(w.rows.slice(0, 3).map((r) => [r.id, r.thisWeek, r.lastWeek])).toEqual([["secrets", 3, 1], ["flags", 1, 0], ["preview", 0, 3]]);
    expect(w.quiet).toContain("Merge queue");
    expect(w.quiet).not.toContain("V19 Secrets");
  });

  it("only calls out a clear rise or fall", () => {
    const uses = empty();
    uses.secrets = [use("a", 1), use("b", 1), use("c", 1), use("a", 9)];
    uses.preview = [use("a", 8), use("b", 10), use("c", 13), use("a", 1)];
    uses.flags = [use("a", 1), use("b", 1), use("a", 8)];
    expect(weekFeatures(uses, now).highlights).toEqual([
      "V19 Secrets was used by 3 workspaces, up from 1.",
      "Preview window was used by 1 workspace, down from 3.",
    ]);
  });

  it("never counts an unread feature as zero and ignores records older than two weeks", () => {
    const uses = empty();
    uses.flags = null;
    uses.secrets = [use("a", 20)];
    const w = weekFeatures(uses, now);
    expect(w.rows).toEqual([{ id: "flags", label: "V19 Flags", read: false, thisWeek: 0, lastWeek: 0 }]);
    expect(w.quiet).toContain("V19 Secrets");
    expect(w.quiet).not.toContain("V19 Flags");
    expect(w.highlights).toEqual([]);
  });
});
