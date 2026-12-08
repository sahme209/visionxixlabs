// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ groupBy: vi.fn(), tick: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { connectorSetupSession: { groupBy: m.groupBy } } }));
vi.mock("@/lib/alerts/connectorSetupToAlertCron", () => ({ tickConnectorSetupToAlertEscalation: m.tick }));
vi.mock("@/lib/connectors/setupDigestResponder", () => ({ isMissingTable: () => false }));
import { GET } from "../route";

const call = () => GET(new NextRequest("https://visionxixlabs.com/api/cron/alert-escalation-tick", { headers: { authorization: "Bearer cron-test" } }));
const summary = { inspected: 1, fired: 1, cleared: 0, noop: 0, errored: 0 };

beforeEach(() => { vi.clearAllMocks(); process.env.CRON_SECRET = "cron-test"; });

describe("alert-escalation-tick cron", () => {
  it("keeps going when one workspace fails", async () => {
    m.groupBy.mockResolvedValue([{ organizationId: "a" }, { organizationId: "b" }, { organizationId: "c" }]);
    m.tick.mockImplementation(async (_c: unknown, _a: unknown, org: string) => {
      if (org === "b") throw new Error("db hiccup");
      return { summary };
    });
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ orgsInspected: 3, orgsFailed: 1, orgsDeferred: 0, totalFired: 2 });
    expect(m.tick).toHaveBeenCalledTimes(3);
  });
});
