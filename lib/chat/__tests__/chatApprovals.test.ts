import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { verifySlackSignature } from "../slackSignature";
import { hashLinkCode, newLinkCode, normalizeLinkCode } from "../linkCode";
import { consumeLinkCode, createLinkCode, decideFromChat, refusalText, type ChatActor, type ChatApprovalDeps, type CodeRow } from "../chatApprovalService";
import { APPROVE_ACTION, REJECT_ACTION, approvalRequestBlocks, describeAction, voteProgressText } from "../slackApprovalBlocks";

vi.mock("server-only", () => ({}));

const sign = (secret: string, ts: string, body: string) => "v0=" + createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex");

describe("Slack signature", () => {
  const now = 1_800_000_000, ts = String(now), body = "team_id=T1&user_id=U1";
  it("accepts a correctly signed, fresh request", () => {
    expect(verifySlackSignature({ signingSecret: "s3cret", timestamp: ts, signature: sign("s3cret", ts, body), rawBody: body, nowSeconds: now })).toEqual({ ok: true });
  });
  it("refuses when approvals are not configured", () => {
    expect(verifySlackSignature({ signingSecret: undefined, timestamp: ts, signature: "v0=x", rawBody: body, nowSeconds: now })).toEqual({ ok: false, reason: "not_configured" });
  });
  it("refuses a wrong secret, a changed body and missing headers", () => {
    expect(verifySlackSignature({ signingSecret: "other", timestamp: ts, signature: sign("s3cret", ts, body), rawBody: body, nowSeconds: now }).ok).toBe(false);
    expect(verifySlackSignature({ signingSecret: "s3cret", timestamp: ts, signature: sign("s3cret", ts, body), rawBody: body + "&x=1", nowSeconds: now }).ok).toBe(false);
    expect(verifySlackSignature({ signingSecret: "s3cret", timestamp: null, signature: null, rawBody: body, nowSeconds: now })).toEqual({ ok: false, reason: "missing_headers" });
  });
  it("refuses a replay older than five minutes", () => {
    expect(verifySlackSignature({ signingSecret: "s3cret", timestamp: ts, signature: sign("s3cret", ts, body), rawBody: body, nowSeconds: now + 301 })).toEqual({ ok: false, reason: "stale" });
  });
});

describe("link codes", () => {
  it("are readable, unambiguous and normalize what people type", () => {
    const c = newLinkCode();
    expect(c).toMatch(/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/);
    expect(normalizeLinkCode(c.toLowerCase().replace("-", " "))).toBe(c);
    expect(normalizeLinkCode("ABCDE-FGHI0")).toBeNull(); // 0 is not in the alphabet
    expect(normalizeLinkCode("short")).toBeNull();
    expect(hashLinkCode(c)).not.toContain(c);
  });
});

function fakeDeps(over: Partial<ChatApprovalDeps> = {}) {
  const codes = new Map<string, CodeRow>();
  const links = new Map<string, { organizationId: string; userId: string; revokedAt: Date | null }>();
  const key = (a: ChatActor) => `${a.provider}|${a.externalTenantId}|${a.externalUserId}`;
  const deps: ChatApprovalDeps = {
    now: () => new Date("2026-11-29T00:00:00Z"),
    connectedTenant: async () => "T1",
    memberRole: async () => "operator",
    findLink: async (a) => links.get(key(a)) ?? null,
    saveLink: async (a, organizationId, userId) => {
      const e = links.get(key(a));
      if (e && !e.revokedAt && (e.userId !== userId || e.organizationId !== organizationId)) return "owned_by_other";
      links.set(key(a), { organizationId, userId, revokedAt: null });
      return "saved";
    },
    revokeLink: async (a) => { const e = links.get(key(a)); if (!e || e.revokedAt) return false; e.revokedAt = new Date(); return true; },
    storeCode: async (r) => { codes.set(r.codeHash, { id: r.codeHash, organizationId: r.organizationId, userId: r.userId, provider: r.provider, expiresAt: r.expiresAt, consumedAt: null }); },
    consumeCode: async (h, at) => { const r = codes.get(h); if (!r || r.consumedAt) return null; r.consumedAt = at; return r; },
    snapshot: async () => ({ organizationId: "org1", action: "pipeline_stage:deploy:prod_gate", status: "pending", requiredApprovers: 2 }),
    vote: vi.fn(async () => ({ kind: "accepted" as const, status: "pending", approvedCount: 1, rejectedCount: 0, requiredApprovers: 2, isTerminal: false })),
    ...over,
  };
  return { deps, links, codes };
}
const actor: ChatActor = { provider: "slack", externalTenantId: "T1", externalUserId: "U1" };

