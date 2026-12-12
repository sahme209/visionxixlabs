import { beforeEach, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({ createEnvironment: vi.fn(), setEnvironmentApprovals: vi.fn(), applyRecommendedProductionRules: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: client }));
import { createStarterEnvironments } from "../../../desktop/src/components/home/SetupChecklist";

beforeEach(() => { client.createEnvironment.mockReset(); client.setEnvironmentApprovals.mockReset(); client.applyRecommendedProductionRules.mockReset().mockResolvedValue({ ok: true, data: { created: 0, promotesFrom: "Staging", reason: "no_repository" } }); });

it("creates Staging then Production, gives Production a one-approver rule and asks for its recommended deploy rule", async () => {
  client.createEnvironment.mockImplementation(async (e: { slug: string }) => ({ ok: true, data: { id: `env_${e.slug}` } }));
  client.setEnvironmentApprovals.mockResolvedValue({ ok: true, data: { level: 1, approversShort: 0 } });
  expect(await createStarterEnvironments()).toEqual({ ok: true });
  expect(client.createEnvironment.mock.calls.map((c) => c[0])).toEqual([{ slug: "staging", name: "Staging", tier: "stage" }, { slug: "production", name: "Production", tier: "prod" }]);
  expect(client.setEnvironmentApprovals).toHaveBeenCalledWith("env_production", 1);
  expect(client.applyRecommendedProductionRules).toHaveBeenCalledTimes(1);
});

it("stops at the first refusal and says what did not happen", async () => {
  client.createEnvironment.mockResolvedValueOnce({ ok: false, error: "forbidden" });
  const r = await createStarterEnvironments();
  expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/Nothing was changed/) });
  expect(client.createEnvironment).toHaveBeenCalledTimes(1);

  client.createEnvironment.mockImplementation(async (e: { slug: string }) => ({ ok: true, data: { id: `env_${e.slug}` } }));
  client.setEnvironmentApprovals.mockResolvedValue({ ok: false, error: "x" });
  expect(await createStarterEnvironments()).toMatchObject({ ok: false, message: expect.stringMatching(/approval rule could not be set/) });
});
