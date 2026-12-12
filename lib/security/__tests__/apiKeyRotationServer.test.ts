// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  findFirst: vi.fn(), count: vi.fn(), updateMany: vi.fn(), update: vi.fn(), gatewayUpdate: vi.fn(),
  mint: vi.fn(), unenrolled: vi.fn(), audit: vi.fn(), dispatch: vi.fn(), policy: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { apiKey: { findFirst: m.findFirst, count: m.count, updateMany: m.updateMany, update: m.update }, agentGatewayRequest: { updateMany: m.gatewayUpdate }, workspaceApiKeyPolicy: { findUnique: m.policy } } }));
vi.mock("../mintApiKeyRecord", () => ({ mintApiKeyRecord: m.mint }));
vi.mock("@/lib/governance/intelligence/enrolledRefusal", () => ({ workspaceUnenrolled: m.unenrolled }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.dispatch }));
import { rotateApiKey } from "../apiKeyRotationServer";

const DAY = 86_400_000;
const input = (overlapHours: unknown) => ({ organizationId: "org1", apiKeyId: "k1", overlapHours, actorUserId: "u1", actorEmail: "admin@example.test", surface: "cockpit" as const });
beforeEach(() => {
  vi.clearAllMocks();
  const created = new Date(Date.now() - 20 * DAY);
  m.findFirst.mockResolvedValue({ id: "k1", name: "ci-deploy", prefix: "vxlk_live_old1", env: "live", scopes: ["deploy:request"], allowedCidrs: ["203.0.113.0/24"], createdAt: created, expiresAt: new Date(created.getTime() + 30 * DAY), revokedAt: null, rotatedAt: null });
  m.count.mockResolvedValue(3); m.updateMany.mockResolvedValue({ count: 1 }); m.update.mockResolvedValue({}); m.gatewayUpdate.mockResolvedValue({ count: 0 });
  m.unenrolled.mockResolvedValue(true); m.audit.mockResolvedValue(true); m.dispatch.mockResolvedValue({}); m.policy.mockResolvedValue(null);
  m.mint.mockResolvedValue({ apiKeyId: "k2", plaintext: "vxlk_live_secret", prefix: "vxlk_live_new1", scopes: ["deploy:request"], env: "live", expiresAt: new Date(Date.now() + 30 * DAY) });
});

