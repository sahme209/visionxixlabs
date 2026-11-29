import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { isTrustedServiceUrl, verifyBotFrameworkRequest } from "../teams/botAuth";
import { commandText, handleTeamsInvoke, handleTeamsMessage, teamsActor, type TeamsActivity, type TeamsIo } from "../teams/teamsHttp";
import { TEAMS_APPROVE, teamsApprovalCard } from "../teams/teamsCards";
import { consumeLinkCode, createLinkCode, type ChatApprovalDeps, type CodeRow } from "../chatApprovalService";

const SERVICE = "https://smba.trafficmanager.net/amer/";
async function keys() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  return { getKey: createLocalJWKSet({ keys: [jwk] }), privateKey };
}
const token = (privateKey: CryptoKey, claims: Record<string, unknown>, over: { iss?: string; aud?: string } = {}) =>
  new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(over.iss ?? "https://api.botframework.com").setAudience(over.aud ?? "app-1").setIssuedAt().setExpirationTime("5m").sign(privateKey);

describe("Bot Framework token", () => {
  it("accepts a token for our bot bound to the activity's service URL", async () => {
    const { getKey, privateKey } = await keys();
    const t = await token(privateKey, { serviceurl: SERVICE });
    expect(await verifyBotFrameworkRequest({ appId: "app-1", authorization: `Bearer ${t}`, activityServiceUrl: SERVICE, getKey })).toEqual({ ok: true });
  });
  it("refuses another bot's token, another issuer, a different service URL, and no token", async () => {
    const { getKey, privateKey } = await keys();
    const other = await token(privateKey, { serviceurl: SERVICE }, { aud: "app-2" });
    expect(await verifyBotFrameworkRequest({ appId: "app-1", authorization: `Bearer ${other}`, activityServiceUrl: SERVICE, getKey })).toEqual({ ok: false, reason: "invalid_token" });
    const iss = await token(privateKey, { serviceurl: SERVICE }, { iss: "https://evil.example" });
    expect((await verifyBotFrameworkRequest({ appId: "app-1", authorization: `Bearer ${iss}`, activityServiceUrl: SERVICE, getKey })).ok).toBe(false);
    const t = await token(privateKey, { serviceurl: SERVICE });
    expect(await verifyBotFrameworkRequest({ appId: "app-1", authorization: `Bearer ${t}`, activityServiceUrl: "https://smba.trafficmanager.net/emea/", getKey })).toEqual({ ok: false, reason: "service_url_mismatch" });
    expect(await verifyBotFrameworkRequest({ appId: "app-1", authorization: null, activityServiceUrl: SERVICE, getKey })).toEqual({ ok: false, reason: "missing_token" });
    expect(await verifyBotFrameworkRequest({ appId: undefined, authorization: `Bearer ${t}`, activityServiceUrl: SERVICE, getKey })).toEqual({ ok: false, reason: "not_configured" });
  });
  it("only trusts Microsoft connector hosts", () => {
    expect(isTrustedServiceUrl(SERVICE)).toBe(true);
    expect(isTrustedServiceUrl("https://europe.webchat.botframework.com/")).toBe(true);
    expect(isTrustedServiceUrl("https://botframework.com.evil.example/")).toBe(false);
    expect(isTrustedServiceUrl("http://smba.trafficmanager.net/")).toBe(false);
  });
});

const TENANT = "11111111-2222-3333-4444-555555555555", USER = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const act = (over: Partial<TeamsActivity> = {}): TeamsActivity => ({ type: "message", channelId: "msteams", serviceUrl: SERVICE, id: "m1", from: { aadObjectId: USER }, conversation: { id: "19:chan@thread.tacv2", tenantId: TENANT, conversationType: "channel" }, channelData: { tenant: { id: TENANT } }, ...over });

function teamsDeps(role = "owner") {
  const codes = new Map<string, CodeRow>();
  const links = new Map<string, { organizationId: string; userId: string; revokedAt: Date | null }>();
  let bound: string | null = null;
  const deps: ChatApprovalDeps = {
    now: () => new Date("2026-11-29T00:00:00Z"),
    connectedTenant: async () => bound,
    bindTenant: async (_o, _p, t) => { bound ??= t; return bound; },
    memberRole: async () => role,
    findLink: async (a) => links.get(a.externalUserId) ?? null,
    saveLink: async (a, organizationId, userId) => { links.set(a.externalUserId, { organizationId, userId, revokedAt: null }); return "saved"; },
    revokeLink: async () => true,
    storeCode: async (r) => { codes.set(r.codeHash, { id: r.codeHash, organizationId: r.organizationId, userId: r.userId, provider: r.provider, expiresAt: r.expiresAt, consumedAt: null }); },
    consumeCode: async (h, at) => { const r = codes.get(h); if (!r || r.consumedAt) return null; r.consumedAt = at; return r; },
    snapshot: async () => ({ organizationId: "org1", action: "pipeline_stage:deploy:prod_gate", status: "pending", requiredApprovers: 2 }),
    vote: vi.fn(async () => ({ kind: "accepted" as const, status: "pending", approvedCount: 1, rejectedCount: 0, requiredApprovers: 2, isTerminal: false })),
  };
  return { deps, bound: () => bound };
}
const io = (): TeamsIo & { replies: string[]; saved: unknown[] } => {
  const replies: string[] = [], saved: unknown[] = [];
  return { replies, saved, reply: async (_a, t) => { replies.push(t); }, saveChannel: async (...x) => { saved.push(x); }, snapshotCard: async () => ({ title: "Prod", action: "pipeline_stage:deploy:prod_gate", riskLevel: "critical", requiredApprovers: 2 }), openUrl: (id) => `https://visionxixlabs.com/x/${id}` };
};

