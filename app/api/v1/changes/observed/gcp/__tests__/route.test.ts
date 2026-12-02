// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  verify: vi.fn(async (): Promise<unknown> => ({ ok: true, organizationId: "org_abc123", project: "prod-project-1", serviceAccount: "v19-change-watch@prod-project-1.iam.gserviceaccount.com" })),
  ingest: vi.fn(async (): Promise<unknown> => ({ ok: true, summary: { received: 1, changes: 1, unexplained: 1 } })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/changes/observedChangeStore", () => ({ ingestObservedChanges: m.ingest }));
vi.mock("@/lib/changes/gcpPush", async (orig) => ({ ...(await orig<typeof import("@/lib/changes/gcpPush")>()), verifyGcpPushToken: m.verify }));
import { POST } from "../route";

const entry = (project: string, method = "v1.compute.firewalls.insert") => ({
  insertId: "abc", timestamp: "2026-12-02T04:00:00Z", logName: `projects/${project}/logs/cloudaudit.googleapis.com%2Factivity`,
  resource: { labels: { project_id: project } }, protoPayload: { methodName: method, resourceName: `projects/${project}/global/firewalls/allow-all`, authenticationInfo: { principalEmail: "dev@example.com" } },
});
const push = (e: unknown) => POST(new NextRequest("http://localhost/api/v1/changes/observed/gcp", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ message: { data: Buffer.from(JSON.stringify(e)).toString("base64"), messageId: "1" }, subscription: "projects/p/subscriptions/v19-change-watch" }) }));
beforeEach(() => vi.clearAllMocks());

it("ingests a change from the token's own project into the token's workspace", async () => {
  const res = await push(entry("prod-project-1"));
  expect(res.status).toBe(200);
  expect(m.ingest).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org_abc123", provider: "gcp_audit", records: [entry("prod-project-1")] }));
});

it("drops another project's change without retrying, and skips reads", async () => {
  expect(await (await push(entry("someone-else"))).json()).toMatchObject({ ok: true, data: { changes: 0, rejected: "project_mismatch" } });
  expect(await (await push(entry("prod-project-1", "v1.compute.instances.get"))).json()).toMatchObject({ ok: true, data: { changes: 0 } });
  expect(m.ingest).not.toHaveBeenCalled();
});

it("refuses bad tokens and malformed pushes, and asks Pub/Sub to retry when storage is down", async () => {
  m.verify.mockResolvedValueOnce({ ok: false, reason: "invalid_token" });
  expect((await push(entry("prod-project-1"))).status).toBe(401);
  m.verify.mockResolvedValueOnce({ ok: false, reason: "wrong_audience" });
  expect((await push(entry("prod-project-1"))).status).toBe(403);
  const bad = await POST(new NextRequest("http://localhost/api/v1/changes/observed/gcp", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ message: {} }) }));
  expect(bad.status).toBe(400);
  m.ingest.mockResolvedValueOnce({ ok: false, error: "changes_unavailable" });
  expect((await push(entry("prod-project-1"))).status).toBe(503);
});
