import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { handleSlackCommand, handleSlackInteraction, isSlackResponseUrl } from "../slackHttp";
import { APPROVE_ACTION } from "../slackApprovalBlocks";
import type { ChatApprovalDeps } from "../chatApprovalService";

const base = (): ChatApprovalDeps => ({
  now: () => new Date(), connectedTenant: async () => "T1", memberRole: async () => "admin",
  findLink: async () => ({ organizationId: "org1", userId: "user1", revokedAt: null }),
  saveLink: async () => "saved", revokeLink: async () => true, storeCode: async () => {}, consumeCode: async () => null,
  snapshot: async () => ({ organizationId: "org1", action: "pipeline_stage:deploy:prod_gate", status: "pending", requiredApprovers: 2 }),
  vote: async () => ({ kind: "accepted", status: "approved", approvedCount: 2, rejectedCount: 0, requiredApprovers: 2, isTerminal: true }),
});
const RESPONSE = "https://hooks.slack.com/actions/T1/1/abc";
const payload = (p: unknown) => new URLSearchParams({ payload: JSON.stringify(p) }).toString();

describe("Slack slash command", () => {
  it("explains a bad link code and shows help", async () => {
    const r = await handleSlackCommand("team_id=T1&user_id=U1&text=link+ZZZZZ-ZZZZZ", base());
    expect((await r.json()).text).toMatch(/not valid/);
    expect((await (await handleSlackCommand("team_id=T1&user_id=U1&text=", base())).json()).text).toMatch(/\/v19 link CODE/);
  });
  it("unlinks", async () => {
    expect((await (await handleSlackCommand("team_id=T1&user_id=U1&text=unlink", base())).json()).text).toMatch(/^Unlinked/);
  });
});

describe("Slack button press", () => {
  it("records the vote and removes the buttons once the request is decided", async () => {
    const respond = vi.fn(async () => {});
    await handleSlackInteraction(payload({ type: "block_actions", team: { id: "T1" }, user: { id: "U1" }, response_url: RESPONSE, actions: [{ action_id: APPROVE_ACTION, value: "apr_1" }], message: { blocks: [{ type: "section" }, { type: "actions" }] } }), base(), respond);
    expect(respond).toHaveBeenCalledTimes(1);
    const [, msg] = respond.mock.calls[0] as unknown as [string, { replace_original: boolean; blocks: { type: string }[] }];
    expect(msg.replace_original).toBe(true);
    expect(msg.blocks.map((b) => b.type)).toEqual(["section", "context"]);
  });
  it("answers a refusal only to the person who pressed", async () => {
    const respond = vi.fn(async () => {});
    await handleSlackInteraction(payload({ type: "block_actions", team: { id: "T1" }, user: { id: "U1" }, response_url: RESPONSE, actions: [{ action_id: APPROVE_ACTION, value: "apr_1" }] }), { ...base(), findLink: async () => null }, respond);
    expect(respond.mock.calls[0]).toEqual([RESPONSE, expect.objectContaining({ response_type: "ephemeral", replace_original: false })]);
  });
  it("ignores unknown actions and responses that are not Slack's own address", async () => {
    const respond = vi.fn(async () => {});
    const vote = vi.fn();
    await handleSlackInteraction(payload({ type: "block_actions", team: { id: "T1" }, user: { id: "U1" }, response_url: "https://evil.example/actions/x", actions: [{ action_id: APPROVE_ACTION, value: "apr_1" }] }), { ...base(), vote }, respond);
    await handleSlackInteraction(payload({ type: "block_actions", team: { id: "T1" }, user: { id: "U1" }, response_url: RESPONSE, actions: [{ action_id: "other", value: "apr_1" }] }), { ...base(), vote }, respond);
    expect(respond).not.toHaveBeenCalled();
    expect(vote).not.toHaveBeenCalled();
    expect(isSlackResponseUrl("https://hooks.slack.com.evil.example/actions/x")).toBe(false);
  });
});
