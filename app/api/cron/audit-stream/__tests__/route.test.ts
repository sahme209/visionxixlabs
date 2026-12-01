// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ run: vi.fn(async () => ({ streams: 1, delivered: 5, failed: 0, skipped: 0 })), secret: "s" as string | null }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: m.secret }) }));
vi.mock("@/lib/audit/auditStreamDeliver", () => ({ deliverAuditStreams: m.run }));
import { GET } from "../route";
const call = (auth?: string) => GET(new NextRequest("http://localhost/api/cron/audit-stream", { headers: auth ? { authorization: auth } : {} }));
beforeEach(() => { vi.clearAllMocks(); m.secret = "s"; });

it("requires the cron secret and reports the run", async () => {
  expect((await call()).status).toBe(401);
  expect(m.run).not.toHaveBeenCalled();
  const res = await call("Bearer s");
  expect(await res.json()).toMatchObject({ ok: true, delivered: 5 });
  m.secret = null;
  expect((await call("Bearer s")).status).toBe(503);
});
