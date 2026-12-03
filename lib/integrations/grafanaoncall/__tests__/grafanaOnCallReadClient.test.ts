import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());
const capture = (body: unknown) => { const f = vi.fn(async () => Response.json(body)); vi.stubGlobal("fetch", f); return () => f.mock.calls.map((c) => c as unknown as [string, RequestInit]); };
const dns = vi.hoisted(() => ({ lookup: vi.fn(async () => [{ address: "8.8.8.8" }]) }));
vi.mock("node:dns/promises", () => dns);
import { GrafanaOnCallReadClient, parseAlertGroups, validateOnCallApiUrl } from "../grafanaOnCallReadClient";
describe("Grafana IRM (OnCall)", () => {
  it("counts new and acknowledged alert groups only", () => {
    const r = parseAlertGroups({ count: 3, results: [{ id: "IA1", state: "new", title: "CPU" }, { id: "IA2", state: "acknowledged" }, { id: "IA3", state: "resolved" }, { id: "IA4", state: "silenced" }] });
    expect(r.map((g) => g.id)).toEqual(["IA1", "IA2"]);
  });
  it("reads alert groups with the token as the Authorization header", async () => {
    const base = await validateOnCallApiUrl("https://oncall-prod-us-central-0.grafana.net/oncall/");
    expect(base).toBe("https://oncall-prod-us-central-0.grafana.net/oncall");
    const calls = capture({ results: [] });
    await new GrafanaOnCallReadClient(base, "t".repeat(32)).listOpenAlertGroups();
    expect(calls()[0][0]).toBe("https://oncall-prod-us-central-0.grafana.net/oncall/api/v1/alert_groups/");
    expect(calls()[0][1]).toMatchObject({ headers: { authorization: "t".repeat(32) } });
  });
});
