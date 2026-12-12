import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  findFirst: vi.fn(async (): Promise<unknown> => null),
  append: vi.fn(async (): Promise<boolean> => true),
}));
vi.mock("@/lib/db", () => ({ prisma: { auditEvent: { findFirst: m.findFirst } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.append }));
vi.mock("../forgejoCode", () => ({ openCodeRepository: vi.fn() }));

import { autoRequestCodeOwners, autoRequestRecentPulls, REVIEW_REQUESTED_KIND } from "../reviewRequestServer";

const registered = { id: "repo1", owner: "acme", name: "api" };
const checkClient = {
  readCodeOwners: async () => ({ path: ".github/CODEOWNERS", text: "*.ts @dana @acme/platform\n", dialect: "github" as const }),
  listChangedFiles: async () => ["src/a.ts"],
  teamMembers: async () => ["lee", "author"],
};

function codeClient(reviews: Array<{ login: string; state: string; stale?: boolean }> = []) {
  return {
    requestReviewers: vi.fn(async () => undefined),
    listReviews: vi.fn(async () => reviews.map((review, id) => ({ id, body: "", commitId: null, submittedAt: null, stale: false, ...review }))),
  };
}

beforeEach(() => { m.findFirst.mockReset(); m.findFirst.mockResolvedValue(null); m.append.mockClear(); });

describe("autoRequestCodeOwners", () => {
  it("asks the code owners (teams expanded) except the author and anyone who reviewed, and records it once", async () => {
    const client = codeClient([{ login: "lee", state: "COMMENT" }]);
    const asked = await autoRequestCodeOwners({ organizationId: "org", registered, codeClient: client, checkClient, pull: { number: 7, baseRef: "main", authorLogin: "author", requestedReviewers: [] }, botLogin: "v19", userId: null });
    expect(asked).toEqual(["dana"]);
    expect(client.requestReviewers).toHaveBeenCalledWith(7, ["dana"]);
    expect(m.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: REVIEW_REQUESTED_KIND, detailJson: expect.objectContaining({ number: 7, logins: ["dana"], auto: true }) }));
  });
  it("never asks twice, and treats an unreadable record as already asked", async () => {
    m.findFirst.mockResolvedValueOnce({ id: "a1" });
    const client = codeClient();
    expect(await autoRequestCodeOwners({ organizationId: "org", registered, codeClient: client, checkClient, pull: { number: 7, baseRef: "main", authorLogin: "author" }, botLogin: null, userId: null })).toEqual([]);
    m.findFirst.mockRejectedValueOnce(new Error("db down"));
    expect(await autoRequestCodeOwners({ organizationId: "org", registered, codeClient: client, checkClient, pull: { number: 7, baseRef: "main", authorLogin: "author" }, botLogin: null, userId: null })).toEqual([]);
    expect(client.requestReviewers).not.toHaveBeenCalled();
  });
  it("asks nobody when a team can't be read", async () => {
    const client = codeClient();
    const asked = await autoRequestCodeOwners({ organizationId: "org", registered, codeClient: client, checkClient: { ...checkClient, teamMembers: async () => null }, pull: { number: 7, baseRef: "main", authorLogin: "author" }, botLogin: null, userId: null });
    expect(asked).toEqual([]);
    expect(client.requestReviewers).not.toHaveBeenCalled();
  });
});

describe("autoRequestRecentPulls", () => {
  it("only looks at open, non-draft pull requests opened in the last 15 minutes", async () => {
    const now = Date.parse("2026-12-12T10:00:00Z");
    const pull = (number: number, createdAt: string, draft = false) => ({ number, createdAt, draft, state: "open", baseRef: "main", authorLogin: "author", requestedReviewers: [] });
    const client = { ...codeClient(), listOpenPulls: async () => [pull(1, "2026-12-12T09:55:00Z"), pull(2, "2026-12-12T09:00:00Z"), pull(3, "2026-12-12T09:58:00Z", true)], tokenLogin: async () => "v19" };
    const count = await autoRequestRecentPulls({ organizationId: "org", registered, codeClient: client as never, checkClient, now });
    expect(count).toBe(1);
    expect(client.requestReviewers).toHaveBeenCalledTimes(1);
    expect(client.requestReviewers).toHaveBeenCalledWith(1, ["dana", "lee"]);
  });
});
