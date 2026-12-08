// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { addOnPurchase: { findMany: m.findMany } } }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: vi.fn() }));
vi.mock("@/lib/supportAgent/tools.server", () => ({ sendSupportEmail: vi.fn() }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: vi.fn() }));
import { runSealedArchive, SEALED_ARCHIVE_RUN_BUDGET_MS } from "../sealedArchiveStore";

const now = new Date("2026-12-08T07:00:00Z");
beforeEach(() => { m.findMany.mockReset(); });

it("round 41: a workspace whose status can't be read is counted and the run goes on", async () => {
  m.findMany.mockImplementation(async (args: { where: { organizationId?: string }; distinct?: unknown }) => {
    if (args.distinct) return [{ organizationId: "bad" }, { organizationId: "good" }];
    if (args.where.organizationId === "bad") throw new Error("db down");
    return []; // no paid year: not active, nothing to archive
  });
  const r = await runSealedArchive(null, now);
  expect(r).toMatchObject({ failed: 1, workspaces: 0, deferred: 0 });
  expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: "good" }) }));
});

it("round 41: stops starting workspaces once its time budget is spent and reports the rest as deferred", async () => {
  m.findMany.mockImplementation(async (args: { distinct?: unknown }) => (args.distinct ? Array.from({ length: 6 }, (_, i) => ({ organizationId: `w${i}` })) : []));
  let t = 0;
  const clock = () => { t += SEALED_ARCHIVE_RUN_BUDGET_MS / 3; return t; };
  const r = await runSealedArchive(null, now, clock);
  expect(r.deferred).toBeGreaterThan(0);
  expect(r.deferred).toBeLessThan(6);
  expect(r.failed).toBe(0);
});
