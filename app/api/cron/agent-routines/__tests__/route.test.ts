// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ secret: "s3cret" as string | undefined, run: vi.fn() }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: m.secret }) }));
vi.mock("@/lib/axiom/agentRuntime/routineRunnerServer", () => ({ runDueAgentRoutines: m.run }));
import { GET } from "../route";

const call = (auth?: string) => GET(new NextRequest("http://localhost/api/cron/agent-routines", { headers: auth ? { authorization: auth } : {} }));
beforeEach(() => { vi.clearAllMocks(); m.secret = "s3cret"; m.run.mockResolvedValue({ claimed: 2, ok: 1, alerts: 1, proposals: 0, failed: 0, paused: 0 }); });

it("runs every due routine", async () => {
  expect(await (await call("Bearer s3cret")).json()).toMatchObject({ ok: true, claimed: 2, alerts: 1 });
  expect(m.run).toHaveBeenCalledOnce();
});
it("needs the cron secret", async () => {
  expect((await call("Bearer nope")).status).toBe(401);
  m.secret = undefined;
  expect((await call("Bearer s3cret")).status).toBe(503);
  expect(m.run).not.toHaveBeenCalled();
});
it("answers 503 when routines can't run", async () => {
  m.run.mockRejectedValue(new Error("no table"));
  expect((await call("Bearer s3cret")).status).toBe(503);
});
