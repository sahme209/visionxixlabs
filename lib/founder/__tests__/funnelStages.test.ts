import { describe, expect, it } from "vitest";
import { funnelReport, parseStage, stageOf, workspaceTrends, type WorkspaceFacts } from "../funnelStages";

const NOW = new Date("2026-12-03T12:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const ws = (id: string, o: Partial<WorkspaceFacts> = {}): WorkspaceFacts => ({ organizationId: `org_${id}xxxxxx`, createdAt: ago(10), firstRepoAt: null, firstDeployAt: null, lastActiveAt: null, paying: false, firstPaidAt: null, channel: null, nudges: [], ...o });

describe("stageOf", () => {
  it("places each workspace in exactly one stage", () => {
    expect(stageOf(ws("a"), NOW)).toEqual({ stage: "no_repository", since: ago(10) });
    expect(stageOf(ws("b", { firstRepoAt: ago(6) }), NOW).stage).toBe("no_deployment");
    expect(stageOf(ws("c", { firstRepoAt: ago(9), firstDeployAt: ago(8), lastActiveAt: ago(2) }), NOW).stage).toBe("active");
    expect(stageOf(ws("d", { firstRepoAt: ago(40), firstDeployAt: ago(39), lastActiveAt: ago(20) }), NOW)).toEqual({ stage: "quiet", since: ago(20) });
    expect(stageOf(ws("e", { paying: true, firstPaidAt: ago(3) }), NOW)).toEqual({ stage: "paying", since: ago(3) });
  });
});

describe("funnelReport", () => {
  const facts = [
    ws("new", { createdAt: ago(1) }),
    ws("due", { createdAt: ago(5) }),
    ws("reminded", { createdAt: ago(8), nudges: [{ kind: "no_repository", at: ago(4) }] }),
    ws("past", { createdAt: ago(60), firstRepoAt: ago(50) }),
    ws("moved", { createdAt: ago(20), firstRepoAt: ago(12), nudges: [{ kind: "no_repository", at: ago(15) }], channel: "search" }),
    ws("active", { firstRepoAt: ago(9), firstDeployAt: ago(8), lastActiveAt: ago(1), channel: "search" }),
    ws("paying", { firstRepoAt: ago(30), firstDeployAt: ago(29), paying: true, firstPaidAt: ago(10), channel: "hacker_news" }),
  ];
  it("counts stages, conversion steps and the biggest leak", () => {
    const r = funnelReport(facts, NOW);
    expect(r.total).toBe(7);
    expect(Object.fromEntries(r.stages.map((s) => [s.stage, s.count]))).toEqual({ no_repository: 3, no_deployment: 2, quiet: 0, active: 1, paying: 1 });
    expect(r.steps[0]).toMatchObject({ reached: 7, converted: 4, pct: 57 });
    expect(r.steps[1]).toMatchObject({ reached: 4, converted: 2, pct: 50 });
    expect(r.biggestLeak?.from).toBe("Workspace");
  });
  it("says what V19 does on its own for each stalled account", () => {
    const by = Object.fromEntries(funnelReport(facts, NOW).accounts.map((a) => [a.organizationId.replace(/^org_|x+$/g, ""), a.auto.state]));
    expect(by).toMatchObject({ new: "scheduled", due: "due", reminded: "reminded", past: "past", moved: "due", active: "none", paying: "none" });
    const off = funnelReport(facts, NOW, { remindersOn: false }).accounts.find((a) => a.organizationId.includes("due"));
    expect(off?.auto.text).toContain("switched off");
  });
  it("counts reminders and the workspaces that moved forward after one", () => {
    expect(funnelReport(facts, NOW).reminders).toEqual({ sent30: 2, advanced: 1, due: 2, past: 1 });
  });
  it("filters by stage and channel, longest stuck first", () => {
    const r = funnelReport(facts, NOW, { filter: { stage: "no_repository" } });
    expect(r.accounts.map((a) => a.daysInStage)).toEqual([8, 5, 1]);
    expect(funnelReport(facts, NOW, { filter: { channel: "search" } }).accounts).toHaveLength(2);
    expect(funnelReport(facts, NOW, { filter: { channel: "none" } }).accounts).toHaveLength(4);
    expect(r.channels).toEqual([{ channel: "search", label: "Search", count: 2 }, { channel: "hacker_news", label: "Hacker News", count: 1 }]);
  });
  it("shows workspaces by the end of their id only", () => {
    for (const a of funnelReport(facts, NOW).accounts) expect(a.label).toMatch(/^Workspace ….{6}$/);
  });
});

describe("parseStage and workspaceTrends", () => {
  it("accepts only known stages", () => {
    expect(parseStage("quiet")).toBe("quiet");
    expect(parseStage("drop table")).toBeNull();
  });
  it("builds three weekly series", () => {
    expect(workspaceTrends([ws("a", { createdAt: ago(3) })], NOW).map((t) => [t.key, t.last4])).toEqual([["workspaces", 1], ["deployments", 0], ["paying", 0]]);
  });
});

describe("approver reminders in the funnel", () => {
  it("are not counted as stage reminders that moved an account forward", () => {
    const r = funnelReport([ws("solo", { createdAt: ago(20), firstRepoAt: ago(15), firstDeployAt: ago(6), lastActiveAt: ago(1), nudges: [{ kind: "no_approver", at: ago(3) }] })], NOW);
    expect(r.reminders.sent30).toBe(0);
    expect(r.reminders.advanced).toBe(0);
  });
});

describe("time from sign-up to first deployment", () => {
  it("is the median over the workspaces that deployed, and absent when none did", () => {
    expect(funnelReport([ws("a")], NOW).timeToFirstDeploy).toBeNull();
    const r = funnelReport([ws("a", { createdAt: ago(10), firstRepoAt: ago(10), firstDeployAt: ago(9) }), ws("b", { createdAt: ago(10), firstRepoAt: ago(10), firstDeployAt: ago(7) }), ws("c")], NOW);
    expect(r.timeToFirstDeploy).toEqual({ ms: 2 * 86_400_000, workspaces: 2 });
  });
});
