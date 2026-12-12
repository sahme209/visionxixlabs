// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  find: vi.fn(async (): Promise<unknown> => null),
  update: vi.fn(async (): Promise<{ count: number }> => ({ count: 1 })),
  audit: vi.fn(async () => true),
  claim: vi.fn(async (): Promise<unknown> => ({ decision: { kind: "no_record", message: "" }, recordId: "slot1" })),
  complete: vi.fn(async () => {}),
  release: vi.fn(async () => {}),
}));
vi.mock("@/lib/security/idempotencyStore", () => ({ claimIdempotencySlot: m.claim, completeIdempotencySlot: m.complete, releaseIdempotencySlot: m.release }));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: { deploymentExecution: { findFirst: m.find, updateMany: m.update } } }));
import { GET, POST } from "../route";

const ctx = { params: Promise.resolve({ id: "dep_2" }) };
const post = (body: unknown) => POST(new NextRequest("http://localhost/api/v1/deployments/dep_2/annotations", { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }), ctx);
const stamp = new Date("2026-12-01T00:00:00Z");
const earlier = { id: "n1", kind: "note", text: "deployed", url: null, at: "2026-12-01T00:00:00.000Z", apiKeyId: "key0", userId: null };
const row = (over: Record<string, unknown> = {}) => ({ id: "dep_2", environmentId: "env_prod", tags: ["hotfix"], annotations: [earlier], updatedAt: stamp, ...over });
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["deploy:annotate"] }); });

it("tags, untags and appends a note over the version read, auditing without the note text", async () => {
  m.find.mockResolvedValueOnce(row());
  const res = await post({ addTags: ["Release:2.4"], removeTags: ["hotfix"], note: { kind: "incident", text: "Error rate rose at 14:02", url: "https://status.acme.com/inc/42" } });
  expect(res.status).toBe(200);
  const body = await res.json() as { data: { tags: string[]; notes: Array<{ kind: string; apiKeyId: string }> } };
  expect(body.data.tags).toEqual(["release:2.4"]);
  expect(body.data.notes).toHaveLength(2);
  expect(body.data.notes[0]).toEqual(earlier);
  expect(body.data.notes[1]).toMatchObject({ kind: "incident", text: "Error rate rose at 14:02", url: "https://status.acme.com/inc/42", apiKeyId: "key1" });
  expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "dep_2", organizationId: "o", updatedAt: stamp } }));
  const audit = (m.audit.mock.calls[0] as unknown as [unknown, { kind: string; summary: string }])[1];
  expect(audit.kind).toBe("deployment.annotated");
  expect(audit.summary).toBe("Deployment tagged release:2.4; untagged hotfix; added a incident note");
  expect(JSON.stringify(audit)).not.toContain("Error rate");
});

it("retries a concurrent write, then reports a conflict", async () => {
  m.find.mockResolvedValue(row());
  m.update.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
  expect((await post({ addTags: ["qa"] })).status).toBe(200);
  m.update.mockResolvedValue({ count: 0 });
  expect(await (await post({ addTags: ["qa"] })).json()).toMatchObject({ error: "annotations_conflict" });
  m.find.mockReset(); m.update.mockReset();
});

it("refuses credentials, empty changes, too many tags and unknown deployments", async () => {
  expect(await (await post({ note: { text: "token ghp_abcdefghijklmnopqrstuvwxyz0123456789AB" } })).json()).toMatchObject({ error: "annotation_invalid" });
  expect((await post({})).status).toBe(422);
  m.find.mockResolvedValueOnce(row({ tags: Array.from({ length: 20 }, (_, i) => `t${i}`) }));
  expect((await post({ addTags: ["one-more"] })).status).toBe(422);
  m.find.mockResolvedValueOnce(null);
  expect((await post({ addTags: ["qa"] })).status).toBe(404);
  expect(m.update).not.toHaveBeenCalled();
});

it("reads tags and notes", async () => {
  m.find.mockResolvedValueOnce(row());
  const res = await GET(new NextRequest("http://localhost/api/v1/deployments/dep_2/annotations", { headers: { authorization: "Bearer k" } }), ctx);
  expect(await res.json()).toEqual({ ok: true, data: { id: "dep_2", environmentId: "env_prod", tags: ["hotfix"], notes: [earlier] } });
});

it("with an Idempotency-Key, a timed-out note sent again comes back from the first answer instead of a second note", async () => {
  const send = () => POST(new NextRequest("http://localhost/api/v1/deployments/dep_2/annotations", { method: "POST", headers: { authorization: "Bearer k", "idempotency-key": "ci-run-42-note" }, body: JSON.stringify({ note: { text: "verified" } }) }), ctx);
  m.find.mockResolvedValueOnce(row());
  const first = await send();
  expect(first.status).toBe(200);
  const firstBody = await first.json();
  expect(m.complete).toHaveBeenCalledWith(expect.objectContaining({ recordId: "slot1", status: "completed", responseStatus: 200, responseBody: firstBody }));
  m.claim.mockResolvedValueOnce({ decision: { kind: "replay_completed", httpStatus: 200, cachedResponse: { httpStatus: 200, body: firstBody }, message: "" }, recordId: null });
  const again = await send();
  expect(again.headers.get("x-vxl-idempotent-replay")).toBe("true");
  expect(await again.json()).toEqual(firstBody);
  expect(m.update).toHaveBeenCalledTimes(1);
  expect(m.audit).toHaveBeenCalledTimes(1);
});

it("with an Idempotency-Key, a lost write race gives the key back so the same retry can land", async () => {
  m.find.mockResolvedValue(row());
  m.update.mockResolvedValue({ count: 0 });
  const res = await POST(new NextRequest("http://localhost/api/v1/deployments/dep_2/annotations", { method: "POST", headers: { authorization: "Bearer k", "idempotency-key": "ci-run-42-tag" }, body: JSON.stringify({ addTags: ["qa"] }) }), ctx);
  expect(res.status).toBe(409);
  expect(m.release).toHaveBeenCalledWith("slot1");
  expect(m.complete).not.toHaveBeenCalled();
  m.find.mockReset(); m.update.mockReset();
});
