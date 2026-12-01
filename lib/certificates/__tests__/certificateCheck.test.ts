// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  list: vi.fn(async (): Promise<unknown[]> => []),
  update: vi.fn(async () => ({})),
  audit: vi.fn(async () => true),
  webhook: vi.fn(async () => ({})),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { certificate: { findMany: m.list, update: m.update } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.webhook }));
import { checkCertificates } from "../certificateCheck";

const DAY = 86_400_000;
const now = new Date("2027-01-01T00:00:00Z");
const base = { organizationId: "o", host: null, port: null, environment: "prod", warnDays: 30, fingerprint256: "F", subject: "CN=api", alertLevel: "ok" };
beforeEach(() => vi.clearAllMocks());

it("announces an uploaded certificate entering its window once", async () => {
  m.list.mockResolvedValueOnce([{ ...base, id: "c1", name: "api", source: "uploaded", notAfter: new Date(now.getTime() + 10 * DAY) }, { ...base, id: "c2", name: "web", source: "uploaded", notAfter: new Date(now.getTime() + 10 * DAY), alertLevel: "expiring" }]);
  const probe = vi.fn();
  expect(await checkCertificates(now, probe)).toEqual({ checked: 2, probed: 0, probeFailures: 0, announced: 1 });
  expect(probe).not.toHaveBeenCalled();
  expect(m.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { alertLevel: "expiring" } });
  expect(m.webhook).toHaveBeenCalledTimes(1);
  expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "o", eventKind: "certificate.expiring", data: expect.objectContaining({ name: "api", daysLeft: 10, environment: "prod" }) }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "certificate.expiring", subjectId: "api" }));
});

it("picks up a renewed endpoint certificate without announcing, and records probe failures", async () => {
  m.list.mockResolvedValueOnce([
    { ...base, id: "c1", name: "api", source: "endpoint", host: "api.example.com", port: 443, notAfter: new Date(now.getTime() - DAY), alertLevel: "expired" },
    { ...base, id: "c2", name: "down", source: "endpoint", host: "down.example.com", port: 443, notAfter: new Date(now.getTime() - DAY) },
  ]);
  const renewed = { subject: "CN=api", issuer: "CN=ca", sans: [], serialNumber: "2", fingerprint256: "NEW", notBefore: now, notAfter: new Date(now.getTime() + 90 * DAY), chainLength: 2, chainComplete: true };
  const probe = vi.fn(async (host: string) => (host === "api.example.com" ? { ok: true as const, facts: renewed, trusted: true } : { ok: false as const, error: "timeout" }));
  const r = await checkCertificates(now, probe);
  expect(r).toEqual({ checked: 2, probed: 2, probeFailures: 1, announced: 1 });
  expect(m.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: expect.objectContaining({ fingerprint256: "NEW", trusted: true, lastError: null, alertLevel: "ok" }) });
  expect(m.update).toHaveBeenCalledWith({ where: { id: "c2" }, data: { lastCheckedAt: now, lastError: "timeout" } });
  // The unreachable endpoint's last known certificate has expired: announced.
  expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "certificate.expired", data: expect.objectContaining({ name: "down" }) }));
});
