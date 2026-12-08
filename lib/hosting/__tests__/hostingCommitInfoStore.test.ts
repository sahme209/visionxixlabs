import { beforeEach, describe, expect, it, vi } from "vitest";

const list = vi.fn();
const token = vi.fn();
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ listCommitSummaries: (i: unknown) => list(i) }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: (...a: unknown[]) => token(...a) }));

const sha = (c: string) => c.repeat(40);

describe("commitInfoFor", () => {
  beforeEach(() => { vi.resetModules(); list.mockReset(); token.mockReset(); token.mockResolvedValue({ ok: true, token: "t" }); });

  it("reads a branch once, then single commits, and serves later loads from memory", async () => {
    const { commitInfoFor } = await import("../hostingCommitInfoStore");
    list.mockImplementation(async (i: { ref: string; single?: boolean }) => i.single
      ? { ok: false, error: "404" }
      : { ok: true, data: [{ sha: sha("a"), message: "Add login\n\nbody", author: "dana" }] });
    const wanted = [{ repo: "acme/web", sha: sha("a"), branch: "main" }, { repo: "acme/web", sha: sha("b"), branch: "main" }];
    const first = await commitInfoFor("org", wanted);
    expect(first.get(`acme/web@${sha("a")}`)).toEqual({ title: "Add login", author: "dana" });
    expect(first.has(`acme/web@${sha("b")}`)).toBe(false);
    expect(list).toHaveBeenCalledTimes(2);
    const again = await commitInfoFor("org", wanted);
    expect(again.get(`acme/web@${sha("a")}`)?.title).toBe("Add login");
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("shows nothing and never throws when GitHub can't be asked", async () => {
    const { commitInfoFor } = await import("../hostingCommitInfoStore");
    token.mockResolvedValue({ ok: false });
    expect((await commitInfoFor("org", [{ repo: "acme/web", sha: sha("c"), branch: "main" }])).size).toBe(0);
    expect(list).not.toHaveBeenCalled();
  });

  it("gives up within its time budget", async () => {
    const { commitInfoFor } = await import("../hostingCommitInfoStore");
    list.mockImplementation((i: { signal: AbortSignal }) => new Promise((resolve) => i.signal.addEventListener("abort", () => resolve({ ok: false, error: "aborted" }))));
    const t0 = Date.now();
    expect((await commitInfoFor("org", [{ repo: "acme/web", sha: sha("d"), branch: "main" }], 50)).size).toBe(0);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("can be switched off", async () => {
    vi.stubEnv("V19_HOSTING_COMMIT_INFO", "off");
    const { commitInfoFor } = await import("../hostingCommitInfoStore");
    expect((await commitInfoFor("org", [{ repo: "acme/web", sha: sha("e"), branch: "main" }])).size).toBe(0);
    expect(token).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
