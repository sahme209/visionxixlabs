import { productUsage } from "../productUsage";
import { describe, expect, it } from "vitest";
import { adoptionMoves, aiMoves, channelAdvice, dependencyMoves, feedbackMoves, nextMoves, type MovesInput } from "../nextMoves";
import { FEATURES, featureAdoption, type FeatureId, type FeatureUse } from "../featureAdoption";
import { dependencyBoard, type Dependency } from "../dependencies";
import { aiEconomics } from "../aiEconomics";
import { feedbackReview } from "../feedbackReview";
import { channelQuality } from "../channelQuality";
import { funnelReport, workspaceTrends, type WorkspaceFacts } from "../funnelStages";

const NOW = new Date("2026-12-03T12:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const ws = (id: string, o: Partial<WorkspaceFacts> = {}): WorkspaceFacts => ({ organizationId: `org_${id}xxxxxx`, createdAt: ago(10), firstRepoAt: null, firstDeployAt: null, lastActiveAt: null, paying: false, firstPaidAt: null, channel: null, nudges: [], ...o });
const base = (o: Partial<MovesInput> = {}): MovesInput => ({ funnel: null, channels: null, revenue: null, aiMarginPct: null, atRisk: [], topUnanswered: [], negativeByPage: [], openIncidents: 0, trends: null, remindersOn: true, ...o });

describe("nextMoves", () => {
  const facts = [ws("a", { createdAt: ago(5) }), ws("b", { firstRepoAt: ago(6) }), ws("c", { firstRepoAt: ago(9), firstDeployAt: ago(8), lastActiveAt: ago(1) }), ws("d", { firstRepoAt: ago(40), firstDeployAt: ago(39), lastActiveAt: ago(30) })];
  it("puts stalled setups with V19 and the upgrade, quiet and first-customer moves with the founder", () => {
    const m = nextMoves(base({ funnel: funnelReport(facts, NOW), revenue: { last30Cents: 0, previous30Cents: 0, changePct: null, paidWorkspaces: 0 } }));
    expect(m.v19.map((x) => x.id)).toEqual(["activation-reminders"]);
    expect(m.v19[0].title).toBe("Reminding 2 stalled workspaces to finish setup");
    expect(m.you.map((x) => x.id)).toEqual(expect.arrayContaining(["upgrade-prospects", "gone-quiet", "first-customer"]));
    expect(m.you.find((x) => x.id === "upgrade-prospects")?.priority).toBe(1);
    expect(m.you.map((x) => x.priority)).toEqual([...m.you.map((x) => x.priority)].sort());
  });
  it("hands stalled setups to the founder when reminders are off", () => {
    const m = nextMoves(base({ funnel: funnelReport(facts, NOW, { remindersOn: false }), remindersOn: false }));
    expect(m.v19).toEqual([]);
    expect(m.you[0].id).toBe("reminders-off");
  });
  it("splits at-risk accounts between automatic billing notices and personal outreach", () => {
    const m = nextMoves(base({ atRisk: [{ label: "W1", reason: "Payment past due" }, { label: "W2", reason: "Paid plan, no activity in 14 days" }] }));
    expect(m.v19.map((x) => x.id)).toEqual(["billing-notices"]);
    expect(m.you.find((x) => x.id === "idle-paying")?.href).toBe("/founder/outreach");
  });
  it("sends the founder to paying workspaces whose use clearly fell, and stays quiet when none or unread", () => {
    const m = nextMoves(base({ usageFalling: 2 }));
    expect(m.you.find((x) => x.id === "usage-falling")).toMatchObject({ title: "2 paying workspaces using V19 half as much or less", href: "/founder/workspaces?filter=usage_falling&sort=paid", area: "retention" });
    expect(nextMoves(base({ usageFalling: 0 })).you.some((x) => x.id === "usage-falling")).toBe(false);
    expect(nextMoves(base({ usageFalling: null })).you.some((x) => x.id === "usage-falling")).toBe(false);
    expect(nextMoves(base({ usageRising: 1 })).you.find((x) => x.id === "usage-rising")).toMatchObject({ title: "1 paying workspace at least doubled its use", href: "/founder/workspaces?filter=usage_rising&sort=paid", area: "revenue", priority: 3 });
    expect(nextMoves(base({ usageRising: 0 })).you.some((x) => x.id === "usage-rising")).toBe(false);
    const named = nextMoves(base({ usageRising: 3, usageRisingFeature: { label: "V19 Flags", workspaces: 2, of: 3 } })).you.find((x) => x.id === "usage-rising");
    expect(named?.detail).toContain("V19 Flags is the most used feature for 2 of the 3 with feature use recorded, so start the conversation there.");
    for (const f of [null, undefined, { label: "V19 Flags", workspaces: 1, of: 3 }]) expect(nextMoves(base({ usageRising: 3, usageRisingFeature: f })).you.find((x) => x.id === "usage-rising")?.detail).not.toContain("most used feature");
    expect(nextMoves(base({ featureStopped: 2 })).you.find((x) => x.id === "feature-stopped")).toMatchObject({ title: "2 paying workspaces stopped a feature they used regularly", href: "/founder/workspaces?filter=feature_stopped&sort=paid", area: "retention", priority: 3 });
    expect(nextMoves(base({ featureStopped: 1 })).you.find((x) => x.id === "feature-stopped")?.title).toBe("1 paying workspace stopped a feature it used regularly");
    expect(nextMoves(base({ featureStopped: 0 })).you.some((x) => x.id === "feature-stopped")).toBe(false);
    expect(nextMoves(base({ featureStopped: null })).you.some((x) => x.id === "feature-stopped")).toBe(false);
  });
  it("flags falling revenue, AI sold below cost, open incidents, repeated questions, bad pages and slowing sign-ups", () => {
    const old = Array.from({ length: 10 }, (_, i) => ws(`o${i}`, { createdAt: ago(35 + i) }));
    const m = nextMoves(base({
      revenue: { last30Cents: 500, previous30Cents: 1_000, changePct: -50, paidWorkspaces: 1 }, aiMarginPct: -12, openIncidents: 1,
      topUnanswered: [{ topic: "sso", example: "How do I set up SSO?", count: 4 }], negativeByPage: [{ page: "/control/deploy", count: 3 }],
      trends: workspaceTrends(old, NOW),
    }));
    expect(m.you.map((x) => x.id)).toEqual(expect.arrayContaining(["revenue-down", "ai-margin", "answer-gap", "fix-page", "signups-slowing"]));
    expect(m.v19.map((x) => x.id)).toEqual(["incidents"]);
  });
});

describe("channelAdvice", () => {
  const rec = (u: string, channel: "search" | "hacker_news") => ({ userId: u, at: ago(5), channel, landing: "/", campaign: null });
  it("asks for tagged links when no source is recorded", () => {
    expect(channelAdvice(channelQuality([], new Map(), 180))[0].id).toBe("tag-links");
  });
  it("waits for enough sign-ups before comparing channels", () => {
    expect(channelAdvice(channelQuality([rec("u1", "search")], new Map(), 180))[0].id).toBe("more-data");
  });
  it("recommends the channel whose sign-ups deploy, and links to the weaker channel's accounts", () => {
    const records = [...Array.from({ length: 5 }, (_, i) => rec(`s${i}`, "search")), ...Array.from({ length: 6 }, (_, i) => rec(`h${i}`, "hacker_news"))];
    const outcomes = new Map(Array.from({ length: 4 }, (_, i) => [`s${i}`, { workspace: true, deployed: true, paying: false, paidCents: 0 }] as const));
    const [m] = channelAdvice(channelQuality(records, outcomes, 180));
    expect(m.title).toBe("Put more effort into Search, less into Hacker News");
    expect(m.detail).toContain("80% of Search sign-ups ran a deployment");
    expect(m.href).toBe("/founder/funnel?channel=hacker_news");
  });
  it("says the deployment share decided it when two channels pay at the same rate", () => {
    const records = [...Array.from({ length: 5 }, (_, i) => rec(`s${i}`, "search")), ...Array.from({ length: 5 }, (_, i) => rec(`h${i}`, "hacker_news"))];
    type Outcome = { workspace: boolean; deployed: boolean; paying: boolean; paidCents: number };
    const outcomes = new Map<string, Outcome>([
      ...Array.from({ length: 5 }, (_, i): [string, Outcome] => [`s${i}`, { workspace: true, deployed: true, paying: i === 0, paidCents: i === 0 ? 4_900 : 0 }]),
      ["h0", { workspace: true, deployed: false, paying: true, paidCents: 4_900 }],
    ]);
    const [m] = channelAdvice(channelQuality(records, outcomes, 180));
    expect(m.title).toBe("Put more effort into Search, less into Hacker News");
    expect(m.detail).toContain("Both turned 20% of sign-ups into paying customers, but 100% of Search sign-ups ran a deployment");
  });
  it("warns about revenue that depends on one customer or shrinks year on year", () => {
    const base = { funnel: null, channels: null, revenue: null, aiMarginPct: null, atRisk: [], topUnanswered: [], negativeByPage: [], openIncidents: 0, trends: null, remindersOn: true };
    const m = nextMoves({ ...base, movement: { months: [], yearOverYearKept: 0.6, concentration: { top1: 0.55, top5: 0.9, workspaces: 4 } } });
    expect(m.you.map((x) => x.id)).toEqual(expect.arrayContaining(["concentration", "retention"]));
    expect(m.you.find((x) => x.id === "retention")!.priority).toBe(1);
    expect(nextMoves({ ...base, movement: { months: [], yearOverYearKept: 1.1, concentration: { top1: 1, top5: 1, workspaces: 1 } } }).you.map((x) => x.id)).not.toContain("concentration");
  });
  it("turns product usage into reliability and retention moves", () => {
    const base = { funnel: null, channels: null, revenue: null, aiMarginPct: null, atRisk: [], topUnanswered: [], negativeByPage: [], openIncidents: 0, trends: null, remindersOn: true };
    const now = new Date("2026-12-05T12:00:00Z");
    const ex = (org: string, day: string, conclusion: string) => ({ org, at: `${day}T10:00:00Z`, status: "completed", conclusion, source: "desktop", rollback: false });
    const usage = productUsage({
      executions: [
        ...["a", "b", "c", "d", "e"].map((o) => ex(o, "2026-10-20", "success")),
        ex("a", "2026-12-01", "failure"), ex("a", "2026-12-02", "failure"), ex("b", "2026-12-02", "success"), ex("b", "2026-12-03", "failure"), ex("a", "2026-12-04", "success"),
      ],
      servers: [{ org: "a", status: "active", lastSeenAt: "2026-12-05T08:00:00Z" }],
      apps: [],
      rollouts: ["1", "2", "3"].map((d) => ({ org: "a", at: `2026-12-0${d}T10:00:00Z`, status: "failed", kind: "release", repo: "a/web", reason: "health check failed" })),
    }, now);
    const ids = nextMoves({ ...base, usage }).you.map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(["deploy-failures", "servers-quiet", "rollout-failures", "deployers-dropping"]));
    expect(ids[0]).toBe("deploy-failures");
    expect(nextMoves({ ...base, usage: null }).you.map((x) => x.id)).not.toContain("deploy-failures");
  });
  it("flags workspaces losing money on AI, unbilled calls and cost growing faster than billing", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    const ev = (org: string, day: string, cost: number, billed: number, status = "settled") => ({ org, model: "m", at: `${day}T10:00:00Z`, costCents: cost, billedCents: billed, status, tokens: 1_000 });
    const ai = aiEconomics([
      ev("org_prev", "2026-10-20", 1_000, 2_000),
      ev("org_big", "2026-12-01", 900, 300), ev("org_big", "2026-12-02", 900, 300), ev("org_ok", "2026-12-03", 300, 900),
      ...Array.from({ length: 5 }, () => ev("org_ok", "2026-12-04", 20, 0, "failed")),
    ], now);
    const moves = aiMoves(ai);
    expect(moves.map((m) => m.id)).toEqual(["ai-losing-workspaces", "ai-unbilled", "ai-cost-outpacing"]);
    expect(moves[0].title).toBe("1 workspace cost more in AI than it paid");
    expect(moves[0].href).toBe("/founder/workspaces/org_big");
    expect(moves[0].detail).toContain("$12.00 lost");
    expect(aiMoves(aiEconomics([ev("a", "2026-12-01", 100, 300)], now))).toEqual([]);
    expect(aiMoves(null)).toEqual([]);
  });
  it("flags rising frustration and a repeated complaint, and reaches nextMoves", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    let n = 0;
    const fb = (day: string, sentiment: string, message = "great") => ({ id: `f${n++}`, org: "o", email: null, sentiment, page: "/x", message, at: `${day}T10:00:00Z` });
    const rows = [
      ...Array.from({ length: 6 }, () => fb("2026-10-20", "happy")),
      ...Array.from({ length: 4 }, () => fb("2026-11-25", "frustrated", "The deploy log is slow")), fb("2026-11-26", "happy"), fb("2026-11-27", "neutral"),
    ];
    const moves = feedbackMoves(feedbackReview(rows, now, "all", 0));
    expect(moves.map((m) => m.id)).toEqual(["frustration-rising", "feedback-theme"]);
    expect(moves[0].title).toBe("Frustrated feedback rose to 67% from 0%");
    expect(moves[1].title).toContain('"deploy"');
    const base = { funnel: null, channels: null, revenue: null, aiMarginPct: null, atRisk: [], topUnanswered: [], negativeByPage: [], openIncidents: 0, trends: null, remindersOn: true };
    expect(nextMoves({ ...base, feedback: feedbackReview(rows, now, "all", 0) }).you.map((x) => x.id)).toContain("feedback-theme");
    expect(feedbackMoves(feedbackReview(rows.slice(0, 6), now))).toEqual([]);
  });
  it("puts money before product within the same priority", () => {
    const base = { funnel: null, channels: null, revenue: null, aiMarginPct: null, atRisk: [], negativeByPage: [], openIncidents: 0, trends: null, remindersOn: true };
    const now = new Date("2026-12-05T12:00:00Z");
    const ai = aiEconomics([{ org: "org_x", model: "m", at: "2026-12-01T10:00:00Z", costCents: 900, billedCents: 100, status: "settled", tokens: 1 }], now);
    const ids = nextMoves({ ...base, ai, topUnanswered: [{ topic: "sso", count: 5 }] }).you.map((m) => m.id);
    expect(ids.indexOf("ai-losing-workspaces")).toBeLessThan(ids.indexOf("answer-gap"));
  });
});

