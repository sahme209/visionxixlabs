// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ secret: "s3cret" as string | undefined, runDue: vi.fn(), reviewsRunDue: vi.fn(), keysRunDue: vi.fn() }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: m.secret }) }));
vi.mock("@/lib/compliance/evidenceScheduleServer", () => ({ evidenceSchedules: { runDue: m.runDue } }));
vi.mock("@/lib/iam/accessGovernanceServer", () => ({ accessReviewSchedules: { runDue: m.reviewsRunDue } }));
vi.mock("@/lib/security/apiKeyExpiryNoticesServer", () => ({ apiKeyExpiryNotices: { runDue: m.keysRunDue } }));
import { GET } from "../route";

const call = (auth?: string) => GET(new NextRequest("http://localhost/api/cron/evidence-schedules", { headers: auth ? { authorization: auth } : {} }));
beforeEach(() => {
  vi.clearAllMocks(); m.secret = "s3cret";
  m.runDue.mockResolvedValue({ due: 2, delivered: 1, failed: 1 });
  m.reviewsRunDue.mockResolvedValue({ opened: 1, skipped: 0, failed: 0, reminded: 2 });
  m.keysRunDue.mockResolvedValue({ due: 1, claimed: 1, workspacesNotified: 1 });
});

it("runs every due evidence schedule and recurring access review", async () => {
  const body = await (await call("Bearer s3cret")).json();
  expect(body).toMatchObject({ ok: true, due: 2, delivered: 1, failed: 1, accessReviews: { opened: 1, reminded: 2 }, apiKeyExpiryNotices: { claimed: 1 } });
  expect(m.runDue).toHaveBeenCalledOnce();
  expect(m.keysRunDue).toHaveBeenCalledOnce();
  expect(m.reviewsRunDue).toHaveBeenCalledOnce();
});
it("needs the cron secret", async () => {
  expect((await call("Bearer nope")).status).toBe(401);
  m.secret = undefined;
  expect((await call("Bearer s3cret")).status).toBe(503);
  expect(m.runDue).not.toHaveBeenCalled();
  expect(m.reviewsRunDue).not.toHaveBeenCalled();
});
it("answers 503 when the evidence run fails, and still runs access reviews", async () => {
  m.runDue.mockRejectedValueOnce(new Error("db down"));
  const res = await call("Bearer s3cret");
  expect(res.status).toBe(503);
  expect(await res.json()).toMatchObject({ ok: false, reason: "evidence_schedules_unavailable", accessReviews: { opened: 1 } });
  expect(m.reviewsRunDue).toHaveBeenCalledOnce();
});
it("still delivers evidence when the access review run fails", async () => {
  m.reviewsRunDue.mockRejectedValueOnce(new Error("boom"));
  const res = await call("Bearer s3cret");
  expect(res.status).toBe(503);
  expect(await res.json()).toMatchObject({ ok: false, delivered: 1, accessReviews: "unavailable" });
});
it("reports 503 when API key expiry notices fail, and still runs the rest", async () => {
  m.keysRunDue.mockRejectedValueOnce(new Error("boom"));
  const res = await call("Bearer s3cret");
  expect(res.status).toBe(503);
  expect(await res.json()).toMatchObject({ ok: false, delivered: 1, accessReviews: { opened: 1 }, apiKeyExpiryNotices: "unavailable" });
});
