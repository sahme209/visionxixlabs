import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { deployApprovalRequest: { findMany: vi.fn(async () => { throw new Error("down"); }) }, environment: { findMany: vi.fn(async () => []) }, user: { findMany: vi.fn(async () => []) } } }));
import { parseApprovals, readApprovalWaitsFacts } from "../approvalWaitsFacts";

describe("approvalWaitsFacts", () => {
  it("keeps only well-formed approvals", () => {
    const out = parseApprovals([{ userId: "a", at: "2026-12-09T10:00:00Z" }, { userId: "", at: "2026-12-09T10:00:00Z" }, { userId: "b", at: "nope" }, null, "x"]);
    expect(out).toEqual([{ userId: "a", at: new Date("2026-12-09T10:00:00Z") }]);
    expect(parseApprovals({})).toEqual([]);
  });
  it("returns null instead of throwing when requests can't be read", async () => {
    await expect(readApprovalWaitsFacts("org")).resolves.toBeNull();
  });
});
