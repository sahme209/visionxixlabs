// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  policy: vi.fn(), upsert: vi.fn(), targets: vi.fn(), servers: vi.fn(), rollouts: vi.fn(), checks: vi.fn(), services: vi.fn(),
  approval: vi.fn(), run: vi.fn(), create: vi.fn(), visits: vi.fn(), audit: vi.fn(),
  visit: vi.fn(), shots: vi.fn(), shotCount: vi.fn(), shotCreate: vi.fn(), shot: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  workspacePreviewPolicy: { findUnique: m.policy, upsert: m.upsert },
  hostingTarget: { findMany: m.targets }, hostingServer: { findMany: m.servers }, hostingApp: { findMany: async () => [{ id: "app1", name: "Web" }] },
  environment: { findMany: async () => [{ id: "env_stg", name: "Staging" }] }, hostingRollout: { findMany: m.rollouts },
  watchCheck: { findMany: m.checks }, watchService: { findMany: m.services },
  deployApprovalRequest: { findFirst: m.approval }, agentActionProposal: { findFirst: m.run },
  previewVisit: { create: m.create, findMany: m.visits, findFirst: m.visit },
  previewScreenshot: { findMany: m.shots, count: m.shotCount, create: m.shotCreate, findFirst: m.shot }, user: { findMany: async () => [{ id: "u1", name: "Dana", email: "dana@acme.com" }] },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { createHash } from "node:crypto";
import { listPreviewTargets, listPreviewVisits, listPreviewVisitsForCommit, readPreviewPolicy, readPreviewScreenshot, recordPreviewScreenshot, recordPreviewVisit, savePreviewPolicy } from "../previewStore";

const SHA = "a".repeat(40); const OTHER = "b".repeat(40);
const recent = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const body = (over: Record<string, unknown> = {}) => ({ host: "staging.acme.com", actor: "person", approvalId: "apr1", startedAt: recent(3), endedAt: recent(1), seenCommitSha: SHA, pages: [{ path: "/", title: "Home", at: recent(3) }, { path: "/orders?x=1", title: "Orders", at: recent(2) }], refused: [], ...over });
const stored = (data: Record<string, unknown>) => ({ id: "pv1", ...data });

beforeEach(() => {
  vi.clearAllMocks();
  m.policy.mockResolvedValue(null);
  m.targets.mockResolvedValue([{ id: "t1", environmentId: "env_stg", repositoryFullName: "acme/web", serverId: "s1", slot: "web", appId: "app1", domains: ["staging.acme.com"] }]);
  m.servers.mockResolvedValue([{ id: "s1", facts: {} }]);
  m.rollouts.mockResolvedValue([{ targetId: "t1", serverId: "s1", slot: "web", appId: "app1", kind: "release", status: "healthy", canaryState: null, commitSha: SHA, repositoryFullName: "acme/web", pullRequestNumber: null, pullRequestTitle: null, finishedAt: new Date("2026-12-06T10:00:00Z"), createdAt: new Date("2026-12-06T09:55:00Z") }]);
  m.checks.mockResolvedValue([{ serviceId: "svc1", name: "Home page", url: "https://status.acme.com/health" }]);
  m.services.mockResolvedValue([{ id: "svc1", name: "Status", environmentId: "env_stg", repositoryFullName: null }]);
  m.approval.mockResolvedValue({ id: "apr1", environmentId: "env_stg", repositoryFullName: "acme/web", commitSha: SHA });
  m.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => stored(data));
  m.audit.mockResolvedValue(undefined);
  m.shots.mockResolvedValue([]);
  m.shotCount.mockResolvedValue(0);
  m.shotCreate.mockResolvedValue({ id: "ps1" });
});

describe("registered addresses", () => {
  it("come from V19 Hosting, V19 Watch and the hosts an admin added, with the live commit where V19 deploys", async () => {
    m.policy.mockResolvedValue({ enabled: true, addedHosts: ["qa.acme.com"] });
    const targets = await listPreviewTargets("org1");
    expect(targets.map((t) => [t.host, t.source, t.liveCommitSha])).toEqual([["staging.acme.com", "hosting", SHA], ["status.acme.com", "watch", null], ["qa.acme.com", "added", null]]);
    expect(targets[0]).toMatchObject({ label: "Web · Staging", environmentName: "Staging" });
  });

  it("are on by default with nothing added while the setting was never saved or its table is missing", async () => {
    expect(await readPreviewPolicy("org1")).toEqual({ enabled: true, addedHosts: [], screenshots: false });
    m.policy.mockRejectedValue(new Error("relation does not exist"));
    expect(await readPreviewPolicy("org1")).toEqual({ enabled: true, addedHosts: [], screenshots: false });
  });
});

