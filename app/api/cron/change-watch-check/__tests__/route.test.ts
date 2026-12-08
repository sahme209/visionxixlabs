// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ run: vi.fn(async () => ({ watched: 3, silent: 1, announced: 1 })), drift: vi.fn(async () => ({ checked: 2, missing: 0, flagged: 0, unknown: 0, deferred: 0 })), secret: "s" as string | null }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: m.secret }) }));
vi.mock("@/lib/changes/watchSilenceCheck", () => ({ checkSilentWatches: m.run }));
vi.mock("@/lib/governance/protectionDriftCheck", () => ({ checkProtectionDrift: m.drift }));
import { GET } from "../route";
const call = (auth?: string) => GET(new NextRequest("http://localhost/api/cron/change-watch-check", { headers: auth ? { authorization: auth } : {} }));
beforeEach(() => { vi.clearAllMocks(); m.secret = "s"; });

it("requires the cron secret and reports the run", async () => {
  expect((await call()).status).toBe(401);
  expect(m.run).not.toHaveBeenCalled();
  expect(await (await call("Bearer s")).json()).toMatchObject({ ok: true, watched: 3, silent: 1, announced: 1 });
  // One check failing is reported; the other's result still comes back.
  m.run.mockRejectedValueOnce(new Error("db"));
  expect(await (await call("Bearer s")).json()).toMatchObject({ ok: true, watchError: "watch_check_unavailable", protection: { checked: 2 } });
  m.drift.mockRejectedValueOnce(new Error("github"));
  expect(await (await call("Bearer s")).json()).toMatchObject({ ok: true, watched: 3, protection: { error: "protection_check_unavailable" } });
  // Only both failing fails the run.
  m.run.mockRejectedValueOnce(new Error("db"));
  m.drift.mockRejectedValueOnce(new Error("github"));
  expect((await call("Bearer s")).status).toBe(503);
  m.secret = null;
  expect((await call("Bearer s")).status).toBe(503);
});
