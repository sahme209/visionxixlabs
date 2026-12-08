// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), read: vi.fn(), list: vi.fn(), record: vi.fn(), decide: vi.fn(), sessionRecord: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/reach/reachRead", () => ({ readReach: m.read }));
vi.mock("@/lib/reach/reachStore", () => ({ listReachRecords: m.list, recordReachAfterDecision: m.record }));
vi.mock("@/lib/releaseops/decideDeployApproval", () => ({ decideDeployApproval: m.decide }));
vi.mock("@/lib/db", () => ({ prisma: { desktopSessionRecord: { findFirst: m.sessionRecord } } }));

import { GET } from "../route";
import { reachFixture } from "@/lib/reach/__tests__/reachFixtures";
import { POST as DECIDE } from "../../deploy-approvals/[id]/decide/route";

const get = (q: string) => GET(new NextRequest(`http://x/api/desktop/reach${q}`));

beforeEach(() => {
  vi.clearAllMocks();
  m.session.mockResolvedValue({ id: "s1", userId: "u1", organizationId: "o", role: "admin", credentialKind: "desktop_session" });
  m.list.mockResolvedValue([]);
  m.sessionRecord.mockResolvedValue({ issuedAt: new Date() });
});

describe("GET /api/desktop/reach", () => {
  it("needs a desktop session", async () => {
    m.session.mockResolvedValue(null);
    expect((await get("?approval=a1")).status).toBe(401);
  });

  it("refuses a missing or malformed subject", async () => {
    expect((await get("")).status).toBe(400);
    expect((await get("?approval=../x")).status).toBe(400);
    expect(m.read).not.toHaveBeenCalled();
  });

  it("reads the reach in the session's own workspace", async () => {
    m.read.mockResolvedValue({ digest: "d".repeat(64) });
    const body = await (await get("?gateway=gw_1")).json();
    expect(m.read).toHaveBeenCalledWith("o", { kind: "gateway", id: "gw_1" }, expect.any(Date), {});
    expect(body).toEqual({ ok: true, data: { reach: { digest: "d".repeat(64) }, records: [] } });
  });

  it("gives the row's one line without the GitHub compare", async () => {
    m.read.mockResolvedValue(reachFixture());
    const body = await (await get("?glance=1&approval=a1")).json();
    expect(m.read).toHaveBeenCalledWith("o", { kind: "approval", id: "a1" }, expect.any(Date), { code: false });
    expect(body.data.glance.headline).toMatch(/^Reaches /);
    expect(body.data.reach).toBeUndefined();
  });

  it("reads the glances for a whole queue in one call, leaving out what it can't read", async () => {
    m.read.mockImplementation(async (_o: string, ref: { id: string }) => (ref.id === "gone" ? null : reachFixture()));
    m.list.mockResolvedValue([{ subjectId: "a1", decision: "approve", seen: "same" }, { subjectId: "a2", decision: "reject", seen: "same" }]);
    const body = await (await get("?glances=a1,gone,../x,a1")).json();
    expect(m.read).toHaveBeenCalledTimes(2);
    expect(m.read).toHaveBeenCalledWith("o", { kind: "approval", id: "a1" }, expect.any(Date), { code: false });
    expect(Object.keys(body.data.glances)).toEqual(["a1"]);
    expect(body.data.glances.a1.records).toHaveLength(1);
    expect((await get("?glances=../x")).status).toBe(400);
  });

  it("caps a glance batch at 20 approvals", async () => {
    m.read.mockResolvedValue(reachFixture());
    await get(`?glances=${Array.from({ length: 30 }, (_, i) => `a${i}`).join(",")}`);
    expect(m.read).toHaveBeenCalledTimes(20);
  });

  it("lists only the recorded reach for decided requests", async () => {
    m.list.mockResolvedValue([{ subjectId: "a1", decision: "approve", seen: "same", by: "Dana" }]);
    const body = await (await get("?records=a1,../x,a2")).json();
    expect(m.list).toHaveBeenCalledWith("o", ["a1", "a2"]);
    expect(m.read).not.toHaveBeenCalled();
    expect(body.data.records).toHaveLength(1);
    expect((await get("?records=../x")).status).toBe(400);
  });

  it("says not found for another workspace's approval", async () => {
    m.read.mockResolvedValue(null);
    expect((await get("?approval=a1")).status).toBe(404);
  });
});

describe("POST /api/desktop/deploy-approvals/{id}/decide records the reach", () => {
  const decide = (body: unknown) => DECIDE(new NextRequest("http://x/api/desktop/deploy-approvals/a1/decide", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "a1" }) });

  it("records it with the digest the approver was shown", async () => {
    m.decide.mockResolvedValue({ ok: true, status: "approved", approvals: 1, requiredApprovals: 1 });
    expect((await decide({ decision: "approve", note: "looks fine", reachDigest: "e".repeat(64) })).status).toBe(200);
    expect(m.record).toHaveBeenCalledWith({ organizationId: "o", userId: "u1", subject: { kind: "approval", id: "a1" }, decision: "approve", seenDigest: "e".repeat(64) });
  });

  it("records nothing when the decision was refused", async () => {
    m.decide.mockResolvedValue({ ok: false, httpStatus: 403, error: "not_in_approver_group" });
    expect((await decide({ decision: "approve", note: "x" })).status).toBe(403);
    expect(m.record).not.toHaveBeenCalled();
  });
});
