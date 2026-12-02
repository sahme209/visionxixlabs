// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ run: vi.fn(async () => ({ watched: 3, silent: 1, announced: 1 })), secret: "s" as string | null }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: m.secret }) }));
vi.mock("@/lib/changes/watchSilenceCheck", () => ({ checkSilentWatches: m.run }));
import { GET } from "../route";
const call = (auth?: string) => GET(new NextRequest("http://localhost/api/cron/change-watch-check", { headers: auth ? { authorization: auth } : {} }));
beforeEach(() => { vi.clearAllMocks(); m.secret = "s"; });

it("requires the cron secret and reports the run", async () => {
  expect((await call()).status).toBe(401);
  expect(m.run).not.toHaveBeenCalled();
  expect(await (await call("Bearer s")).json()).toMatchObject({ ok: true, watched: 3, silent: 1, announced: 1 });
  m.run.mockRejectedValueOnce(new Error("db"));
  expect((await call("Bearer s")).status).toBe(503);
  m.secret = null;
  expect((await call("Bearer s")).status).toBe(503);
});