describe("dependencyMoves", () => {
  const dep = (over: Partial<Dependency>): Dependency => ({ id: "x", name: "X", side: "runs_on", usedFor: "u", monthlyUsd: 0, costNote: "", risk: "low", stage: "building", ours: "o", next: "Do the step", ...over });
  const now = new Date("2026-12-07T15:00:00Z");

  it("brings only dated or needs-you steps to the home page, at most two, linked to the map", () => {
    const board = dependencyBoard([
      dep({ id: "risk", stage: "planned", risk: "high" }),
      dep({ id: "samir", needsSamir: true }),
      dep({ id: "soon", due: { on: "2026-12-13", what: "check ends" } }),
      dep({ id: "late", due: { on: "2026-12-01", what: "check ended" } }),
    ], now, "2026-12-07");
    const m = dependencyMoves(board);
    expect(m.map((x) => x.id)).toEqual(["dependency-late", "dependency-soon"]);
    expect(m[0]).toMatchObject({ priority: 1, title: "X: check ended 6 days ago", detail: "Do the step", href: "/founder/dependencies" });
    expect(m[1].title).toBe("X: check ends in 6 days");
    expect(dependencyMoves(dependencyBoard([dep({ id: "risk", stage: "planned", risk: "high" })], now, "2026-12-07"))).toEqual([]);
    expect(dependencyMoves(null)).toEqual([]);
  });
});

