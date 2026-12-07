// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ after: vi.fn() }));
vi.mock("next/server", () => ({ after: m.after }));
import { configureAuditStore, record } from "../secureAudit";

const input = { organizationId: "org_1", actorKind: "system", action: "workforce.webhook_delivered", outcome: "success", entityRef: "x", correlationId: "c", source: "live" } as unknown as Parameters<typeof record>[0];

afterEach(() => { configureAuditStore(null); vi.clearAllMocks(); });

describe("secure audit keep-alive", () => {
  it("registers the write with after() so a fire-and-forget record still lands", async () => {
    let resolveAppend!: () => void;
    const append = vi.fn(() => new Promise<void>((r) => { resolveAppend = r; }));
    configureAuditStore({ append } as never);
    void record(input);
    expect(m.after).toHaveBeenCalledTimes(1);
    const kept = m.after.mock.calls[0][0]() as Promise<void>;
    await vi.waitFor(() => expect(append).toHaveBeenCalledTimes(1));
    let settled = false;
    void kept.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    resolveAppend();
    await kept;
    expect(settled).toBe(true);
  });

  it("still writes outside a request, where after() throws", async () => {
    m.after.mockImplementation(() => { throw new Error("outside request scope"); });
    const append = vi.fn(async () => undefined);
    configureAuditStore({ append } as never);
    await record(input);
    expect(append).toHaveBeenCalledTimes(1);
  });
});
