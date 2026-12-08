import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { TerraformCloudReadClient, parseTerraformRuns, summarizeTerraformRun } from "../terraformCloudReadClient";

const run = (status: string) => ({ data: [{ id: "run-abc123", type: "runs", attributes: { status, message: "Queued manually" } }] });

describe("HCP Terraform", () => {
  it("maps the newest run status", () => {
    expect(summarizeTerraformRun(parseTerraformRuns(run("errored")))).toEqual({ alerting: 1, warning: 0, ok: 0, noData: 0 });
    expect(summarizeTerraformRun(parseTerraformRuns(run("planned")))).toEqual({ alerting: 0, warning: 1, ok: 0, noData: 0 });
    expect(summarizeTerraformRun(parseTerraformRuns(run("applied")))).toEqual({ alerting: 0, warning: 0, ok: 1, noData: 0 });
    expect(summarizeTerraformRun(parseTerraformRuns(run("discarded")))).toEqual({ alerting: 0, warning: 0, ok: 0, noData: 1 });
    expect(summarizeTerraformRun(parseTerraformRuns({ data: [] }))).toEqual({ alerting: 0, warning: 0, ok: 0, noData: 1 });
  });
  it("sends a bearer token to the fixed host with GET", async () => {
    const fetch = vi.fn(async () => Response.json({ data: [] }));
    vi.stubGlobal("fetch", fetch);
    await new TerraformCloudReadClient("ws-AbCdEf123456", "t".repeat(30)).latestRun();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://app.terraform.io/api/v2/workspaces/ws-AbCdEf123456/runs?page%5Bsize%5D=1");
    expect(init.method).toBe("GET");
    expect(init.headers).toMatchObject({ authorization: `Bearer ${"t".repeat(30)}` });
    vi.unstubAllGlobals();
  });
  it("refuses bad input and responses", () => {
    expect(() => new TerraformCloudReadClient("my-workspace", "t".repeat(30))).toThrow("terraformcloud_workspace_invalid");
    expect(() => new TerraformCloudReadClient("ws-AbCdEf123456", "x")).toThrow("terraformcloud_token_invalid");
    expect(() => parseTerraformRuns({})).toThrow("terraformcloud_response_invalid");
  });
});