describe("linking a Slack account", () => {
  it("links with a fresh code, and the code works once only", async () => {
    const { deps } = fakeDeps();
    const { code } = await createLinkCode(deps, { organizationId: "org1", userId: "user1", provider: "slack" });
    expect(await consumeLinkCode(deps, actor, code)).toBe("linked");
    expect(await consumeLinkCode(deps, actor, code)).toBe("invalid_code");
  });
  it("refuses an expired code", async () => {
    const { deps } = fakeDeps();
    const { code } = await createLinkCode(deps, { organizationId: "org1", userId: "user1", provider: "slack" });
    deps.now = () => new Date("2026-11-29T00:11:00Z");
    expect(await consumeLinkCode(deps, actor, code)).toBe("expired");
  });
  it("refuses a code typed in a Slack workspace that is not the connected one", async () => {
    const { deps } = fakeDeps({ connectedTenant: async () => "T_OTHER" });
    const { code } = await createLinkCode(deps, { organizationId: "org1", userId: "user1", provider: "slack" });
    expect(await consumeLinkCode(deps, actor, code)).toBe("wrong_workspace");
  });
  it("refuses when the person is no longer a member", async () => {
    const { deps } = fakeDeps({ memberRole: async () => null });
    const { code } = await createLinkCode(deps, { organizationId: "org1", userId: "user1", provider: "slack" });
    expect(await consumeLinkCode(deps, actor, code)).toBe("not_member");
  });
  it("will not move a Slack account that another V19 user has linked", async () => {
    const { deps } = fakeDeps();
    const a = await createLinkCode(deps, { organizationId: "org1", userId: "user1", provider: "slack" });
    expect(await consumeLinkCode(deps, actor, a.code)).toBe("linked");
    const b = await createLinkCode(deps, { organizationId: "org1", userId: "user2", provider: "slack" });
    expect(await consumeLinkCode(deps, actor, b.code)).toBe("owned_by_other");
  });
});

async function linked(over: Partial<ChatApprovalDeps> = {}) {
  const f = fakeDeps(over);
  const { code } = await createLinkCode(f.deps, { organizationId: "org1", userId: "user1", provider: "slack" });
  await consumeLinkCode(f.deps, actor, code);
  return f;
}

