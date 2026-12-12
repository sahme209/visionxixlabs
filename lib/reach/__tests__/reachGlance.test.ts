import { describe, expect, it } from "vitest";
import { reachChanges, reachGlance, reachRecordSentence, type ReachData } from "../reach";
import { reachFixture } from "./reachFixtures";

const clean = (h: ReachData["history"][number]) => ({ ...h, outcome: "clean" as const, incidents: [], rolledBackAt: null });

describe("Reach glance: the approval row's one line", () => {
  it("says where it lands and why it needs a look when a clean rollback may not be possible", () => {
    const g = reachGlance(reachFixture());
    expect(g.headline).toBe("Reaches 1 app, 1 customer, 2 secrets and 1 live flag in Production");
    expect(g.tone).toBe("wait");
    expect(g.why).toBe("A clean rollback may not be possible.");
  });

  it("turns red when the last release here went wrong, and says so", () => {
    const base = reachFixture();
    const g = reachGlance({ ...base, history: [{ ...base.history[0]!, outcome: "rolled_back" }, ...base.history.slice(1)] });
    expect(g.tone).toBe("bad");
    expect(g.why).toBe("The last release here was rolled back.");
  });

  it("turns red for an incident from an earlier release that is still open", () => {
    const base = reachFixture();
    const open = { ...base.history[1]!, incidents: [{ ...base.history[1]!.incidents[0]!, resolvedAt: null, status: "open" }] };
    const g = reachGlance({ ...base, history: [base.history[0]!, open, base.history[2]!] });
    expect(g.tone).toBe("bad");
    expect(g.why).toContain("Checkout 500s");
  });

  it("stays amber when only earlier releases went wrong, green when none did, grey with no record", () => {
    const base = reachFixture({ code: { state: "not_applicable", base: null, files: 0, areas: [], rollback: null, note: null } });
    expect(reachGlance(base).tone).toBe("wait");
    expect(reachGlance({ ...base, history: base.history.map(clean) }).tone).toBe("ok");
    const none = reachGlance({ ...base, history: [] });
    expect(none.tone).toBe("none");
    expect(none.history).toBe("First time on record here.");
  });
});

describe("Reach changes: what changed since someone looked", () => {
  it("says nothing when the digest is the same", () => {
    const a = reachFixture();
    expect(reachChanges(a, { ...a })).toEqual([]);
  });

  it("names a new release, a new live commit, a secret version and a flag change in plain words", () => {
    const before = reachFixture();
    const after = reachFixture({
      digest: "0".repeat(64),
      history: [{ id: "r4", commit: "e".repeat(40), at: "2026-12-06T10:30:00.000Z", by: "Lee", outcome: "rolled_back", incidents: [], rolledBackAt: "2026-12-06T10:40:00.000Z", healthFailure: null, note: null }, ...before.history],
      apps: [{ ...before.apps[0]!, liveCommit: "e".repeat(40) }],
      secrets: [{ ...before.secrets[0]!, version: 5 }, before.secrets[1]!],
      flags: [{ ...before.flags[0]!, rolloutPercent: 100 }],
    });
    expect(reachChanges(before, after, 10)).toEqual([
      "A release went out here since you looked, and the newest was rolled back.",
      "Web is now running eeeeeee instead of aaaaaaa.",
      "Secret DATABASE_URL moved from v4 to v5.",
      "Flag New checkout now reaches 100%.",
    ]);
  });

  it("says when the commit under review moved and when a change review now says something else", () => {
    const before = reachFixture();
    const review = (verdict: "look" | "stop") => ({ verdict, files: [], findings: [], blocks: { added: 0, changed: 0, removed: 0 }, counts: { block: 0, warn: 0 }, policy: { off: [], changed: [] }, sentence: "" });
    const withTf = reachFixture({ code: { ...before.code, terraform: review("look") } });
    const after = reachFixture({ digest: "2".repeat(64), subject: { ...before.subject, commit: "f".repeat(40) }, code: { ...before.code, terraform: review("stop") } });
    expect(reachChanges(withTf, after, 10)).toEqual([
      "The commit under review is now fffffff, not " + before.subject.commit!.slice(0, 7) + ".",
      "The Terraform review now says: policy says stop.",
    ]);
    expect(reachChanges(withTf, reachFixture({ digest: "3".repeat(64) }), 10)).toEqual(["The change no longer touches what the Terraform review reads."]);
  });

  it("names a new incident, a flag turned off and changed labels, and caps the list", () => {
    const before = reachFixture();
    const after = reachFixture({
      digest: "1".repeat(64), flags: [], customers: [{ key: "tenant", value: "acme-bank" }],
      history: [{ ...before.history[0]!, incidents: [{ title: "Login errors", severity: "high", reportedAt: "2026-12-06T10:20:00.000Z", resolvedAt: null, status: "open" }] }, ...before.history.slice(1)],
    });
    expect(reachChanges(before, after, 10)).toEqual([
      "A new incident on aaaaaaa: Login errors.",
      "Flag New checkout turned off here.",
      "The environment's customer labels changed.",
    ]);
    expect(reachChanges(before, after, 2)).toHaveLength(2);
  });

  it("never claims nothing changed when the digest differs", () => {
    const before = reachFixture();
    expect(reachChanges(before, { ...before, digest: "2".repeat(64) })).toEqual(["Some details changed since you looked."]);
  });
});

describe("Reach record sentence", () => {
  it("says who decided, whether they looked and what it reached then", () => {
    expect(reachRecordSentence({ decision: "approve", seen: "same", by: "Dana Park", reached: "Reaches 2 apps and 3 secrets in Production" }))
      .toBe("Dana Park approved after looking at what it touched. At the time it reached 2 apps and 3 secrets in Production.");
    expect(reachRecordSentence({ decision: "reject", seen: "not_opened", by: null, reached: null }))
      .toBe("An approver rejected without opening what it touched.");
    expect(reachRecordSentence({ decision: "approve", seen: "changed", by: "Lee", reached: "Nothing on record in Staging is tied to this yet" }))
      .toBe("Lee approved after looking, though what it touched changed before they decided. At the time nothing on record in Staging was tied to it.");
  });
});
