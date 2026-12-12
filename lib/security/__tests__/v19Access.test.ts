import { beforeEach, describe, expect, it, vi } from "vitest";

const record = vi.fn();
const findFirst = vi.fn();
vi.mock("@/lib/audit/secureAudit", () => ({ record: (...a: unknown[]) => record(...a) }));
vi.mock("@/lib/db", () => ({ prisma: { secureAuditRecord: { findFirst: (...a: unknown[]) => findFirst(...a) } } }));

import { recordV19Access, v19AccessLabel, v19AccessRows, v19AccessWho } from "../v19Access";

beforeEach(() => { record.mockReset(); findFirst.mockReset(); });

describe("V19 access transparency", () => {
  it("writes a page view into the customer's own log once per person per day", async () => {
    findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "x" });
    const now = new Date("2026-12-08T10:00:00Z");
    await recordV19Access({ organizationId: "org_1", by: "Samir@visionxixlabs.com", surface: "workspace_profile", now });
    await recordV19Access({ organizationId: "org_1", by: "samir@visionxixlabs.com", surface: "workspace_profile", now });
    expect(record).toHaveBeenCalledTimes(1);
    const arg = record.mock.calls[0][0];
    expect(arg).toMatchObject({ organizationId: "org_1", actorKind: "external", action: "v19_access.workspace_viewed", detail: { surface: "workspace_profile" } });
    expect(arg.correlationId).toBe("v19_access_workspace_profile_2026-12-08_samir@visionxixlabs.com");
  });

  it("always records changes, without the once-a-day check", async () => {
    await recordV19Access({ organizationId: "org_1", by: "a@visionxixlabs.com", surface: "api_key_minted", entityRef: "api_key:k1" });
    await recordV19Access({ organizationId: "org_1", by: "a@visionxixlabs.com", surface: "webhook_endpoint_revoked" });
    expect(findFirst).not.toHaveBeenCalled();
    expect(record.mock.calls.map((c) => c[0].action)).toEqual(["v19_access.api_key_minted", "v19_access.webhook_endpoint_changed"]);
  });

  it("records the newer back-office screens: looks once a day, budget changes every time", async () => {
    findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "x" }).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const by = "a@visionxixlabs.com";
    await recordV19Access({ organizationId: "org_1", by, surface: "webhook_deliveries_viewed", entityRef: "webhook_endpoint:w1" });
    await recordV19Access({ organizationId: "org_1", by, surface: "webhook_deliveries_viewed", entityRef: "webhook_endpoint:w1" });
    await recordV19Access({ organizationId: "org_1", by, surface: "pipeline_run_viewed" });
    await recordV19Access({ organizationId: "org_1", by, surface: "run_budget_viewed" });
    await recordV19Access({ organizationId: "org_1", by, surface: "run_budget_changed" });
    await recordV19Access({ organizationId: "org_1", by, surface: "run_budget_changed" });
    expect(record.mock.calls.map((c) => c[0].action)).toEqual(["v19_access.workspace_viewed", "v19_access.workspace_viewed", "v19_access.workspace_viewed", "v19_access.setting_changed", "v19_access.setting_changed"]);
    expect(v19AccessLabel("run_budget_changed")).toBe("Changed this workspace's run budget");
    expect(v19AccessLabel("webhook_deliveries_viewed")).toMatch(/delivery history/);
  });

  it("never throws into the back-office action", async () => {
    findFirst.mockRejectedValue(new Error("db down"));
    await expect(recordV19Access({ organizationId: "o", by: "a@visionxixlabs.com", surface: "workspace_profile" })).resolves.toBeUndefined();
    record.mockRejectedValue(new Error("db down"));
    await expect(recordV19Access({ organizationId: "o", by: "a@visionxixlabs.com", surface: "api_key_minted" })).resolves.toBeUndefined();
  });

  it("names only V19 addresses and labels in plain words", () => {
    expect(v19AccessWho("Ops@VisionXIXLabs.com")).toBe("ops@visionxixlabs.com");
    expect(v19AccessWho("someone@gmail.com")).toBe("V19 staff");
    expect(v19AccessWho(undefined)).toBe("V19 staff");
    expect(v19AccessLabel("webhook_endpoint_created")).toBe("Added a webhook endpoint");
    expect(v19AccessLabel("other")).toMatch(/back office/);
    const at = new Date("2026-12-08T00:00:00Z");
    expect(v19AccessRows([{ createdAt: at, detail: null, entityRef: null }])).toEqual([{ at, who: "V19 staff", what: expect.any(String), ref: null }]);
  });
});

/**
 * A back-office file that takes one workspace from the request (an id in the
 * query, the body or the path) must write into that customer's log, or be
 * listed here with the reason it shows no customer data.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const TAKES_ONE_WORKSPACE = /searchParams\.get\("(org|workspace|organization)|params\b.*id|body\.(organizationId|workspaceId|orgId)/;
const NAMES_A_WORKSPACE = /organizationId|workspaceId|orgId/;
const NO_RECORD_NEEDED: Record<string, string> = {};

function walk(dir: string, out: string[]): string[] {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const name of names) {
    if (name === "__tests__") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p.replace(/\\/g, "/"));
  }
  return out;
}

describe("back-office screens that reach one workspace record the access", () => {
  const files = ["app/api/founder", "app/api/admin", "app/founder", "app/admin"].flatMap((d) => walk(d, []));
  const reaching = files.filter((f) => { const src = readFileSync(f, "utf8"); return NAMES_A_WORKSPACE.test(src) && TAKES_ONE_WORKSPACE.test(src); });

  it("finds them", () => { expect(reaching.length).toBeGreaterThan(4); });
  it("each one calls recordV19Access or is listed with a reason", () => {
    expect(reaching.filter((f) => !/\brecordV19Access\(/.test(readFileSync(f, "utf8")) && !(f in NO_RECORD_NEEDED))).toEqual([]);
  });
});
