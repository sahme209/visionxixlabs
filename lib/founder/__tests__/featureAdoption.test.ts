import { describe, expect, it } from "vitest";
import { FEATURES, featureAdoption, workspaceFeatures, type FeatureId, type FeatureUse } from "../featureAdoption";

const now = new Date("2026-12-09T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const empty = (): Record<FeatureId, FeatureUse[] | null> => Object.fromEntries(FEATURES.map((f) => [f.id, []])) as unknown as Record<FeatureId, FeatureUse[] | null>;

describe("featureAdoption", () => {
  it("covers V19 Hosting releases and V19 Batch runs as their own features", () => {
    const ids = FEATURES.map((f) => f.id);
    expect(ids).toContain("hosting_releases");
    expect(ids).toContain("batch_runs");
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("counts distinct workspaces per window and the share of active workspaces", () => {
    const uses = empty();
    uses.secrets = [
      { org: "org_a", at: daysAgo(2) }, { org: "org_a", at: daysAgo(3) },
      { org: "org_b", at: daysAgo(10) },
      { org: "org_c", at: daysAgo(40) },
    ];
    const a = featureAdoption({ uses, deployingOrgs: ["org_a", "org_d", "org_d"] }, now);
    const s = a.features.find((f) => f.id === "secrets")!;
    expect(a.activeWorkspaces).toBe(3); // a, b, d
    expect(s.last30).toBe(2);
    expect(s.prev30).toBe(1);
    expect(s.share).toBe(0.667);
    expect(s.started).toEqual(["org_a", "org_b"]);
    expect(s.stopped).toEqual(["org_c"]);
    expect(s.users).toEqual([{ org: "org_a", uses: 2, paying: null }, { org: "org_b", uses: 1, paying: null }]);
    expect(s.paying).toBeNull();
    expect(a.payingWorkspaces).toBeNull();
    expect(a.payingLine).toBeNull();
  });

  it("splits each feature's users into paying and free when paying customers are known", () => {
    const uses = empty();
    uses.secrets = [{ org: "org_a", at: daysAgo(1) }, { org: "org_b", at: daysAgo(2) }, { org: "org_c", at: daysAgo(3) }];
    uses.flags = [{ org: "org_c", at: daysAgo(1) }];
    uses.preview = [{ org: "org_a", at: daysAgo(40) }];
    uses.merge_queue = null;
    const a = featureAdoption({ uses, deployingOrgs: [], payingOrgs: ["org_a", "org_b", "org_z", "ws_sandbox_x"] }, now);
    const s = a.features.find((f) => f.id === "secrets")!;
    expect(s.paying).toBe(2);
    expect(s.users.map((u) => u.paying)).toEqual([true, true, false]);
    expect(a.features.find((f) => f.id === "flags")!.paying).toBe(0);
    expect(a.features.find((f) => f.id === "merge_queue")!.paying).toBeNull();
    expect(a.payingWorkspaces).toBe(3);
    expect(a.payingLine).toBe("2 of 3 paying workspaces used at least one of these features in the last 30 days. Most used by paying customers: V19 Secrets (2 of 3). Used only by free workspaces: V19 Flags.");
  });

  it("says plainly when nobody is paying yet", () => {
    const uses = empty();
    uses.secrets = [{ org: "org_a", at: daysAgo(1) }];
    const a = featureAdoption({ uses, deployingOrgs: [], payingOrgs: [] }, now);
    expect(a.payingLine).toBe("No customer workspace is on a paid plan yet, so there is no paying split.");
    expect(a.features.find((f) => f.id === "secrets")!.paying).toBe(0);
  });

  it("counts distinct workspaces per week over the last 8 weeks, oldest first", () => {
    const uses = empty();
    uses.flags = [
      { org: "org_a", at: daysAgo(1) }, { org: "org_a", at: daysAgo(2) }, { org: "org_b", at: daysAgo(6) },
      { org: "org_a", at: daysAgo(8) },
      { org: "org_c", at: daysAgo(55) },
      { org: "org_d", at: daysAgo(58) },
      { org: "ws_sandbox_x", at: daysAgo(1) },
    ];
    const a = featureAdoption({ uses, deployingOrgs: [] }, now);
    expect(a.features.find((f) => f.id === "flags")!.weekly).toEqual([1, 0, 0, 0, 0, 0, 1, 2]);
    uses.flags = null;
    expect(featureAdoption({ uses, deployingOrgs: [] }, now).features.find((f) => f.id === "flags")!.weekly).toEqual([]);
  });
  it("leaves out sandbox and internal workspaces, future and older-than-60-day rows", () => {
    const uses = empty();
    uses.flags = [
      { org: "ws_sandbox_public_demo", at: daysAgo(1) },
      { org: "ws_internal_eval", at: daysAgo(1) },
      { org: "org_a", at: daysAgo(-1) },
      { org: "org_a", at: daysAgo(70) },
      { org: "org_a", at: "not a date" },
    ];
    const a = featureAdoption({ uses, deployingOrgs: ["ws_sandbox_public_demo"] }, now);
    const f = a.features.find((x) => x.id === "flags")!;
    expect(f.last30).toBe(0);
    expect(f.prev30).toBe(0);
    expect(a.activeWorkspaces).toBe(0);
  });

  it("marks unreadable features as not read, never zero, and lists them last", () => {
    const uses = empty();
    uses.merge_queue = null;
    uses.runner_tests = [{ org: "org_a", at: daysAgo(1) }];
    const a = featureAdoption({ uses, deployingOrgs: [] }, now);
    const mq = a.features.find((f) => f.id === "merge_queue")!;
    expect(mq.read).toBe(false);
    expect(mq.share).toBeNull();
    expect(a.features[0].id).toBe("runner_tests");
    expect(a.features[a.features.length - 1].id).toBe("merge_queue");
    expect(a.unused).not.toContain("Merge queue");
    expect(a.unused).toContain("V19 Secrets");
  });

  it("sorts by reach and writes a headline naming top, growing and falling features", () => {
    const uses = empty();
    uses.secrets = ["a", "b", "c"].map((o) => ({ org: `org_${o}`, at: daysAgo(1) }));
    uses.flags = [{ org: "org_a", at: daysAgo(1) }, { org: "org_b", at: daysAgo(1) }];
    uses.deploy_calendar = [{ org: "org_a", at: daysAgo(35) }, { org: "org_b", at: daysAgo(35) }];
    const a = featureAdoption({ uses, deployingOrgs: [] }, now);
    expect(a.features.slice(0, 3).map((f) => f.id)).toEqual(["secrets", "flags", "deploy_calendar"]);
    expect(a.headline).toContain("V19 Secrets reaches the most workspaces: 3 of 3 active.");
    expect(a.headline).toContain("V19 Flags grew the most, from 0 to 2.");
    expect(a.headline).toContain("Deploy calendar fell from 2 to 0.");
    expect(a.headline).toContain("not used by anyone in 60 days.");
  });

  it("says plainly when nothing is active or nothing could be read", () => {
    expect(featureAdoption({ uses: empty(), deployingOrgs: [] }, now).headline).toContain("No customer workspace");
    const none = Object.fromEntries(FEATURES.map((f) => [f.id, null])) as unknown as Record<FeatureId, FeatureUse[] | null>;
    expect(featureAdoption({ uses: none, deployingOrgs: ["org_a"] }, now).headline).toBe("No feature records could be read.");
    expect(featureAdoption({ uses: empty(), deployingOrgs: ["org_a"] }, now).headline).toContain("none used any of these features");
  });
});

describe("workspaceFeatures", () => {
  it("counts this workspace's records per window, most used first, and keeps unused apart from unread", () => {
    const uses = empty();
    uses.flags = [{ org: "o", at: daysAgo(3) }];
    uses.secrets = [{ org: "o", at: daysAgo(1) }, { org: "o", at: daysAgo(5) }, { org: "o", at: daysAgo(31) }, { org: "o", at: daysAgo(61) }, { org: "o", at: "2027-01-01T00:00:00Z" }];
    uses.preview = null;
    const w = workspaceFeatures(uses, now);
    expect(w.used.map((u) => [u.id, u.last30, u.prev30])).toEqual([["secrets", 2, 1], ["flags", 1, 0]]);
    expect(w.used[0].lastAt).toBe(daysAgo(1));
    expect(w.used[0].weekly).toEqual([0, 0, 0, 1, 0, 0, 0, 2]);
    expect(w.notRead).toEqual(["Preview window"]);
    expect(w.unused).not.toContain("Preview window");
    expect(w.unused).toHaveLength(FEATURES.length - 3);
  });
});