describe("recording a visit", () => {
  it("stores it against the approval with the build V19 Hosting reports, and writes an audit entry", async () => {
    const result = await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() });
    expect(result).toMatchObject({ ok: true, visit: { host: "staging.acme.com", approvalId: "apr1", match: "same", buildChanged: false, byYou: true, pages: [{ path: "/" }, { path: "/orders" }] } });
    expect(m.approval).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "apr1", organizationId: "org1" } }));
    expect(m.create.mock.calls[0]![0].data).toMatchObject({ organizationId: "org1", userId: "u1", actor: "person", agentRunId: null, commitSha: SHA, liveCommitSha: SHA, buildMatch: "same", environmentId: "env_stg" });
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "preview.visit_recorded", subjectKind: "environment", subjectId: "env_stg" });
    expect(m.audit.mock.calls[0]![1].summary).toContain("Dana looked at staging.acme.com");
    expect(m.audit.mock.calls[0]![1].detailJson.pages).toEqual(["/", "/orders"]);
  });

  it("says so when the address serves a different commit than the one under review", async () => {
    m.approval.mockResolvedValue({ id: "apr1", environmentId: "env_stg", repositoryFullName: "acme/web", commitSha: OTHER });
    const result = await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() });
    expect(result).toMatchObject({ ok: true, visit: { match: "different" } });
  });

  it("flags a build that changed between opening the window and recording", async () => {
    const result = await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body({ seenCommitSha: OTHER }) });
    expect(result).toMatchObject({ ok: true, visit: { buildChanged: true } });
  });

  it("refuses a host that is not registered now, and stores nothing", async () => {
    const result = await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body({ host: "www.example.org", approvalId: null }) });
    expect(result).toEqual({ ok: false, status: 403, error: "host_not_registered" });
    expect(m.create).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it("refuses when an admin switched the preview window off", async () => {
    m.policy.mockResolvedValue({ enabled: false, addedHosts: [] });
    expect(await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() })).toEqual({ ok: false, status: 403, error: "preview_off" });
  });

  it("refuses an approval from another workspace", async () => {
    m.approval.mockResolvedValue(null);
    expect(await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() })).toEqual({ ok: false, status: 404, error: "approval_not_found" });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("accepts an Agent visit only for an app run this person started", async () => {
    m.run.mockResolvedValue(null);
    expect(await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body({ actor: "agent", approvalId: null, agentRunId: "run1" }) })).toEqual({ ok: false, status: 404, error: "agent_run_not_found" });
    expect(await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body({ actor: "agent", approvalId: null }) })).toEqual({ ok: false, status: 404, error: "agent_run_not_found" });
    m.run.mockResolvedValue({ id: "run1" });
    const ok = await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body({ actor: "agent", approvalId: null, agentRunId: "run1", probe: { status: 200, sha256: "c".repeat(64), bytes: 512, ms: 80, textFound: true } }) });
    expect(ok).toMatchObject({ ok: true, visit: { actor: "agent", probe: { status: 200 } } });
    expect(m.run).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: "run1", organizationId: "org1", proposedByUserId: "u1" } }));
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "preview.agent_visit_recorded", subjectKind: "workspace" });
  });

  it("still records when the audit trail is down, and answers plainly when the history table is missing", async () => {
    m.audit.mockRejectedValue(new Error("audit down"));
    expect((await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() })).ok).toBe(true);
    m.create.mockRejectedValue(new Error("relation does not exist"));
    expect(await recordPreviewVisit({ organizationId: "org1", userId: "u1", body: body() })).toEqual({ ok: false, status: 503, error: "preview_history_unavailable" });
  });

  it("lists nothing rather than failing while the history table is missing", async () => {
    m.visits.mockRejectedValue(new Error("relation does not exist"));
    expect(await listPreviewVisits("org1", "u1")).toEqual([]);
  });
});

