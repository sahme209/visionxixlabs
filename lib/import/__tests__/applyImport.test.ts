import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ create: vi.fn(), approvals: vi.fn(), importRow: vi.fn(async () => ({})), first: vi.fn(async () => null) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { platformImport: { create: m.importRow, findFirst: m.first } } }));
vi.mock("@/lib/releaseops/environmentCreateResponder", () => ({ buildEnvironmentCreateResponse: m.create }));
vi.mock("@/lib/releaseops/setEnvironmentApprovals", () => ({ setEnvironmentApprovals: m.approvals }));

const OCTOPUS = JSON.stringify({ Environments: [{ Id: "e1", Name: "Production" }, { Id: "e2", Name: "Staging" }], Steps: [{ Name: "D", Actions: [{ Name: "D", ActionType: "Octopus.Script", Environments: ["e1", "e2"] }] }] });

beforeEach(() => {
  vi.clearAllMocks();
  m.create.mockImplementation(async (_repo: unknown, input: { slug: string }) => ({ body: { ok: true, data: { id: `id-${input.slug}`, created: true } } }));
});

it("reports an approval rule that could not be saved instead of hiding it", async () => {
  m.approvals.mockRejectedValue(new Error("db down"));
  const { applyImport } = await import("../applyImport");
  const result = await applyImport({ organizationId: "org", actorId: "u", source: "octopus", text: OCTOPUS });
  expect(result.created).toEqual(["production", "staging"]);
  expect(result.approvalsSet).toEqual([]);
  expect(result.approvalsFailed).toEqual(["production"]);
});

it("gives an imported production environment an approval even when the source had none", async () => {
  m.approvals.mockResolvedValue(undefined);
  const { applyImport } = await import("../applyImport");
  const result = await applyImport({ organizationId: "org", actorId: "u", source: "octopus", text: OCTOPUS });
  expect(result.approvalsSet).toEqual(["production"]);
  expect(m.approvals).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ environmentId: "id-production", level: 1 }));
});
