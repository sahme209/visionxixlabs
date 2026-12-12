import { describe, it, expect, vi, beforeEach } from "vitest";

// Synthetic rows only: no secret value exists in this file.
vi.mock("server-only", () => ({}));
const db = {
  releaseSecret: { findFirst: vi.fn(), update: vi.fn(), count: vi.fn() },
  secretVersion: { findFirst: vi.fn() },
  environment: { findMany: vi.fn() },
  secretChangeRequest: { findMany: vi.fn(), create: vi.fn() },
};
vi.mock("@/lib/db", () => ({ prisma: db }));
const appendAuditEvent = vi.fn();
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent }));
vi.mock("@/lib/changes/changeIntake", () => ({ recordOutcome: vi.fn(), submitChange: vi.fn() }));
vi.mock("resend", () => ({ Resend: vi.fn() }));

const { markSecretLeaked, requestSecretChange } = await import("../secretsStore");
const admin = { organizationId: "org_1", userId: "u_1", canManage: true };
const now = new Date("2026-12-12T10:00:00Z");

describe("markSecretLeaked", () => {
  beforeEach(() => {
    for (const model of Object.values(db)) for (const fn of Object.values(model)) (fn as ReturnType<typeof vi.fn>).mockReset();
    appendAuditEvent.mockReset();
    db.releaseSecret.update.mockResolvedValue({});
  });

  it("is for owners and admins, and needs a note", async () => {
    expect(await markSecretLeaked({ ...admin, canManage: false }, { id: "s1", note: "Pasted into a public issue" }, now)).toMatchObject({ ok: false, status: 403 });
    expect(await markSecretLeaked(admin, { id: "s1", note: "oops" }, now)).toMatchObject({ ok: false, status: 422, error: "leak_note_required" });
    expect(db.releaseSecret.update).not.toHaveBeenCalled();
  });

  it("marks the current version and every earlier one, and audits who and why", async () => {
    db.releaseSecret.findFirst.mockResolvedValue({ id: "s1", name: "db_password", version: 4, leakedVersion: null });
    const r = await markSecretLeaked(admin, { id: "s1", note: "Pasted into a public issue" }, now);
    expect(r).toEqual({ ok: true, value: { id: "s1", leakedVersion: 4 } });
    expect(db.releaseSecret.findFirst.mock.calls[0]![0].where).toEqual({ id: "s1", organizationId: "org_1" });
    expect(db.releaseSecret.update.mock.calls[0]![0].data).toEqual({ leakedVersion: 4, leakedAt: now, leakedByUserId: "u_1", leakedNote: "Pasted into a public issue" });
    expect(appendAuditEvent.mock.calls[0]![1]).toMatchObject({ kind: "secret.marked_leaked", subjectId: "db_password", actorUserId: "u_1" });
  });

  it("takes a mark back only when there is one", async () => {
    db.releaseSecret.findFirst.mockResolvedValue({ id: "s1", name: "db_password", version: 4, leakedVersion: null });
    expect(await markSecretLeaked(admin, { id: "s1", clear: true }, now)).toMatchObject({ ok: false, status: 409, error: "not_marked_leaked" });
    db.releaseSecret.findFirst.mockResolvedValue({ id: "s1", name: "db_password", version: 5, leakedVersion: 4 });
    expect(await markSecretLeaked(admin, { id: "s1", clear: true }, now)).toEqual({ ok: true, value: { id: "s1", leakedVersion: null } });
    expect(db.releaseSecret.update.mock.calls[0]![0].data).toEqual({ leakedVersion: null, leakedAt: null, leakedByUserId: null, leakedNote: "" });
    expect(appendAuditEvent.mock.calls[0]![1]).toMatchObject({ kind: "secret.leak_cleared" });
  });

  it("refuses to restore a version that was marked as leaked", async () => {
    db.environment.findMany.mockResolvedValue([]);
    db.releaseSecret.findFirst.mockResolvedValue({ id: "s1", version: 5, fingerprint: "fp_5", leakedVersion: 4 });
    db.secretVersion.findFirst.mockResolvedValue({ fingerprint: "fp_4", ciphertext: "kept" });
    const r = await requestSecretChange(admin, { action: "rollback", name: "db_password", rollbackToVersion: 4, reason: "New password broke logins" }, now);
    expect(r).toMatchObject({ ok: false, status: 409, error: "version_leaked" });
    expect(db.secretChangeRequest.create).not.toHaveBeenCalled();
  });
});
