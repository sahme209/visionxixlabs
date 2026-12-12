import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { BugsnagReadClient, parseBugsnag, summarizeBugsnag } from "../bugsnagReadClient";

const PID = "a".repeat(24);
describe("Bugsnag", () => {
  it("counts open errors by severity and skips closed or malformed rows", () => {
    const errs = parseBugsnag([
      { id: "e1", error_class: "TypeError", severity: "error", status: "open" },
      { id: "e2", error_class: "Timeout", severity: "warning", status: "open" },
      { id: "e3", error_class: "Note", severity: "info", status: "open" },
      { id: "e4", error_class: "Old", severity: "error", status: "fixed" },
      { id: "bad id!", error_class: "X", severity: "error" },
    ]);
    expect(errs.map((e) => e.id)).toEqual(["e1", "e2", "e3"]);
    expect(summarizeBugsnag(errs)).toEqual({ alerting: 1, warning: 1, ok: 0, noData: 0 });
  });
  it("sends the token, API version and stage filter to the fixed host", async () => {
    const fetch = vi.fn(async () => Response.json([]));
    vi.stubGlobal("fetch", fetch);
    await new BugsnagReadClient("t".repeat(32), PID, "production").listOpenErrors();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe(`https://api.bugsnag.com/projects/${PID}/errors`);
    expect(u.searchParams.getAll("filters[app.release_stage][][value]")).toEqual(["production"]);
    expect(u.searchParams.getAll("filters[error.status][][value]")).toEqual(["open"]);
    expect(init.headers).toMatchObject({ authorization: `token ${"t".repeat(32)}`, "x-version": "2" });
    vi.unstubAllGlobals();
  });
  it("refuses bad input and responses", () => {
    expect(() => new BugsnagReadClient("t".repeat(32), "nothex", "production")).toThrow("bugsnag_project_invalid");
    expect(() => new BugsnagReadClient("t".repeat(32), PID, "bad stage")).toThrow("bugsnag_stage_invalid");
    expect(() => new BugsnagReadClient("short", PID, "production")).toThrow("bugsnag_token_invalid");
    expect(() => parseBugsnag({ errors: [] })).toThrow("bugsnag_response_invalid");
  });
});