describe("Teams identity", () => {
  it("reads the Microsoft tenant and Entra user, and refuses inconsistent or non-Teams activities", () => {
    expect(teamsActor(act())).toEqual({ provider: "teams", externalTenantId: TENANT, externalUserId: USER });
    expect(teamsActor(act({ channelId: "webchat" }))).toBeNull();
    expect(teamsActor(act({ channelData: { tenant: { id: "99999999-2222-3333-4444-555555555555" } } }))).toBeNull();
    expect(teamsActor(act({ from: { id: "x" } }))).toBeNull();
  });
  it("strips bot mentions from commands", () => {
    expect(commandText("<at>V19</at> link ABCDE-FGH23")).toBe("link ABCDE-FGH23");
  });
});

describe("Teams tenant binding", () => {
  it("the first owner or admin link binds the tenant; later links must match it", async () => {
    const { deps, bound } = teamsDeps("owner");
    const a = await createLinkCode(deps, { organizationId: "org1", userId: "u1", provider: "teams" });
    expect(await consumeLinkCode(deps, { provider: "teams", externalTenantId: TENANT, externalUserId: USER }, a.code)).toBe("linked");
    expect(bound()).toBe(TENANT);
    const b = await createLinkCode(deps, { organizationId: "org1", userId: "u2", provider: "teams" });
    expect(await consumeLinkCode(deps, { provider: "teams", externalTenantId: "99999999-2222-3333-4444-555555555555", externalUserId: "x" }, b.code)).toBe("wrong_workspace");
  });
  it("an operator cannot be the first to link", async () => {
    const { deps, bound } = teamsDeps("operator");
    const a = await createLinkCode(deps, { organizationId: "org1", userId: "u1", provider: "teams" });
    expect(await consumeLinkCode(deps, { provider: "teams", externalTenantId: TENANT, externalUserId: USER }, a.code)).toBe("needs_admin_first");
    expect(bound()).toBeNull();
  });
  it("Slack is never bound by a link", async () => {
    const { deps } = teamsDeps("owner");
    deps.bindTenant = async (_o, p) => (p === "teams" ? TENANT : "");
    const a = await createLinkCode(deps, { organizationId: "org1", userId: "u1", provider: "slack" });
    expect(await consumeLinkCode(deps, { provider: "slack", externalTenantId: "T1", externalUserId: "U1" }, a.code)).toBe("wrong_workspace");
  });
});

describe("Teams bot", () => {
  it("links, then an owner chooses the channel", async () => {
    const { deps } = teamsDeps("owner"), o = io();
    const { code } = await createLinkCode(deps, { organizationId: "org1", userId: "u1", provider: "teams" });
    await handleTeamsMessage(act({ text: `<at>V19</at> link ${code}` }), deps, o);
    await handleTeamsMessage(act({ text: "post approvals here" }), deps, o);
    expect(o.replies[0]).toMatch(/^Linked/);
    expect(o.replies[1]).toMatch(/posted in this channel/);
    expect(o.saved).toEqual([["org1", "u1", "19:chan@thread.tacv2", SERVICE]]);
  });
  it("refuses channel choice from an operator", async () => {
    const t = teamsDeps("owner"), o = io();
    const { code } = await createLinkCode(t.deps, { organizationId: "org1", userId: "u1", provider: "teams" });
    await handleTeamsMessage(act({ text: `link ${code}` }), t.deps, o);
    t.deps.memberRole = async () => "operator";
    await handleTeamsMessage(act({ text: "post approvals here" }), t.deps, o);
    expect(o.replies[1]).toMatch(/Only a V19 workspace owner or admin/);
    expect(o.saved).toEqual([]);
  });
  it("records a card vote and returns the updated card without buttons", async () => {
    const t = teamsDeps("owner"), o = io();
    const { code } = await createLinkCode(t.deps, { organizationId: "org1", userId: "u1", provider: "teams" });
    await handleTeamsMessage(act({ text: `link ${code}` }), t.deps, o);
    const r = await handleTeamsInvoke(act({ type: "invoke", name: "adaptiveCard/action", value: { action: { type: "Action.Execute", verb: TEAMS_APPROVE, data: { approvalRequestId: "apr_1" } } } }), t.deps, o);
    expect(r.type).toBe("application/vnd.microsoft.card.adaptive");
    expect(JSON.stringify(r.value)).toContain("1 of 2 approvals");
    expect(JSON.stringify(r.value)).not.toContain("Action.Execute");
    expect(t.deps.vote).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", decision: "approved", via: "teams" }));
  });
  it("answers an unlinked press with a message, not a vote", async () => {
    const t = teamsDeps("owner"), o = io();
    const r = await handleTeamsInvoke(act({ type: "invoke", name: "adaptiveCard/action", value: { action: { type: "Action.Execute", verb: TEAMS_APPROVE, data: { approvalRequestId: "apr_1" } } } }), t.deps, o);
    expect(r).toMatchObject({ type: "application/vnd.microsoft.activity.message" });
    expect(t.deps.vote).not.toHaveBeenCalled();
  });
  it("card offers buttons for deploy gates and only Review in V19 for coding changes", () => {
    expect(JSON.stringify(teamsApprovalCard({ approvalRequestId: "a", title: "t", action: "pipeline_stage:deploy:g", riskLevel: "high", requiredApprovers: 2, openUrl: "https://x" }))).toContain(TEAMS_APPROVE);
    expect(JSON.stringify(teamsApprovalCard({ approvalRequestId: "a", title: "t", action: "pipeline_stage:ai_coding:code_gate:d", riskLevel: "high", requiredApprovers: 2, openUrl: "https://x" }))).not.toContain(TEAMS_APPROVE);
  });
});
