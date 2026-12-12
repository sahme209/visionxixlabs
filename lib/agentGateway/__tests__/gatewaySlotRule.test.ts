/** Deploy calendar round 5: an approved deploy on the Agent gateway waits for a booked slot that covers it. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ findFirst: vi.fn(), envFind: vi.fn(async () => null as unknown) }));
vi.mock("@/lib/db", () => ({ prisma: { agentGatewayRequest: { findFirst: db.findFirst }, environment: { findFirst: db.envFind, findMany: vi.fn(async () => []) } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn() }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({ requiredApprovalsFor: vi.fn(async () => 0) }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: vi.fn() }));
vi.mock("@/lib/guard/guardServer", () => ({ guardReport: vi.fn(async () => null) }));
const cal = vi.hoisted(() => ({ gate: vi.fn(), owner: vi.fn() }));
vi.mock("@/lib/deployCalendar/calendarStore", () => ({ runSlotGate: cal.gate, gatewayTargetRepository: (t: string) => (/^[\w.-]+\/[\w.-]+(@|$)/.test(t) ? t.split("@")[0] : undefined) }));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: cal.owner }));
import { getGatewayRequest } from "../gatewayService";

const caller = { organizationId: "org", apiKeyId: "key" };
const t = Date.now();
const row = (over: Record<string, unknown> = {}) => ({ id: "r1", organizationId: "org", apiKeyId: "key", agentName: "release-bot", actionKind: "deploy", environmentId: "env-prod", environment: "production", target: "acme/web@v2", summary: "Ship v2", riskLevel: "high", policyDecision: "require_approval", policyReasons: [], actionDigest: "d", status: "approved", decidedByUserId: "u_approver", firstApproverUserId: "u_first", decidedAt: new Date(t - 60_000), decisionNote: null, outcome: null, outcomeDetail: null, outcomeAt: null, expiresAt: new Date(t + 3_600_000), createdAt: new Date(t - 120_000), updatedAt: new Date(t), ...over });
const HELD = { ok: false as const, error: "deploy_slot_required" as const, message: "Production takes deploys only in a booked slot, and none that covers this is open now." };

beforeEach(() => { vi.clearAllMocks(); db.envFind.mockResolvedValue({ id: "env-prod", organizationId: "org", slug: "prod", name: "Production", tier: "prod", tags: ["slot-gate:on"], changeWindowRuleJson: null }); });

describe("the slot rule on the Agent gateway", () => {
  it("lets an approved deploy go when a slot covers it, asked with the repository and the approvers", async () => {
    db.findFirst.mockResolvedValueOnce(row());
    cal.gate.mockResolvedValueOnce({ ok: true, slotId: "s1" });
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: true });
    expect(cal.gate).toHaveBeenCalledTimes(1);
    expect(cal.gate).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org", environmentId: "env-prod", repositoryFullName: "acme/web", personIds: ["u_approver", "u_first"], what: "This deploy" }));
    expect(cal.owner).not.toHaveBeenCalled();
  });

  it("holds it with the reason when no slot covers it, after also trying the key owner's slot", async () => {
    db.findFirst.mockResolvedValueOnce(row());
    cal.gate.mockResolvedValue(HELD);
    cal.owner.mockResolvedValueOnce({ userId: "u_owner", role: "admin" });
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: false, reason: "deploy_slot_holds", slot: { message: HELD.message } });
    expect(cal.gate).toHaveBeenLastCalledWith(expect.objectContaining({ personIds: ["u_owner"] }));
  });

  it("goes in the key owner's own slot (the person a pipeline books as)", async () => {
    db.findFirst.mockResolvedValueOnce(row());
    cal.gate.mockResolvedValueOnce(HELD).mockResolvedValueOnce({ ok: true, slotId: "s_owner" });
    cal.owner.mockResolvedValueOnce({ userId: "u_owner", role: "admin" });
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: true });
  });

  it("holds when the calendar can't be read, without asking for the owner", async () => {
    db.findFirst.mockResolvedValueOnce(row());
    cal.gate.mockResolvedValueOnce({ ok: false, error: "deploy_slots_unavailable", message: "V19 couldn't read the deploy calendar to check for a booked slot. This deploy waits until it can." });
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: false, reason: "deploy_slot_holds" });
    expect(cal.owner).not.toHaveBeenCalled();
  });

  it("never asks for anything but a deploy, a request with no named environment, or one not yet approved", async () => {
    db.findFirst.mockResolvedValueOnce(row({ actionKind: "flag_change" }));
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: true });
    db.findFirst.mockResolvedValueOnce(row({ environmentId: null, environment: "staging" }));
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: true });
    db.findFirst.mockResolvedValueOnce(row({ status: "pending", decidedByUserId: null }));
    expect(await getGatewayRequest(caller, "r1")).toMatchObject({ mayProceed: false, reason: "awaiting_approval" });
    expect(cal.gate).not.toHaveBeenCalled();
  });
});
