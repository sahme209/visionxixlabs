import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());
const capture = (body: unknown) => { const f = vi.fn(async () => Response.json(body)); vi.stubGlobal("fetch", f); return () => f.mock.calls.map((c) => c as unknown as [string, RequestInit]); };
import { ChecklyReadClient, parseCheckStatuses, summarizeCheckStatuses } from "../checklyReadClient";
const ACC = "00000000-0000-4000-8000-000000000001";
describe("Checkly", () => {
  it("treats failures or errors as alerting and degraded as warning", () => {
    const s = parseCheckStatuses([{ checkId: "c-1", name: "Login", hasFailures: true }, { checkId: "c-2", name: "Home", isDegraded: true }, { checkId: "c-3", name: "API", hasErrors: true }, { checkId: "c-4", name: "Docs" }]);
    expect(summarizeCheckStatuses(s)).toEqual({ alerting: 2, warning: 1, ok: 1, noData: 0 });
  });
  it("sends the API key and account header", async () => {
    const calls = capture([]);
    await new ChecklyReadClient("cu_" + "k".repeat(30), ACC).listStatuses();
    expect(calls()[0][0]).toBe("https://api.checklyhq.com/v1/check-statuses");
    expect(calls()[0][1]).toMatchObject({ headers: { authorization: `Bearer cu_${"k".repeat(30)}`, "x-checkly-account": ACC } });
    expect(() => new ChecklyReadClient("cu_" + "k".repeat(30), "nope")).toThrow("checkly_account_invalid");
  });
});
