import { describe, expect, it, vi } from "vitest";
import { ago, buildCodePath, type CodePathInput, type MoveEvent } from "../codePath";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  status: vi.fn(async (): Promise<unknown> => ({ connected: true, status: "active", baseUrl: "https://code.example.com", flavor: "forgejo", version: "11", login: "dana", lastValidatedAt: "2026-12-07T11:58:00Z" })),
  count: vi.fn(async (args: { where: { provider: string; branchEnvironmentPolicies?: unknown } }) => (args.where.provider === "github" ? 3 : args.where.branchEnvironmentPolicies ? 0 : 1)),
  events: vi.fn(async (): Promise<unknown[]> => [
    { kind: "code.repo_moved", outcome: "ok", summary: "Moved acme/app", detailJson: { target: "dana/app" }, createdAt: new Date("2026-12-07T11:00:00Z") },
    { kind: "code.repo_move_rehearsed", outcome: "ok", summary: "Rehearsal matches", detailJson: { target: "dana/app-rehearsal-20261207" }, createdAt: new Date("2026-12-07T10:00:00Z") },
  ]),
}));
vi.mock("../forgejoConnection", () => ({ readForgejoConnectionStatus: m.status }));
vi.mock("@/lib/db", () => ({ prisma: { repository: { count: m.count }, auditEvent: { findMany: m.events } } }));

import { readCodePath } from "../codePathRun";

const NOW = new Date("2026-12-07T12:00:00Z");
const ev = (kind: MoveEvent["kind"], outcome: string, minutesAgo: number, target = "dana/app"): MoveEvent => ({ kind, outcome, summary: `${kind} ${outcome}`, target, at: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString() });
const input = (over: Partial<CodePathInput> = {}): CodePathInput => ({
  connection: { status: "active", login: "dana", baseUrl: "https://code.example.com", lastValidatedAt: "2026-12-07T11:58:00Z" },
  githubRepositories: 2, codeRepositories: 0, codeRepositoriesWithRules: 0, moves: [], now: NOW, ...over,
});
const states = (p: ReturnType<typeof buildCodePath>) => p.steps.map((s) => `${s.id}:${s.state}`);

describe("buildCodePath", () => {
  it("starts at Connect when nothing is set up, with later steps waiting", () => {
    const p = buildCodePath(input({ connection: { status: "not_connected", login: null, baseUrl: null, lastValidatedAt: null } }));
    expect(states(p)).toEqual(["connect:next", "rehearse:later", "move:later", "hold:later"]);
    expect(p.next).toBe("connect");
    expect(p.done).toBe(0);
  });

  it("puts a broken connection first and asks for a reconnect", () => {
    const p = buildCodePath(input({ connection: { status: "needs_attention", login: "dana", baseUrl: "x", lastValidatedAt: null }, moves: [ev("code.repo_move_rehearsed", "ok", 30)] }));
    expect(p.steps[0]).toMatchObject({ state: "needs_you", action: "Reconnect" });
    expect(p.next).toBe("connect");
    expect(buildCodePath(input({ connection: { status: "revoked", login: null, baseUrl: null, lastValidatedAt: null } })).steps[0].evidence).toContain("Disconnected");
  });

  it("moves on to a rehearsal once connected, saying how many repositories can go", () => {
    const p = buildCodePath(input());
    expect(p.steps[0]).toMatchObject({ state: "done", action: null });
    expect(p.steps[0].evidence).toBe("Connected as dana, checked 2 min ago");
    expect(p.steps[1]).toMatchObject({ state: "next", action: "Start a rehearsal" });
    expect(p.steps[1].evidence).toContain("2 GitHub repositories");
    expect(p.next).toBe("rehearse");
    expect(buildCodePath(input({ githubRepositories: 0 })).steps[1]).toMatchObject({ state: "later", action: null });
  });

  it("asks to check the copy again when the last copy didn't match", () => {
    const p = buildCodePath(input({ moves: [ev("code.repo_move_checked", "blocked", 5), ev("code.repo_move_started", "ok", 6)] }));
    expect(p.steps[1]).toMatchObject({ state: "needs_you", action: "Check the copy" });
    expect(p.steps[1].evidence).toContain("5 min ago");
    expect(p.recent).toEqual([{ text: "code.repo_move_checked blocked", when: "5 min ago", tone: "warn" }]);
  });

  it("offers the move after a matching rehearsal, then holds pull requests once moved with rules", () => {
    const rehearsed = buildCodePath(input({ moves: [ev("code.repo_move_rehearsed", "ok", 90, "dana/app-rehearsal")] }));
    expect(states(rehearsed)).toEqual(["connect:done", "rehearse:done", "move:next", "hold:later"]);
    expect(rehearsed.steps[1].evidence).toBe("dana/app-rehearsal matched GitHub 2 h ago");
    const moved = buildCodePath(input({ codeRepositories: 1, codeRepositoriesWithRules: 1, moves: [ev("code.repo_moved", "ok", 10), ev("code.repo_move_rehearsed", "ok", 90)] }));
    expect(states(moved)).toEqual(["connect:done", "rehearse:done", "move:done", "hold:done"]);
    expect(moved.next).toBeNull();
    expect(moved.done).toBe(4);
    expect(moved.steps[3].evidence).toBe("1 repository on V19 Code held by the merge check");
  });

  it("flags a move whose final step failed, even after an earlier good move", () => {
    const p = buildCodePath(input({ codeRepositories: 2, moves: [ev("code.repo_moved", "error", 3, "dana/api"), ev("code.repo_moved", "ok", 600), ev("code.repo_move_rehearsed", "ok", 700)] }));
    expect(p.steps[2]).toMatchObject({ state: "needs_you", action: "Finish the move" });
    expect(p.steps[2].evidence).toContain("dana/api");
    expect(p.recent[0].tone).toBe("bad");
    expect(p.next).toBe("move");
  });

  it("asks for a deploy rule when a repository on V19 Code has none", () => {
    const p = buildCodePath(input({ codeRepositories: 2, moves: [ev("code.repo_moved", "ok", 10), ev("code.repo_move_rehearsed", "ok", 20)] }));
    expect(p.steps[3]).toMatchObject({ state: "next", action: "Add a deploy rule" });
    expect(p.steps[3].evidence).toBe("2 repositories on V19 Code have no deploy rule, so nothing holds their pull requests.");
    expect(p.next).toBe("hold");
  });

  it("keeps at most five recent entries and leaves out start events", () => {
    const moves = [1, 2, 3, 4, 5, 6].flatMap((n) => [ev("code.repo_move_rehearsed", "ok", n * 10), ev("code.repo_move_started", "ok", n * 10 + 1)]);
    const p = buildCodePath(input({ moves }));
    expect(p.recent).toHaveLength(5);
    expect(p.recent.every((r) => r.tone === "ok")).toBe(true);
  });
});

