import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const findMany = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: { auditEvent: { findMany: (...args: unknown[]) => findMany(...args) }, user: { findMany: async () => [] } } }));

import { conversationEvidence, conversationLine, conversationRuleOn, CONVERSATIONS_TAG, UNREADABLE_CONVERSATIONS, withConversationTag } from "../conversationRule";
import { loadConversationEvidence, THREAD_REOPENED_KIND, THREAD_RESOLVED_KIND } from "../conversationEvidenceServer";
import { decideMergeCheck, type MergeCheckInput } from "../mergeCheck";
import { mergePlanFor, requirementsFor } from "../mergeRequirements";
import { createForgejoMergeCheckClient, evaluatePull } from "../forgejoMergeCheckClient";
import { groupLineThreads } from "../lineThreads";
import type { CodeLineComment } from "../forgejoCodeClient";

const HEAD = "a".repeat(40);
const rule = { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], requireResolvedConversations: true };

function input(overrides: Partial<MergeCheckInput> = {}): MergeCheckInput {
  return {
    targetBranch: "main", headSha: HEAD, authorLogin: "dana", title: "Fix", body: "", labels: [],
    reviews: [{ reviewerLogin: "lee", state: "APPROVED", commitId: HEAD, dismissed: false }],
    statuses: [], rules: [rule], ...overrides,
  };
}

function comment(id: number, overrides: Partial<CodeLineComment> = {}): CodeLineComment {
  return { id, reviewId: 1, login: "lee", body: "why?", path: "api/a.ts", side: "new", line: id, commitId: HEAD, lineText: `line ${id}`, createdAt: `2026-12-09T00:00:0${id}Z`, resolved: false, ...overrides };
}

describe("conversation rule tag", () => {
  it("switches on and off without touching other tags", () => {
    expect(conversationRuleOn(["slo:99.9"])).toBe(false);
    const on = withConversationTag(["slo:99.9"], true);
    expect(on).toEqual(["slo:99.9", CONVERSATIONS_TAG]);
    expect(conversationRuleOn(on)).toBe(true);
    expect(withConversationTag(on, true)).toEqual(on);
    expect(withConversationTag(on, false)).toEqual(["slo:99.9"]);
  });

  it("counts and names unresolved conversations, resolved on the server or in V19", () => {
    const threads = groupLineThreads([comment(1), comment(2, { resolved: true }), comment(3)], [{ rootId: 3, resolved: true, byName: "Lee", at: "2026-12-09T01:00:00Z" }]);
    expect(conversationEvidence(threads)).toEqual({ complete: true, unresolved: 1, where: ["api/a.ts:1"] });
    expect(conversationLine(conversationEvidence(threads))).toBe("1 review conversation is still open");
    expect(conversationLine(UNREADABLE_CONVERSATIONS)).toMatch(/couldn't read every review conversation/);
  });

  it("a V19 reopen beats a resolve on the server's page", () => {
    const threads = groupLineThreads([comment(1, { resolved: true })], [{ rootId: 1, resolved: false, byName: "Lee", at: "2026-12-09T01:00:00Z" }]);
    expect(conversationEvidence(threads).unresolved).toBe(1);
  });
});

describe("merge check with the conversation rule", () => {
  it("passes when every conversation is resolved", () => {
    expect(decideMergeCheck(input({ conversations: { complete: true, unresolved: 0 } })).state).toBe("success");
  });

  it("waits while a conversation is open", () => {
    const verdict = decideMergeCheck(input({ conversations: { complete: true, unresolved: 2 } }));
    expect(verdict).toMatchObject({ state: "pending", reasons: ["conversations_unresolved"] });
    expect(verdict.description).toMatch(/resolve every review conversation/);
  });

  it("fails closed when conversations are missing or unreadable", () => {
    expect(decideMergeCheck(input()).reasons).toEqual(["conversations_unverifiable"]);
    expect(decideMergeCheck(input({ conversations: { complete: false, unresolved: 0 } }))).toMatchObject({ state: "failure", reasons: ["conversations_unverifiable"] });
  });

  it("ignores conversations when no matching rule requires them", () => {
    expect(decideMergeCheck(input({ rules: [{ ...rule, requireResolvedConversations: false }], conversations: { complete: true, unresolved: 5 } })).state).toBe("success");
    expect(decideMergeCheck(input({ targetBranch: "dev", conversations: { complete: false, unresolved: 0 } })).state).toBe("success");
  });

  it("shows a Conversations line on the pull request and in the merge plan", () => {
    const waiting = decideMergeCheck(input({ conversations: { complete: true, unresolved: 1 } }));
    expect(requirementsFor({ rules: [rule], verdict: waiting, environments: ["Production"] })).toContainEqual(expect.objectContaining({ label: "Conversations", state: "waiting" }));
    const ok = decideMergeCheck(input({ conversations: { complete: true, unresolved: 0 } }));
    expect(requirementsFor({ rules: [rule], verdict: ok, environments: ["Production"] })).toContainEqual(expect.objectContaining({ label: "Conversations", state: "ok" }));
    const unreadable = decideMergeCheck(input());
    expect(requirementsFor({ rules: [rule], verdict: unreadable, environments: ["Production"] })).toContainEqual(expect.objectContaining({ label: "Conversations", state: "failed" }));
    expect(mergePlanFor([rule], "main").conversations).toBe(true);
    expect(mergePlanFor([{ ...rule, requireResolvedConversations: false }], "main").conversations).toBe(false);
  });
});

describe("evaluatePull reads conversations only when a rule needs them", () => {
  const credential = { baseUrl: "https://code.example.com", token: "tok" };
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const fetchImpl = (async (url: URL | string) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/pulls/7/reviews")) return json([{ user: { login: "lee" }, state: "APPROVED", commit_id: HEAD, dismissed: false, stale: false }]);
    if (path.endsWith("/pulls/7/commits")) return json([{ sha: HEAD, author: { login: "dana" }, committer: { login: "dana" }, commit: { author: { email: "d@a.test" }, committer: { email: "d@a.test" } } }]);
    if (path.endsWith(`/commits/${HEAD}/status`)) return json({ state: "success", statuses: [] });
    return new Response(null, { status: 404 });
  }) as unknown as typeof fetch;
  const pull = { number: 7, title: "Fix", body: "", htmlUrl: "", authorLogin: "dana", authorEmail: "d@a.test", open: true, headSha: HEAD, targetBranch: "main", labels: [] as string[] };

  it("passes the reader's evidence through and never passes without a reader", async () => {
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl });
    const reader = vi.fn(async () => ({ complete: true, unresolved: 1, where: ["a.ts:3"] }));
    const read = await evaluatePull(client, pull, [rule], { conversations: reader });
    expect(reader).toHaveBeenCalledOnce();
    expect(read.verdict.reasons).toEqual(["conversations_unresolved"]);
    expect(read.conversations).toEqual({ complete: true, unresolved: 1, where: ["a.ts:3"] });
    expect((await evaluatePull(client, pull, [rule])).verdict.reasons).toEqual(["conversations_unverifiable"]);
    const throwing = vi.fn(async () => { throw new Error("boom"); });
    expect((await evaluatePull(client, pull, [rule], { conversations: throwing })).verdict.reasons).toEqual(["conversations_unverifiable"]);
    const unused = vi.fn();
    const off = await evaluatePull(client, pull, [{ ...rule, requireResolvedConversations: false }], { conversations: unused });
    expect(unused).not.toHaveBeenCalled();
    expect(off.conversations).toBeNull();
  });
});