describe("deciding from Slack", () => {
  it("records the vote as the linked V19 user", async () => {
    const { deps } = await linked();
    const r = await decideFromChat(deps, actor, "apr_1", "approved");
    expect(r).toMatchObject({ kind: "recorded", decision: "approved", approvedCount: 1, requiredApprovers: 2 });
    expect(deps.vote).toHaveBeenCalledWith({ approvalRequestId: "apr_1", organizationId: "org1", userId: "user1", decision: "approved", via: "slack" });
  });
  it("refuses an unlinked or unlinked-since Slack user", async () => {
    const { deps } = fakeDeps();
    expect(await decideFromChat(deps, actor, "apr_1", "approved")).toEqual({ kind: "refused", reason: "not_linked" });
    const l = await linked();
    await l.deps.revokeLink(actor);
    expect(await decideFromChat(l.deps, actor, "apr_1", "approved")).toEqual({ kind: "refused", reason: "not_linked" });
  });
  it("refuses when Slack was reconnected to a different workspace", async () => {
    const { deps } = await linked();
    deps.connectedTenant = async () => "T_NEW";
    expect(await decideFromChat(deps, actor, "apr_1", "approved")).toEqual({ kind: "refused", reason: "wrong_workspace" });
    expect(deps.vote).not.toHaveBeenCalled();
  });
  it("rechecks membership and role on every press", async () => {
    const { deps } = await linked();
    deps.memberRole = async () => null;
    expect(await decideFromChat(deps, actor, "apr_1", "approved")).toEqual({ kind: "refused", reason: "not_member" });
    deps.memberRole = async () => "read_only";
    expect(await decideFromChat(deps, actor, "apr_1", "approved")).toEqual({ kind: "refused", reason: "forbidden_role" });
    deps.memberRole = async () => "finance_viewer";
    expect(await decideFromChat(deps, actor, "apr_1", "approved")).toEqual({ kind: "refused", reason: "forbidden_role" });
    expect(deps.vote).not.toHaveBeenCalled();
  });
  it("refuses an approval from another workspace without revealing it", async () => {
    const { deps } = await linked();
    deps.snapshot = async () => ({ organizationId: "org2", action: "x", status: "pending", requiredApprovers: 1 });
    expect(await decideFromChat(deps, actor, "apr_1", "approved")).toEqual({ kind: "refused", reason: "not_found" });
  });
  it("sends coding changes to V19 for review", async () => {
    const { deps } = await linked();
    deps.snapshot = async () => ({ organizationId: "org1", action: "pipeline_stage:ai_coding:code_gate:abc", status: "pending", requiredApprovers: 2 });
    expect(await decideFromChat(deps, actor, "apr_1", "approved")).toEqual({ kind: "refused", reason: "review_in_v19" });
  });
  it("passes through quorum refusals such as a second vote", async () => {
    const { deps } = await linked({ vote: vi.fn(async () => ({ kind: "reject" as const, reason: "already_voted" })) });
    expect(await decideFromChat(deps, actor, "apr_1", "rejected")).toEqual({ kind: "refused", reason: "already_voted" });
    expect(refusalText("already_voted")).toMatch(/already voted/);
  });
  it("reports a failed write without claiming success", async () => {
    const { deps } = await linked({ vote: vi.fn(async () => { throw new Error("db down"); }) });
    expect(await decideFromChat(deps, actor, "apr_1", "approved")).toEqual({ kind: "refused", reason: "vote_failed" });
  });
});

describe("Slack message", () => {
  it("offers Approve, Reject and Open in V19 for a deploy gate", () => {
    const m = approvalRequestBlocks({ approvalRequestId: "apr_1", title: "Prod <gate>", action: "pipeline_stage:deploy:prod_gate", riskLevel: "critical", requiredApprovers: 2, openUrl: "https://visionxixlabs.com/x" });
    const ids = JSON.stringify(m.blocks);
    expect(ids).toContain(APPROVE_ACTION);
    expect(ids).toContain(REJECT_ACTION);
    expect(ids).toContain("Prod &lt;gate&gt;");
    expect(describeAction("pipeline_stage:deploy:prod_gate")).toBe("deploy pipeline, prod gate stage");
  });
  it("offers only Review in V19 for coding changes", () => {
    const m = approvalRequestBlocks({ approvalRequestId: "apr_1", title: "Code", action: "pipeline_stage:ai_coding:code_gate:d", riskLevel: "critical", requiredApprovers: 2, openUrl: "https://visionxixlabs.com/x" });
    expect(JSON.stringify(m.blocks)).not.toContain(APPROVE_ACTION);
  });
  it("describes vote progress", () => {
    expect(voteProgressText({ userMention: "<@U1>", decision: "approved", status: "pending", approvedCount: 1, requiredApprovers: 2, isTerminal: false })).toBe("<@U1> approved (1 of 2 approvals).");
    expect(voteProgressText({ userMention: "<@U1>", decision: "rejected", status: "rejected", approvedCount: 0, requiredApprovers: 2, isTerminal: true })).toContain("*rejected*");
  });
});