it("mints a same-shaped replacement and keeps the old key working for the overlap", async () => {
  const r = await rotateApiKey(input(24));
  expect(r).toMatchObject({ ok: true, apiKey: { id: "k2", plaintext: "vxlk_live_secret", allowedCidrs: ["203.0.113.0/24"] } });
  expect(m.mint).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org1", name: "ci-deploy", scopes: ["deploy:request"], env: "live", allowedCidrs: ["203.0.113.0/24"], createdBy: "admin@example.test" }));
  expect(m.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "k1", organizationId: "org1", rotatedAt: null, revokedAt: null }) }));
  expect(m.update).toHaveBeenCalledWith({ where: { id: "k1" }, data: expect.objectContaining({ replacedById: "k2", expiresAt: expect.any(Date) }) });
  expect(m.gatewayUpdate).not.toHaveBeenCalled();
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "api_key.rotated", subjectId: "k1", actorUserId: "u1" }));
  expect(m.dispatch).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "api_key.rotated", data: expect.objectContaining({ apiKeyId: "k1", newApiKeyId: "k2" }) }));
  expect(JSON.stringify(m.dispatch.mock.calls)).not.toContain("secret");
});
it("revokes the old key at once with no overlap and cancels its unstarted requests", async () => {
  m.unenrolled.mockResolvedValue(false);
  expect(await rotateApiKey(input(0))).toMatchObject({ ok: true });
  expect(m.update).toHaveBeenCalledWith({ where: { id: "k1" }, data: expect.objectContaining({ replacedById: "k2", revokedAt: expect.any(Date), revokedReason: "rotated" }) });
  expect(m.gatewayUpdate).toHaveBeenCalledOnce();
  expect(m.count).not.toHaveBeenCalled();
});
it("refuses an overlap when it would exceed the key limit or while enrolled in Governance", async () => {
  m.count.mockResolvedValueOnce(20);
  expect(await rotateApiKey(input(24))).toMatchObject({ ok: false, error: "too_many_keys", status: 409 });
  m.unenrolled.mockResolvedValueOnce(false);
  expect(await rotateApiKey(input(168))).toMatchObject({ ok: false, error: "governance_enrolled_credential_increase" });
  expect(m.mint).not.toHaveBeenCalled();
});
it("never rotates twice or another workspace's key", async () => {
  m.updateMany.mockResolvedValueOnce({ count: 0 });
  expect(await rotateApiKey(input(24))).toMatchObject({ ok: false, error: "key_already_rotated" });
  m.findFirst.mockResolvedValueOnce(null);
  expect(await rotateApiKey(input(24))).toMatchObject({ ok: false, error: "not_found", status: 404 });
  expect(m.mint).not.toHaveBeenCalled();
});
it("undoes the claim when the replacement can't be minted", async () => {
  m.mint.mockRejectedValueOnce(new Error("db"));
  expect(await rotateApiKey(input(24))).toMatchObject({ ok: false, error: "api_keys_unavailable", status: 503 });
  expect(m.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { rotatedAt: null } }));
  expect(m.update).not.toHaveBeenCalled();
  expect(m.dispatch).not.toHaveBeenCalled();
});
it("narrows the replacement to the asked permissions and records what it dropped", async () => {
  m.findFirst.mockResolvedValueOnce({ id: "k1", name: "ci-deploy", prefix: "vxlk_live_old1", env: "live", scopes: ["deploy:*", "audit:read"], allowedCidrs: [], createdAt: new Date(Date.now() - 20 * DAY), expiresAt: new Date(Date.now() + 10 * DAY), revokedAt: null, rotatedAt: null });
  expect(await rotateApiKey({ ...input(24), scopes: ["deploy:request"] })).toMatchObject({ ok: true });
  expect(m.mint).toHaveBeenCalledWith(expect.objectContaining({ scopes: ["deploy:request"] }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ summary: expect.stringContaining("no longer has deploy:*, audit:read") }));
  expect(m.dispatch).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ removedScopes: ["deploy:*", "audit:read"] }) }));
});
it("never widens a key on rotation", async () => {
  for (const scopes of [["governance:request"], ["*"], ["deploy:*"], [], "deploy:request", ["deploy:request", "nonsense"]]) {
    expect(await rotateApiKey({ ...input(24), scopes })).toMatchObject({ ok: false, error: "scopes_not_narrower", status: 400 });
  }
  expect(m.updateMany).not.toHaveBeenCalled();
  expect(m.mint).not.toHaveBeenCalled();
});

it("keeps the replacement within the workspace's own key policy", async () => {
  m.policy.mockResolvedValue({ maxDays: 7, requireCidrsLive: false });
  expect(await rotateApiKey(input(24))).toMatchObject({ ok: true });
  const expiresAt = (m.mint.mock.calls[0]![0] as { expiresAt: Date }).expiresAt.getTime();
  expect(expiresAt).toBeLessThanOrEqual(Date.now() + 7 * DAY + 1000);
  expect(expiresAt).toBeGreaterThan(Date.now() + 7 * DAY - 60_000);
});
it("changes nothing when the key policy can't be read", async () => {
  m.policy.mockRejectedValue(new Error("db down"));
  expect(await rotateApiKey(input(24))).toMatchObject({ ok: false, error: "api_key_policy_unavailable", status: 503 });
  expect(m.updateMany).not.toHaveBeenCalled();
  expect(m.mint).not.toHaveBeenCalled();
});
