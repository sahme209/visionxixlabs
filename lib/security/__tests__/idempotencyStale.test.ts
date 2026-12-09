// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  create: vi.fn(),
  findUnique: vi.fn(),
  updateMany: vi.fn(),
  update: vi.fn(),
  deleteMany: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: { idempotencyRecord: db } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/audit/secureAudit", () => ({ record: vi.fn() }));

import { compareIdempotencyRecord, STALE_IN_FLIGHT_MS } from "../idempotency";
import { claimIdempotencySlot, releaseIdempotencySlot } from "../idempotencyStore";

const NOW = new Date("2026-12-09T10:00:00Z");
const base = { requestBodyHash: "h", responseStatus: null, responseBody: null, expiresAt: new Date(NOW.getTime() + 3_600_000) };

describe("compareIdempotencyRecord: abandoned in-flight rows", () => {
  it("a live in-flight request still answers 409", () => {
    const d = compareIdempotencyRecord({ stored: { ...base, status: "in_flight", updatedAt: new Date(NOW.getTime() - 60_000) }, currentBodyHash: "h", now: NOW });
    expect(d.kind).toBe("in_flight");
  });
  it("an in-flight row untouched past the limit is taken over, not 409 for 24 h", () => {
    const d = compareIdempotencyRecord({ stored: { ...base, status: "in_flight", updatedAt: new Date(NOW.getTime() - STALE_IN_FLIGHT_MS - 1) }, currentBodyHash: "h", now: NOW });
    expect(d.kind).toBe("expired");
  });
  it("a different body is still refused even when the row is stale", () => {
    const d = compareIdempotencyRecord({ stored: { ...base, status: "in_flight", updatedAt: new Date(0) }, currentBodyHash: "other", now: NOW });
    expect(d.kind).toBe("body_mismatch");
  });
});

describe("claimIdempotencySlot takeover", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
  });
  const stale = { id: "r1", status: "in_flight", requestBodyHash: "h", responseStatus: null, responseBody: null, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date(Date.now() - STALE_IN_FLIGHT_MS - 5_000) };

  it("takes over an abandoned row only through a compare-and-swap on updatedAt", async () => {
    db.findUnique.mockResolvedValue(stale);
    db.updateMany.mockResolvedValue({ count: 1 });
    const r = await claimIdempotencySlot({ organizationId: "o", idempotencyKey: "key-12345", routePath: "p", requestBodyHash: "h" });
    expect(r.decision.kind).toBe("no_record");
    expect(r.recordId).toBe("r1");
    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "r1", updatedAt: stale.updatedAt } }));
  });

  it("when another retry took it first, answers 409 instead of running twice", async () => {
    db.findUnique.mockResolvedValue(stale);
    db.updateMany.mockResolvedValue({ count: 0 });
    const r = await claimIdempotencySlot({ organizationId: "o", idempotencyKey: "key-12345", routePath: "p", requestBodyHash: "h" });
    expect(r.decision.kind).toBe("in_flight");
    expect(r.recordId).toBeNull();
  });

  it("release deletes only a row still in flight", async () => {
    db.deleteMany.mockResolvedValue({ count: 1 });
    await releaseIdempotencySlot("r1");
    expect(db.deleteMany).toHaveBeenCalledWith({ where: { id: "r1", status: "in_flight" } });
    db.deleteMany.mockRejectedValue(new Error("down"));
    await expect(releaseIdempotencySlot("r1")).resolves.toBeUndefined();
  });
});
