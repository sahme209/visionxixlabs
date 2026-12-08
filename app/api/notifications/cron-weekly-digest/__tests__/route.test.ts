// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ flag: vi.fn(), send: vi.fn(async () => ({ ok: true })), build: vi.fn(async () => ({ headline: "h", body: "b", windowStart: "s", windowEnd: "e", decisions: { total: 3 } })) }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: "s3cret" }) }));
vi.mock("@/lib/flags/featureFlagStore", () => ({ isFlagEnabled: m.flag }));
vi.mock("@/lib/notifications/weeklyDigestBuilder", () => ({ buildWeeklyDigest: m.build }));
vi.mock("@/lib/notifications/outboundNotificationLane", () => ({ sendOutboundNotification: m.send }));
import { POST } from "../route";

beforeEach(() => { vi.clearAllMocks(); process.env.AUTONOMY_SCHEDULER_TENANTS = "ws_a,ws_b"; });

it("round 40: a tenant whose flag can't be read is skipped and the others still get their digest", async () => {
  m.flag.mockImplementation(async ({ organizationId }: { organizationId: string }) => { if (organizationId === "ws_a") throw new Error("db down"); return true; });
  const res = await POST(new NextRequest("http://localhost/api/notifications/cron-weekly-digest", { method: "POST", headers: { authorization: "Bearer s3cret" } }));
  const body = await res.json();
  expect(res.status).toBe(200);
  const outcomes = body.data?.outcomes ?? body.outcomes;
  expect(outcomes).toEqual([
    expect.objectContaining({ tenantId: "ws_a", sent: false, reason: "flag_unreadable:notifications.weekly_digest" }),
    expect.objectContaining({ tenantId: "ws_b", sent: true, total: 3 }),
  ]);
  expect(m.send).toHaveBeenCalledTimes(1);
});
