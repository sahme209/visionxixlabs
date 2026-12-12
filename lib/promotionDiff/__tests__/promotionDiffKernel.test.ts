import { describe, expect, it } from "vitest";
import { buildPromotionDiff, type PromotionDiffInput } from "../promotionDiffKernel";

const A = "a".repeat(40); const B = "b".repeat(40);
const open = { open: true as const, reason: "no_rule" as const, closesAt: null };
const base = (over: Partial<PromotionDiffInput> = {}): PromotionDiffInput => ({
  repository: "acme/web",
  from: { id: "stg", name: "Staging", commit: A, deployedAt: "2026-12-07T10:00:00Z", window: open },
  to: { id: "prd", name: "Production", commit: B, deployedAt: "2026-12-06T10:00:00Z", window: open },
  compare: { ok: true, aheadBy: 2, behindBy: 0, commits: [{ sha: A, message: "Add booking export\n\nbody", author: "dana" }, { sha: "c".repeat(40), message: "Fix", author: null }], files: [], truncated: false },
  flags: [], secrets: { from: [], to: [] }, ...over,
});

describe("buildPromotionDiff", () => {
  it("says same when commit, flags and secrets match", () => {
    const d = buildPromotionDiff(base({ to: { ...base().to, commit: A }, compare: null }));
    expect(d.verdict).toBe("same");
    expect(d.sentence).toContain("same commit");
  });

  it("lists commits to promote and stays honest when nothing stands out", () => {
    const d = buildPromotionDiff(base());
    expect(d.verdict).toBe("ready");
    expect(d.code.state).toBe("ahead");
    expect(d.code.commits[0].message).toBe("Add booking export");
    expect(d.sentence).toContain("not a promise");
    expect(d.sentence.toLowerCase()).not.toContain("safe");
  });

  it("warns when the target has commits the source lacks", () => {
    const c = { ...base().compare!, behindBy: 1 } as PromotionDiffInput["compare"];
    const d = buildPromotionDiff(base({ compare: c }));
    expect(d.code.state).toBe("diverged");
    expect(d.verdict).toBe("check_first");
    expect(d.items.some((i) => i.text.includes("would take them out"))).toBe(true);
  });

  it("reads migrations not yet run in the target with the Undo check", () => {
    const files = [{ path: "prisma/migrations/2026_x/migration.sql", status: "added", patch: "+ALTER TABLE \"Booking\" DROP COLUMN \"ref\";" }];
    const d = buildPromotionDiff(base({ compare: { ...(base().compare as { ok: true } & Record<string, unknown>), files } as PromotionDiffInput["compare"] }));
    expect(d.database.state).toBe("found");
    expect(d.database.undo?.verdict).toBe("old_code_breaks");
    expect(d.verdict).toBe("check_first");
  });

  it("is blocked when the target is frozen", () => {
    const d = buildPromotionDiff(base({ to: { ...base().to, window: { open: false, reason: "freeze", freezeReason: "Year end", freezeEndsAt: "2027-01-02T00:00:00Z", nextOpen: null } } }));
    expect(d.verdict).toBe("blocked");
    expect(d.sentence).toContain("Year end");
  });

  it("treats an unreadable window rule as blocked", () => {
    expect(buildPromotionDiff(base({ to: { ...base().to, window: "unreadable" } })).verdict).toBe("blocked");
  });

  it("is not known when the compare could not be read", () => {
    const d = buildPromotionDiff(base({ compare: { ok: false, note: "GitHub did not answer in time." } }));
    expect(d.verdict).toBe("not_known");
    expect(d.database.state).toBe("not_known");
  });

  it("flags differences and flags missing in the target", () => {
    const on = { enabled: true, rolloutPercent: 100, onVariant: "on", offVariant: "off" };
    const d = buildPromotionDiff(base({ flags: [
      { key: "new-checkout", name: "New checkout", from: on, to: null },
      { key: "dark", name: "Dark", from: on, to: { ...on, rolloutPercent: 25 } },
      { key: "same", name: "Same", from: on, to: on },
    ] }));
    expect(d.flags.map((f) => [f.key, f.kind])).toEqual([["dark", "differs"], ["new-checkout", "only_from"]]);
    expect(d.flags[0].to).toBe("on for 25% (on)");
    expect(d.verdict).toBe("check_first");
  });

  it("lists secrets missing in the target by name only, ignoring shared ones", () => {
    const d = buildPromotionDiff(base({ secrets: {
      from: [{ name: "STRIPE_KEY", version: 3, shared: false }, { name: "SENTRY_DSN", version: 1, shared: true }, { name: "DB_URL", version: 2, shared: false }],
      to: [{ name: "SENTRY_DSN", version: 1, shared: true }, { name: "DB_URL", version: 1, shared: false }, { name: "OLD", version: 1, shared: false }],
    } }));
    expect(d.secrets.missingInTarget).toEqual(["STRIPE_KEY"]);
    expect(d.secrets.olderInTarget).toEqual([{ name: "DB_URL", from: 2, to: 1 }]);
    expect(d.secrets.onlyInTarget).toEqual(["OLD"]);
    expect(JSON.stringify(d)).not.toContain("ciphertext");
  });

  it("refuses to promote from an environment that was never deployed", () => {
    const d = buildPromotionDiff(base({ from: { ...base().from, commit: null }, compare: null }));
    expect(d.verdict).toBe("blocked");
  });
});

describe("buildPromotionDiff: what the services say they serve", () => {
  const other = { service: "api", verdict: "serving_other" as const, sentence: "V19 deployed bbbbbbb, but the service answers ccccccc, a commit V19 did not deploy last (checked 2 minutes ago)." };
  const matches = { service: "api", verdict: "matches" as const, sentence: "Serving bbbbbbb, the commit V19 deployed (checked 2 minutes ago)." };

  it("asks to check first when the target answers another commit than V19 deployed", () => {
    const d = buildPromotionDiff(base({ serving: { from: null, to: other } }));
    expect(d.verdict).toBe("check_first");
    const item = d.items.find((i) => i.part === "serving")!;
    expect(item.tone).toBe("warn");
    expect(item.text).toContain("Production (api)");
    expect(item.text).toContain("may not match what is really running there");
  });

  it("is never 'same' while a service answers something else", () => {
    const d = buildPromotionDiff(base({ to: { ...base().to, commit: A }, compare: null, serving: { from: other, to: null } }));
    expect(d.verdict).toBe("check_first");
    expect(d.items[0].text).toContain("may not be the commit this would promote");
  });

  it("notes a match without changing the verdict, and says nothing without a version address or a reading", () => {
    const d = buildPromotionDiff(base({ serving: { from: null, to: matches } }));
    expect(d.verdict).toBe("ready");
    expect(d.items.find((i) => i.part === "serving")?.tone).toBe("info");
    const unknown = buildPromotionDiff(base({ serving: { from: { service: "api", verdict: "not_known", sentence: "x" }, to: null } }));
    expect(unknown.items.some((i) => i.part === "serving")).toBe(false);
  });
});
