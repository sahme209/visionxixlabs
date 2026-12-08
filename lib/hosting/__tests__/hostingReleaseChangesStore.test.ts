import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const compare = vi.fn();
const token = vi.fn();
const findFirst = vi.fn();
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ compareCommits: (i: unknown) => compare(i) }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: (...a: unknown[]) => token(...a) }));
vi.mock("@/lib/db", () => ({ prisma: { hostingRollout: { findFirst: (a: unknown) => findFirst(a) }, environment: { findFirst: async () => ({ name: "Production" }) } } }));

const sha = (c: string) => c.repeat(40);
const row = (id: string, s: string, repo = "acme/web") => ({ id, environmentId: "env1", repositoryFullName: repo, commitSha: sha(s), createdAt: new Date("2026-12-08T10:00:00Z") });

describe("releaseChanges", () => {
  beforeEach(() => { vi.resetModules(); compare.mockReset(); token.mockReset(); findFirst.mockReset(); token.mockResolvedValue({ ok: true, token: "t" }); delete process.env.V19_HOSTING_RELEASE_CHANGES; });

  it("compares with the release before in the environment and remembers the answer", async () => {
    const { releaseChanges } = await import("../hostingReleaseChangesStore");
    findFirst.mockImplementation(async (a: { where: { id?: string } }) => a.where.id ? row("r2", "b") : row("r1", "a"));
    compare.mockResolvedValue({ ok: true, data: { status: "ahead", aheadBy: 1, behindBy: 0, commits: [{ sha: sha("b"), message: "Fix login", author: "dana" }], files: [] } });
    const v = await releaseChanges("org", "app", "r2", null);
    expect(v?.verdict).toBe("forward");
    expect(v?.against?.id).toBe("r1");
    expect(v?.compareUrl).toBe(`https://github.com/acme/web/compare/${sha("a")}...${sha("b")}`);
    // The previous-release query stays in the same environment and skips rolled-back canaries.
    const prevQuery = findFirst.mock.calls[1]![0] as { where: Record<string, unknown> };
    expect(prevQuery.where).toMatchObject({ environmentId: "env1", kind: "release", OR: [{ canaryState: null }, { canaryState: { not: "rolled_back" } }] });
    await releaseChanges("org", "app", "r2", null);
    expect(compare).toHaveBeenCalledTimes(1);
  });

  it("asks the other way for a rollback so the leaving commits can be named", async () => {
    const { releaseChanges } = await import("../hostingReleaseChangesStore");
    findFirst.mockImplementation(async (a: { where: { id?: string } }) => a.where.id === "old" ? row("old", "a") : row("live", "c"));
    compare.mockImplementation(async (i: { base: string }) => i.base === sha("c")
      ? { ok: true, data: { status: "behind", aheadBy: 0, behindBy: 1, commits: [], files: [] } }
      : { ok: true, data: { status: "ahead", aheadBy: 1, behindBy: 0, commits: [{ sha: sha("c"), message: "Break checkout", author: null }], files: [] } });
    const v = await releaseChanges("org", "app", "old", "live");
    expect(v?.verdict).toBe("back");
    expect(v?.removed[0]?.title).toBe("Break checkout");
  });

  it("is not known without GitHub access, and never compares another repository", async () => {
    const { releaseChanges } = await import("../hostingReleaseChangesStore");
    token.mockResolvedValue({ ok: false });
    findFirst.mockImplementation(async (a: { where: { id?: string } }) => a.where.id === "x" ? row("x", "a") : row("y", "b"));
    expect((await releaseChanges("org", "app", "x", "y"))?.reason).toBe("not_connected");
    findFirst.mockImplementation(async (a: { where: { id?: string } }) => a.where.id === "x" ? row("x", "a") : row("y", "b", "acme/other"));
    expect((await releaseChanges("org", "app", "x", "y"))?.verdict).toBe("other_repo");
    expect(compare).not.toHaveBeenCalled();
  });

  it("says first release, refuses bad ids and unknown releases", async () => {
    const { releaseChanges } = await import("../hostingReleaseChangesStore");
    findFirst.mockImplementation(async (a: { where: { id?: string } }) => a.where.id ? row("r1", "a") : null);
    expect((await releaseChanges("org", "app", "r1", null))?.sentence).toBe("The first release in Production; nothing before it to compare with.");
    expect(await releaseChanges("org", "app", "../x", null)).toBeNull();
    findFirst.mockResolvedValue(null);
    expect(await releaseChanges("org", "app", "r9", null)).toBeNull();
  });

  it("can be switched off", async () => {
    const { releaseChanges } = await import("../hostingReleaseChangesStore");
    process.env.V19_HOSTING_RELEASE_CHANGES = "off";
    findFirst.mockImplementation(async (a: { where: { id?: string } }) => a.where.id === "x" ? row("x", "a") : row("y", "b"));
    expect((await releaseChanges("org", "app", "x", "y"))?.reason).toBe("off");
  });
});
