import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { RollbarReadClient, parseRollbar, summarizeRollbar } from "../rollbarReadClient";

const item = (id: number, level: number | string, extra: Record<string, unknown> = {}) => ({ id, title: `Item ${id}`, level, status: "active", total_occurrences: 3, ...extra });

describe("Rollbar", () => {
  it("counts active critical and error items as alerting and warnings separately", () => {
    const items = parseRollbar({ err: 0, result: { items: [item(1, 50), item(2, "error"), item(3, 30), item(4, 20), item(5, 40, { status: "resolved" })] } });
    expect(items.map((i) => i.id)).toEqual(["1", "2", "3", "4"]);
    expect(summarizeRollbar(items)).toEqual({ alerting: 2, warning: 1, ok: 0, noData: 0 });
  });
  it("sends the read token header to the fixed host", async () => {
    const fetch = vi.fn(async () => Response.json({ err: 0, result: { items: [] } }));
    vi.stubGlobal("fetch", fetch);
    await new RollbarReadClient("a".repeat(32), "production").listActiveItems();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.rollbar.com/api/1/items/?status=active&environment=production");
    expect(init.method).toBe("GET");
    expect(init.headers).toMatchObject({ "x-rollbar-access-token": "a".repeat(32) });
    vi.unstubAllGlobals();
  });
  it("refuses bad input and responses", () => {
    expect(() => new RollbarReadClient("short", "production")).toThrow("rollbar_token_invalid");
    expect(() => new RollbarReadClient("a".repeat(32), "bad env")).toThrow("rollbar_environment_invalid");
    expect(() => parseRollbar({ err: 1, message: "x" })).toThrow("rollbar_response_invalid");
    expect(() => parseRollbar({ err: 0, result: {} })).toThrow("rollbar_response_invalid");
  });
});
