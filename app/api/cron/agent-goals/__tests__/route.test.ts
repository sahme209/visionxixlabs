// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ secret: "s3cret" as string | undefined, run: vi.fn() }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: m.secret }) }));
vi.mock("@/lib/axiom/agentRuntime/goalRunnerServer", () => ({ runDueAgentGoals: m.run }));
import { GET } from "../route";

const call = (auth?: string) => GET(new NextRequest("http://localhost/api/cron/agent-goals", { headers: auth ? { authorization: auth } : {} }));
beforeEach(() => { vi.clearAllMocks(); m.secret = "s3cret"; m.run.mockResolvedValue({ claimed: 2, continued: 1, done: 1, waiting: 0, failed: 0, outOfTime: 0 }); });

it("runs a leg of every due goal", async () => {
  expect(await (await call("Bearer s3cret")).json()).toMatchObject({ ok: true, claimed: 2, done: 1 });
  expect(m.run).toHaveBeenCalledOnce();
});
it("needs the cron secret", async () => {
  expect((await call("Bearer nope")).status).toBe(401);
  m.secret = undefined;
  expect((await call("Bearer s3cret")).status).toBe(503);
  expect(m.run).not.toHaveBeenCalled();
});
it("answers 503 when goals can't run", async () => {
  m.run.mockRejectedValue(new Error("no table"));
  expect((await call("Bearer s3cret")).status).toBe(503);
});
