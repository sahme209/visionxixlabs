import { describe, expect, it, vi } from "vitest";
import { SAMPLE_DEPLOY_EVENT, recordSampleDeploy, sampleDeployDone } from "../sampleDeployRecord";

const head = "a".repeat(64);
function repo(existing: number, opts: { readFails?: boolean; writeFails?: boolean } = {}) {
  return {
    auditEvent: {
      findMany: vi.fn(async () => { if (opts.readFails) throw new Error("down"); return Array.from({ length: existing }, () => ({})) as never; }),
      create: vi.fn(async () => { if (opts.writeFails) throw new Error("down"); return {} as never; }),
    },
  };
}

describe("sample deploy record", () => {
  it("writes one audit note that says it was sample data", async () => {
    const r = repo(0);
    expect(await recordSampleDeploy(r, { organizationId: "org1", userId: "u1", headHash: head, via: "web" })).toEqual({ ok: true, recorded: true });
    const data = (r.auditEvent.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).toMatchObject({ organizationId: "org1", kind: SAMPLE_DEPLOY_EVENT, subjectKind: "workspace", subjectId: "org1", actorUserId: "u1", detailJson: { sample: true, via: "web", receiptHeadHash: head } });
    expect(String(data.summary)).toMatch(/Sample data only; nothing was deployed/);
  });
  it("records once per workspace", async () => {
    const r = repo(1);
    expect(await recordSampleDeploy(r, { organizationId: "org1", userId: "u1", headHash: head, via: "desktop" })).toEqual({ ok: true, recorded: false });
    expect(r.auditEvent.create).not.toHaveBeenCalled();
  });
  it("refuses a malformed hash and reports an unreadable or unwritable audit log", async () => {
    expect(await recordSampleDeploy(repo(0), { organizationId: "o", userId: "u", headHash: "nope", via: "web" })).toMatchObject({ ok: false, status: 400 });
    expect(await recordSampleDeploy(repo(0, { readFails: true }), { organizationId: "o", userId: "u", headHash: head, via: "web" })).toMatchObject({ ok: false, status: 503 });
    expect(await recordSampleDeploy(repo(0, { writeFails: true }), { organizationId: "o", userId: "u", headHash: head, via: "web" })).toMatchObject({ ok: false, status: 503 });
  });
  it("reads done, and null (never false) when the read fails", async () => {
    expect(await sampleDeployDone(repo(1), "o")).toBe(true);
    expect(await sampleDeployDone(repo(0), "o")).toBe(false);
    expect(await sampleDeployDone(repo(0, { readFails: true }), "o")).toBeNull();
  });
});