describe("adoptionMoves", () => {
  const empty = () => Object.fromEntries(FEATURES.map((f) => [f.id, [] as FeatureUse[]])) as Record<FeatureId, FeatureUse[] | null>;
  const orgs = (n: number, p = "w") => Array.from({ length: n }, (_, k) => `org_${p}${k}xxxxxx`);
  const uses = (list: string[], days: number) => list.map((org) => ({ org, at: ago(days) }));
  it("names the feature whose use fell the most and the features nobody used", () => {
    const u = empty();
    u.flags = [...uses(orgs(5), 40), ...uses(orgs(1), 3)];
    u.secrets = [...uses(orgs(3), 40), ...uses(orgs(2), 3)];
    u.change_tickets = uses(orgs(6), 3);
    const a = featureAdoption({ uses: u, deployingOrgs: orgs(6) }, NOW);
    const m = adoptionMoves(a);
    expect(m.map((x) => x.id)).toEqual(["adoption-drop-flags", "adoption-unused"]);
    expect(m[0].title).toBe("V19 Flags use fell from 5 workspaces to 1");
    expect(m[0].detail).toContain("4 workspaces used it");
    expect(m[0].href).toBe("/founder/usage#adoption-heading");
    expect(m[1].priority).toBe(3);
    expect(m[1].title).toBe(`${FEATURES.length - 3} features no customer used in 60 days`);
    expect(m[1].detail).toContain("6 workspaces were active");
    expect(nextMoves(base({ adoption: a })).you.map((x) => x.id)).toEqual(expect.arrayContaining(["adoption-drop-flags", "adoption-unused"]));
  });
  it("stays quiet with too few workspaces, small drops or features it could not read", () => {
    const u = empty();
    u.flags = null;
    u.secrets = [...uses(orgs(2), 40)];
    expect(adoptionMoves(featureAdoption({ uses: u, deployingOrgs: orgs(3) }, NOW))).toEqual([]);
    expect(adoptionMoves(null)).toEqual([]);
  });
});