describe("loadConversationEvidence", () => {
  beforeEach(() => findMany.mockReset());
  const review = (id: number) => ({ id, login: "lee", state: "COMMENT", body: "", commitId: HEAD, submittedAt: null, stale: false });

  it("groups line comments with V19's marks", async () => {
    findMany.mockResolvedValue([{ kind: THREAD_RESOLVED_KIND, detailJson: { number: 7, rootId: 1 }, actorUserId: null, createdAt: new Date("2026-12-09T02:00:00Z") }]);
    const client = { listReviews: vi.fn(async () => [review(1)]), listLineComments: vi.fn(async () => [comment(1), comment(2)]) };
    expect(await loadConversationEvidence("org", client, "repo", 7)).toEqual({ complete: true, unresolved: 1, where: ["api/a.ts:2"] });
    expect(client.listLineComments).toHaveBeenCalledWith(7, [1], { 1: HEAD });
  });

  it("a later reopen in V19 counts", async () => {
    findMany.mockResolvedValue([
      { kind: THREAD_RESOLVED_KIND, detailJson: { rootId: 1 }, actorUserId: null, createdAt: new Date("2026-12-09T02:00:00Z") },
      { kind: THREAD_REOPENED_KIND, detailJson: { rootId: 1 }, actorUserId: null, createdAt: new Date("2026-12-09T03:00:00Z") },
    ]);
    const client = { listReviews: async () => [review(1)], listLineComments: async () => [comment(1)] };
    expect((await loadConversationEvidence("org", client, "repo", 7)).unresolved).toBe(1);
  });

  it("is incomplete when anything can't be read in full", async () => {
    findMany.mockResolvedValue([]);
    const full = { listReviews: async () => Array.from({ length: 50 }, (_, i) => review(i + 1)), listLineComments: async () => [] };
    expect(await loadConversationEvidence("org", full, "repo", 7)).toEqual(UNREADABLE_CONVERSATIONS);
    const idless = { listReviews: async () => [review(-1)], listLineComments: async () => [] };
    expect(await loadConversationEvidence("org", idless, "repo", 7)).toEqual(UNREADABLE_CONVERSATIONS);
    const failing = { listReviews: async () => [review(1)], listLineComments: async () => { throw new Error("forgejo_api_failed"); } };
    expect(await loadConversationEvidence("org", failing, "repo", 7)).toEqual(UNREADABLE_CONVERSATIONS);
    findMany.mockRejectedValue(new Error("db down"));
    const ok = { listReviews: async () => [review(1)], listLineComments: async () => [] };
    expect(await loadConversationEvidence("org", ok, "repo", 7)).toEqual(UNREADABLE_CONVERSATIONS);
    findMany.mockResolvedValue(Array.from({ length: 1001 }, () => ({ kind: THREAD_RESOLVED_KIND, detailJson: { rootId: 9 }, actorUserId: null, createdAt: new Date() })));
    expect(await loadConversationEvidence("org", ok, "repo", 7)).toEqual(UNREADABLE_CONVERSATIONS);
  });

  it("no reviews means nothing to resolve", async () => {
    findMany.mockResolvedValue([]);
    const client = { listReviews: async () => [], listLineComments: vi.fn() };
    expect(await loadConversationEvidence("org", client, "repo", 7)).toEqual({ complete: true, unresolved: 0, where: [] });
    expect(client.listLineComments).not.toHaveBeenCalled();
  });
});
