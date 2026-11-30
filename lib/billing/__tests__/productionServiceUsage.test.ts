import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ envs: vi.fn(), member: vi.fn(), groupBy: vi.fn(), firstImport: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findMany: m.envs }, orgMembership: { findFirst: m.member }, deploymentExecution: { groupBy: m.groupBy }, platformImport: { findFirst: m.firstImport } } }));
import { readProductionServiceUsage } from "../productionServiceUsage";

beforeEach(() => { vi.clearAllMocks(); m.member.mockResolvedValue({ createdAt: new Date("2026-10-01T00:00:00Z") }); m.firstImport.mockResolvedValue(null); });

describe("production service count", () => {
  it("counts distinct repositories dispatched to prod-tier environments in the month", async () => {
    m.envs.mockResolvedValue([{ id: "env_prod" }]);
    m.groupBy.mockResolvedValue(Array.from({ length: 30 }, (_, i) => ({ repositoryFullName: `acme/svc-${i}` })));
    const u = await readProductionServiceUsage("ws_a", "2026-11");
    expect(m.groupBy).toHaveBeenCalledWith({ by: ["repositoryFullName"], where: { organizationId: "ws_a", environmentId: { in: ["env_prod"] }, createdAt: { gte: new Date("2026-11-01T00:00:00Z"), lt: new Date("2026-12-01T00:00:00Z") }, NOT: { status: "reserved" } } });
    expect(u).toMatchObject({ services: 30, freeServices: 25, chargedCents: 0, reason: "before_charging_starts", listCents: 5 * 1500 });
  });
  it("is zero without production environments", async () => {
    m.envs.mockResolvedValue([]);
    expect(await readProductionServiceUsage("ws_a", "2026-11")).toMatchObject({ services: 0, reason: "within_free" });
    expect(m.groupBy).not.toHaveBeenCalled();
  });
  it("waives charges for 6 months after the first Harness or Octopus import", async () => {
    m.envs.mockResolvedValue([{ id: "env_prod" }]);
    m.groupBy.mockResolvedValue(Array.from({ length: 40 }, (_, i) => ({ repositoryFullName: `acme/svc-${i}` })));
    m.firstImport.mockResolvedValue({ createdAt: new Date("2027-05-10T00:00:00Z") });
    expect(await readProductionServiceUsage("ws_a", "2027-08")).toMatchObject({ reason: "import_grace", chargedCents: 0 });
    expect(m.firstImport).toHaveBeenCalledWith({ where: { organizationId: "ws_a", qualifiesForGrace: true }, orderBy: { createdAt: "asc" }, select: { createdAt: true } });
    // Imported before charging starts: the 6 months run from 1 July 2027.
    expect(await readProductionServiceUsage("ws_a", "2027-12")).toMatchObject({ reason: "import_grace" });
    expect(await readProductionServiceUsage("ws_a", "2028-01")).toMatchObject({ reason: "charged" });
  });
});
