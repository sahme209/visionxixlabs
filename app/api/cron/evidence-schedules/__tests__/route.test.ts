// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ secret: "s3cret" as string | undefined, runDue: vi.fn() }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: m.secret }) }));
vi.mock("@/lib/compliance/evidenceScheduleServer", () => ({ evidenceSchedules: { runDue: m.runDue } }));
import { GET } from "../route";

const call = (auth?: string) => GET(new NextRequest("http://localhost/api/cron/evidence-schedules", { headers: auth ? { authorization: auth } : {} }));
beforeEach(() => { vi.clearAllMocks(); m.secret = "s3cret"; m.runDue.mockResolvedValue({ due: 2, delivered: 1, failed: 1 }); });

it("runs every due schedule", async () => {
  const body = await (await call("Bearer s3cret")).json();
  expect(body).toMatchObject({ ok: true, due: 2, delivered: 1, failed: 1 });
  expect(m.runDue).toHaveBeenCalledOnce();
});
it("needs the cron secret", async () => {
  expect((await call("Bearer nope")).status).toBe(401);
  m.secret = undefined;
  expect((await call("Bearer s3cret")).status).toBe(503);
  expect(m.runDue).not.toHaveBeenCalled();
});
it("answers 503 when the run fails", async () => {
  m.runDue.mockRejectedValueOnce(new Error("db down"));
  const res = await call("Bearer s3cret");
  expect(res.status).toBe(503);
  expect(await res.json()).toMatchObject({ ok: false, reason: "evidence_schedules_unavailable" });
});
