import { describe, expect, it, vi } from "vitest";
import { readServiceNowChange } from "../serviceNowChangeVerifier";

const origin = "https://bank.service-now.com";
const respond = (result: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify({ result }), { status, headers: { "content-type": "application/json" } }));
const read = (fetchImpl: typeof fetch, number = "CHG0012345") => readServiceNowChange({ instanceOrigin: origin, accessToken: "tok", number, fetchImpl });
const row = (over: Record<string, unknown> = {}) => ({ number: "CHG0012345", state: "-2", approval: "approved", start_date: "2026-12-01 22:00:00", end_date: "2026-12-02 02:00:00", sys_updated_on: "2026-12-01 18:00:00", ...over });

describe("reading a change from ServiceNow", () => {
  it("is approved only when ServiceNow says approved and scheduled or implementing, with its window", async () => {
    const f = respond([row()]);
    const r = await read(f as unknown as typeof fetch);
    expect(r).toMatchObject({ ok: true, record: { state: "approved", windowStart: new Date("2026-12-01T22:00:00Z"), windowEnd: new Date("2026-12-02T02:00:00Z") } });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(`${origin}/api/now/table/change_request?`);
    expect(url).toContain("sysparm_query=number%3DCHG0012345");
    expect(init).toMatchObject({ method: "GET", redirect: "error", headers: expect.objectContaining({ Authorization: "Bearer tok" }) });
  });
  it.each([
    [{ state: "-3", approval: "requested" }, "pending"],
    [{ state: "-3", approval: "approved" }, "pending"],
    [{ approval: "rejected" }, "rejected"],
    [{ state: "3" }, "closed"],
    [{ state: "4" }, "cancelled"],
    [{ state: "-1" }, "approved"],
  ])("maps %o to %s", async (over, state) => {
    expect(await read(respond([row(over)]) as unknown as typeof fetch)).toMatchObject({ ok: true, record: { state } });
  });
  it("fails closed on anything unexpected", async () => {
    expect(await read(respond([]) as unknown as typeof fetch)).toEqual({ ok: false, error: "servicenow_change_not_found" });
    expect(await read(respond([row(), row()]) as unknown as typeof fetch)).toEqual({ ok: false, error: "servicenow_verification_unavailable" });
    expect(await read(respond([row()], 401) as unknown as typeof fetch)).toEqual({ ok: false, error: "servicenow_verification_unavailable" });
    expect(await readServiceNowChange({ instanceOrigin: "https://evil.example.com", accessToken: "t", number: "CHG0012345", fetchImpl: respond([row()]) as unknown as typeof fetch })).toEqual({ ok: false, error: "servicenow_verification_unavailable" });
    expect(await read(respond([row()]) as unknown as typeof fetch, "CHG1;DROP")).toEqual({ ok: false, error: "servicenow_verification_unavailable" });
  });
});
