import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
const db = {
  secretChangeRequest: { findMany: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
  releaseSecret: { findMany: vi.fn(), updateMany: vi.fn() },
  secretVersion: { updateMany: vi.fn() },
};
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn() }));
vi.mock("@/lib/changes/changeIntake", () => ({ recordOutcome: vi.fn(), submitChange: vi.fn() }));
vi.mock("resend", () => ({ Resend: vi.fn() }));

const { tickSecrets } = await import("../secretsStore");

describe("tickSecrets keeps its parts apart", () => {
  beforeEach(() => {
    for (const model of Object.values(db)) for (const fn of Object.values(model)) (fn as ReturnType<typeof vi.fn>).mockReset();
    db.secretChangeRequest.findMany.mockResolvedValue([]);
    db.secretChangeRequest.updateMany.mockResolvedValue({ count: 0 });
    db.releaseSecret.findMany.mockResolvedValue([]);
    db.secretVersion.updateMany.mockResolvedValue({ count: 3 });
  });

  it("still drops old values when the open-request and reminder reads fail", async () => {
    db.secretChangeRequest.findMany.mockRejectedValue(new Error("db"));
    db.releaseSecret.findMany.mockRejectedValue(new Error("db"));
    const r = await tickSecrets(new Date("2026-12-08T00:00:00Z"));
    expect(r.purged).toBe(3);
    expect(db.secretVersion.updateMany).toHaveBeenCalledTimes(1);
  });

  it("still reads reminders when dropping old values fails", async () => {
    db.secretVersion.updateMany.mockRejectedValue(new Error("db"));
    const r = await tickSecrets(new Date("2026-12-08T00:00:00Z"));
    expect(r).toEqual({ advanced: 0, reminded: 0, purged: 0, failed: 0 });
    expect(db.releaseSecret.findMany).toHaveBeenCalledTimes(1);
  });

  it("reports the run as failed only when every part failed", async () => {
    db.secretChangeRequest.findMany.mockRejectedValue(new Error("db"));
    db.releaseSecret.findMany.mockRejectedValue(new Error("db"));
    db.secretVersion.updateMany.mockRejectedValue(new Error("db"));
    await expect(tickSecrets(new Date())).rejects.toThrow("secrets_tick_failed");
  });
});
