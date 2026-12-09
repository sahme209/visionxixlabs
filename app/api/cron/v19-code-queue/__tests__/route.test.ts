import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({ findMany: vi.fn(), run: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { codeMergeQueueEntry: { findMany: m.findMany } } }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: "s3cret" }) }));
vi.mock("@/lib/engine/engineRun.server", async (orig) => ({ ...(await orig<object>()), withEngineRun: (_: string, h: unknown) => h }));
vi.mock("@/lib/integrations/forgejo/mergeQueueServer", () => ({ runMergeQueues: m.run }));

import { NextRequest } from "next/server";
import { GET } from "../route";
import { outcomeOf } from "@/lib/engine/engineRun.server";

const call = () => GET(new NextRequest("http://x/api/cron/v19-code-queue", { headers: { authorization: "Bearer s3cret" } }));

beforeEach(() => { m.findMany.mockReset(); m.run.mockReset(); delete process.env.V19_CODE_QUEUE; });
afterEach(() => { vi.useRealTimers(); delete process.env.V19_CODE_QUEUE; });

describe("v19-code-queue cron", () => {
  it("runs every workspace with a waiting pull request; one failing never stops the others", async () => {
    m.findMany.mockResolvedValue([{ organizationId: "a" }, { organizationId: "b" }, { organizationId: "c" }]);
    m.run.mockImplementation(async (org: string) => { if (org === "b") throw new Error("down"); return { repositories: 1, actions: 2 }; });
    const body = await (await call()).json();
    expect(m.run).toHaveBeenCalledTimes(3);
    expect(body).toMatchObject({ ok: true, workspaces: 3, repositories: 2, actions: 4, failed: 1, deferred: 0 });
  });

  it("counts workspaces it had no time for as deferred instead of dropping them silently", async () => {
    m.findMany.mockResolvedValue([{ organizationId: "a" }, { organizationId: "b" }]);
    let clock = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    m.run.mockImplementation(async () => { clock += 60_000; return { repositories: 1, actions: 0 }; });
    const body = await (await call()).json();
    expect(m.run).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({ ok: true, workspaces: 2, deferred: 1 });
    vi.restoreAllMocks();
  });

  it("when paused, answers idle so the Engine page doesn't call it failing or plainly ok", async () => {
    process.env.V19_CODE_QUEUE = "off";
    const res = await call();
    const body = await res.clone().json();
    expect(body).toMatchObject({ ok: true, paused: true, ran: false });
    expect(m.findMany).not.toHaveBeenCalled();
    const { outcome, note } = await outcomeOf(res);
    expect(outcome).toBe("ok");
    expect(note).toMatch(/^Idle: Paused/);
  });
});