describe("saving the setting", () => {
  it("audits what changed in plain words", async () => {
    m.policy.mockResolvedValue({ enabled: true, addedHosts: ["old.acme.com"] });
    const result = await savePreviewPolicy({ organizationId: "org1", userId: "u1", body: { enabled: false, addedHosts: ["qa.acme.com"] } });
    expect(result).toEqual({ ok: true, policy: { enabled: false, addedHosts: ["qa.acme.com"], screenshots: false } });
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "preview.setting_changed", summary: "Preview window switched off; added qa.acme.com; removed old.acme.com" });
  });

  it("refuses a bad host without saving, and writes no audit entry when nothing changed", async () => {
    expect(await savePreviewPolicy({ organizationId: "org1", userId: "u1", body: { enabled: true, addedHosts: ["127.0.0.1"] } })).toMatchObject({ ok: false, status: 400, error: "host_invalid" });
    expect(m.upsert).not.toHaveBeenCalled();
    await savePreviewPolicy({ organizationId: "org1", userId: "u1", body: { enabled: true, addedHosts: [] } });
    expect(m.audit).not.toHaveBeenCalled();
  });
});

describe("pictures of pages", () => {
  const jpeg = (() => { const bytes = new Uint8Array(300); bytes.set([0xff, 0xd8, 0xff, 0xe0]); bytes.set([0xff, 0xd9], 298); return bytes; })();
  const picture = (over: Record<string, unknown> = {}) => ({ path: "/orders", takenAt: recent(2), width: 1280, height: 800, dataBase64: Buffer.from(jpeg).toString("base64"), ...over });
  const file = (over: Record<string, unknown> = {}) => recordPreviewScreenshot({ organizationId: "org1", userId: "u1", visitId: "pv1", body: picture(), ...over });
  const on = { enabled: true, addedHosts: [], screenshots: true };
  beforeEach(() => {
    m.policy.mockResolvedValue(on);
    m.visit.mockResolvedValue({ id: "pv1", host: "staging.acme.com", approvalId: "apr1", environmentId: "env_stg", createdAt: new Date(Date.now() - 30_000), pages: [{ path: "/", title: "", at: recent(3) }, { path: "/orders", title: "", at: recent(2) }] });
  });

  it("are not kept unless an owner or admin switched them on", async () => {
    m.policy.mockResolvedValue({ enabled: true, addedHosts: [], screenshots: false });
    expect(await file()).toEqual({ ok: false, status: 403, error: "screenshots_off" });
    m.policy.mockResolvedValue({ enabled: false, addedHosts: [], screenshots: true });
    expect(await file()).toEqual({ ok: false, status: 403, error: "screenshots_off" });
    expect(m.shotCreate).not.toHaveBeenCalled();
  });

  it("are stored with a fingerprint the server computes, and the fingerprint goes in the audit log", async () => {
    const sha256 = createHash("sha256").update(jpeg).digest("hex");
    expect(await file()).toEqual({ ok: true, screenshot: { position: 1, path: "/orders", takenAt: expect.any(String), width: 1280, height: 800, bytes: 300, sha256 } });
    expect(m.visit.mock.calls[0]![0].where).toEqual({ id: "pv1", organizationId: "org1", userId: "u1" });
    expect(m.shotCreate.mock.calls[0]![0].data).toMatchObject({ organizationId: "org1", visitId: "pv1", position: 1, path: "/orders", bytes: 300, sha256 });
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "preview.screenshot_recorded", subjectKind: "environment", subjectId: "env_stg", correlationId: "preview_pv1", detailJson: { visitId: "pv1", approvalId: "apr1", position: 1, path: "/orders", sha256, bytes: 300 } });
    // The picture itself never goes into the audit entry.
    expect(JSON.stringify(m.audit.mock.calls[0]![1])).not.toContain(picture().dataBase64.slice(0, 40));
  });

  it("only for the person's own fresh visit, a page that visit recorded, and up to six", async () => {
    m.visit.mockResolvedValueOnce(null);
    expect(await file()).toEqual({ ok: false, status: 404, error: "visit_not_found" });
    expect(await file({ body: picture({ path: "/admin" }) })).toEqual({ ok: false, status: 400, error: "screenshot_invalid" });
    // Ten minutes after the visit was recorded, nothing more can be added to it.
    expect(await file({ now: new Date(Date.now() + 11 * 60_000) })).toEqual({ ok: false, status: 409, error: "visit_closed" });
    m.shotCount.mockResolvedValue(6);
    expect(await file()).toEqual({ ok: false, status: 409, error: "too_many_screenshots" });
    expect(m.shotCreate).not.toHaveBeenCalled();
  });

  it("refuse anything that is not a JPEG, and answer plainly when the table is missing", async () => {
    expect(await file({ body: picture({ dataBase64: Buffer.from("<html>".repeat(40)).toString("base64") }) })).toEqual({ ok: false, status: 400, error: "screenshot_not_jpeg" });
    m.shotCreate.mockRejectedValue(new Error("relation does not exist"));
    expect(await file()).toEqual({ ok: false, status: 503, error: "preview_history_unavailable" });
  });

  it("are listed with their visit, and a visit lists none while the table is missing", async () => {
    const row = { id: "pv1", userId: "u1", actor: "person", host: "staging.acme.com", approvalId: "apr1", repositoryFullName: "acme/web", commitSha: SHA, liveCommitSha: SHA, buildMatch: "same", buildChanged: false, startedAt: new Date(), endedAt: new Date(), seconds: 60, pages: [{ path: "/orders", title: "", at: recent(2) }], refused: [], probe: null };
    m.visits.mockResolvedValue([row]);
    m.shots.mockResolvedValue([{ visitId: "pv1", position: 1, path: "/orders", takenAt: new Date("2026-12-06T12:00:00Z"), width: 1280, height: 800, bytes: 300, sha256: "f".repeat(64) }]);
    expect((await listPreviewVisits("org1", "u1"))[0]!.screenshots).toEqual([{ position: 1, path: "/orders", takenAt: "2026-12-06T12:00:00.000Z", width: 1280, height: 800, bytes: 300, sha256: "f".repeat(64) }]);
    expect(JSON.stringify(m.shots.mock.calls[0]![0].select)).not.toContain("data");
    const forCommit = await listPreviewVisitsForCommit("org1", "acme/web", [SHA]);
    expect(forCommit[0]).toMatchObject({ id: "pv1", byEmail: "dana@acme.com", screenshots: [{ position: 1 }] });
    m.shots.mockRejectedValue(new Error("relation does not exist"));
    expect((await listPreviewVisits("org1", "u1"))[0]!.screenshots).toEqual([]);
  });

  it("are read only inside the workspace they belong to", async () => {
    m.shot.mockResolvedValue({ data: Buffer.from(jpeg), sha256: "f".repeat(64), path: "/orders" });
    expect((await readPreviewScreenshot("org1", "pv1", 1))!.data.length).toBe(300);
    expect(m.shot.mock.calls[0]![0].where).toEqual({ organizationId: "org1", visitId: "pv1", position: 1 });
    expect(await readPreviewScreenshot("org1", "pv1", 7)).toBeNull();
    expect(await readPreviewScreenshot("org1", "pv1", 1.5)).toBeNull();
  });

  it("keep the workspace's choice when an older page saves the setting without it, and audit a change", async () => {
    await savePreviewPolicy({ organizationId: "org1", userId: "u1", body: { enabled: true, addedHosts: [] } });
    expect(m.upsert.mock.calls[0]![0].update).toMatchObject({ screenshots: true });
    expect(m.audit).not.toHaveBeenCalled();
    await savePreviewPolicy({ organizationId: "org1", userId: "u1", body: { enabled: true, addedHosts: [], screenshots: false } });
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "preview.setting_changed", summary: "Preview window pictures of pages switched off" });
  });

  it("stay off while the setting's pictures column is not there yet, without losing the rest of the setting", async () => {
    m.policy.mockRejectedValueOnce(new Error("column does not exist")).mockResolvedValueOnce({ enabled: false, addedHosts: ["qa.acme.com"] });
    expect(await readPreviewPolicy("org1")).toEqual({ enabled: false, addedHosts: ["qa.acme.com"], screenshots: false });
  });
});