describe("ago", () => {
  it("speaks in plain relative time", () => {
    expect(ago(null, NOW)).toBe("never");
    expect(ago("not a date", NOW)).toBe("never");
    expect(ago("2026-12-07T11:59:30Z", NOW)).toBe("just now");
    expect(ago("2026-12-07T11:30:00Z", NOW)).toBe("30 min ago");
    expect(ago("2026-12-07T07:00:00Z", NOW)).toBe("5 h ago");
    expect(ago("2026-12-06T12:00:00Z", NOW)).toBe("1 day ago");
    expect(ago("2026-12-01T12:00:00Z", NOW)).toBe("6 days ago");
  });
});

describe("readCodePath", () => {
  it("reads V19's own records and builds the path", async () => {
    const p = await readCodePath("o", NOW);
    expect(p && states(p)).toEqual(["connect:done", "rehearse:done", "move:done", "hold:next"]);
    expect(p?.steps[2].evidence).toContain("dana/app");
    expect(m.events).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: "o" }), take: 20 }));
  });

  it("shows nothing rather than a guess when the records can't be read", async () => {
    m.events.mockRejectedValueOnce(new Error("db down"));
    expect(await readCodePath("o", NOW)).toBeNull();
  });
});

describe("panelOrder", () => {
  it("shows the next step's panel first and folds finished ones last", async () => {
    const { panelOrder } = await import("../codePath");
    expect(panelOrder(null)).toEqual([{ panel: "connect", folded: null }, { panel: "move", folded: null }, { panel: "hold", folded: null }]);
    const rehearse = panelOrder(buildCodePath(input()));
    expect(rehearse.map((p) => p.panel)).toEqual(["move", "hold", "connect"]);
    expect(rehearse[2].folded).toBe("Connected as dana, checked 2 min ago");
    const hold = panelOrder(buildCodePath(input({ codeRepositories: 1, moves: [ev("code.repo_moved", "ok", 10), ev("code.repo_move_rehearsed", "ok", 20)] })));
    expect(hold).toEqual([{ panel: "hold", folded: null }, { panel: "connect", folded: expect.any(String) }, { panel: "move", folded: expect.stringContaining("dana/app") }]);
    const broken = panelOrder(buildCodePath(input({ connection: { status: "revoked", login: null, baseUrl: null, lastValidatedAt: null } })));
    expect(broken[0]).toEqual({ panel: "connect", folded: null });
  });
});
