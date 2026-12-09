import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { workspaceCustomRole: { findMany: m.findMany } } }));
import { readCustomRoleHealthFacts } from "../customRoleHealthFacts";

const members = [{ userId: "a", label: "a@x.test", role: "operator", roleLabel: "Operator", customRoleId: "r1" }];

describe("readCustomRoleHealthFacts", () => {
  beforeEach(() => { m.findMany.mockReset(); });

  it("reads the workspace's roles and keeps the members as given", async () => {
    m.findMany.mockResolvedValue([{ id: "r1", name: "No deploy", removedCapabilities: ["deploy:execute"] }]);
    expect(await readCustomRoleHealthFacts("org-1", members)).toEqual({ roles: [{ id: "r1", name: "No deploy", removed: ["deploy:execute"] }], members });
    expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org-1" } }));
  });

  it("is null when roles can't be read, so nobody is called refused", async () => {
    m.findMany.mockImplementation(async () => { throw new Error("SIMULATED outage"); });
    expect(await readCustomRoleHealthFacts("org-1", members)).toBeNull();
  });
});
