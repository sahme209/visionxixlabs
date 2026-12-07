// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  list: vi.fn(async (): Promise<unknown[]> => []),
  update: vi.fn(async (_args?: unknown) => ({})),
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

it("probes endpoints a batch at a time, never more than the concurrency limit", async () => {
  const { CERT_PROBE_CONCURRENCY } = await import("../certificateCheck");
  m.list.mockResolvedValueOnce(Array.from({ length: 25 }, (_, i) => ({ ...base, id: `c${i}`, name: `n${i}`, source: "endpoint", host: `h${i}.example.com`, port: 443, notAfter: new Date(now.getTime() + 90 * DAY) })));
  let running = 0, peak = 0;
  const probe = vi.fn(async () => { running++; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 1)); running--; return { ok: false as const, error: "timeout" }; });
  const r = await checkCertificates(now, probe);
  expect(r).toEqual({ checked: 25, probed: 25, probeFailures: 25, announced: 0 });
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(CERT_PROBE_CONCURRENCY);
});

it("stops starting probes once the budget is spent, but still announces every certificate", async () => {
  const { CERT_PROBE_BUDGET_MS, CERT_PROBE_CONCURRENCY } = await import("../certificateCheck");
  const endpoints = Array.from({ length: 15 }, (_, i) => ({ ...base, id: `e${i}`, name: `e${i}`, source: "endpoint", host: `h${i}.example.com`, port: 443, notAfter: new Date(now.getTime() + 90 * DAY) }));
  const uploaded = { ...base, id: "u1", name: "uploaded", source: "uploaded", notAfter: new Date(now.getTime() + 5 * DAY) };
  m.list.mockResolvedValueOnce([...endpoints, uploaded]);
  let t = 0;
  const probe = vi.fn(async () => { t += CERT_PROBE_BUDGET_MS + 1; return { ok: false as const, error: "timeout" }; });
  const r = await checkCertificates(now, probe, () => t);
  expect(r).toEqual({ checked: 16, probed: CERT_PROBE_CONCURRENCY, probeFailures: CERT_PROBE_CONCURRENCY, announced: 1 });
  // Endpoints not probed keep their last check time, so they come first next run.
  expect(m.update).not.toHaveBeenCalledWith({ where: { id: "e14" }, data: expect.anything() });
  expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "certificate.expiring", data: expect.objectContaining({ name: "uploaded" }) }));
});

it("keeps checking the others when one certificate's write fails", async () => {
  m.list.mockResolvedValueOnce([
    { ...base, id: "bad", name: "bad", source: "uploaded", notAfter: new Date(now.getTime() + 5 * DAY) },
    { ...base, id: "good", name: "good", source: "uploaded", notAfter: new Date(now.getTime() + 5 * DAY) },
  ]);
  m.update.mockImplementation(async (args: unknown) => { if ((args as { where: { id: string } }).where.id === "bad") throw new Error("db"); return {}; });
  const r = await checkCertificates(now, vi.fn());
  expect(r).toEqual({ checked: 2, probed: 0, probeFailures: 0, announced: 1, errors: 1 });
  expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ name: "good" }) }));
  m.update.mockImplementation(async () => ({}));
});
