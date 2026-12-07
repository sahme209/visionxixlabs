// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  forgejoOrgs: vi.fn(async (): Promise<Array<{ organizationId: string }>> => []),
  githubOrgs: vi.fn(async (): Promise<Array<{ organizationId: string }>> => []),
  forgejo: vi.fn(async (_org: string, _opts: { signal: AbortSignal }) => ({ repositories: [] as unknown[] })),
  github: vi.fn(async (_org: string, _opts: { signal: AbortSignal }) => [] as unknown[]),
  sweep: vi.fn(async () => ({ timedOut: 1, expired: 0 })),
  compare: vi.fn(async () => 0),
  order: [] as string[],
}));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: "s" }) }));
vi.mock("@/lib/cron/cronAuth", () => ({ cronBearerMatches: (h: string | null) => h === "Bearer s" }));
vi.mock("@/lib/db", () => ({ prisma: {
  tenantIntegrationConnection: { findMany: m.forgejoOrgs },
  repository: { findMany: m.githubOrgs },
} }));
vi.mock("@/lib/integrations/forgejo/forgejoMergeCheckRun", () => ({ runForgejoMergeChecksForOrganization: m.forgejo }));
vi.mock("@/lib/connectors/github/githubMergeCheckRun", () => ({ runGithubMergeChecksForOrganization: m.github }));
vi.mock("@/lib/ci/ciJobs", () => ({ sweepCiJobs: m.sweep, compareFinishedCiJobs: m.compare }));

import { GET } from "../route";

const req = () => new NextRequest("https://v19.example.test/api/cron/forgejo-merge-checks", { headers: { authorization: "Bearer s" } });

describe("merge checks cron", () => {
  beforeEach(() => { vi.clearAllMocks(); m.order.length = 0; });

  it("runs the runner sweep before any merge check", async () => {
    m.sweep.mockImplementationOnce(async () => { m.order.push("sweep"); return { timedOut: 1, expired: 0 }; });
    m.forgejoOrgs.mockResolvedValueOnce([{ organizationId: "o1" }]);
    m.forgejo.mockImplementationOnce(async () => { m.order.push("forgejo"); return { repositories: [] }; });
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(m.order).toEqual(["sweep", "forgejo"]);
  });

  it("gives Forgejo a shorter deadline than the tick when GitHub workspaces are waiting", async () => {
    m.forgejoOrgs.mockResolvedValueOnce([{ organizationId: "f1" }]);
    m.githubOrgs.mockResolvedValueOnce([{ organizationId: "g1" }]);
    await GET(req());
    const forgejoSignal = m.forgejo.mock.calls[0]![1].signal;
    const githubSignal = m.github.mock.calls[0]![1].signal;
    expect(forgejoSignal).not.toBe(githubSignal);
  });

  it("uses the tick deadline for Forgejo when no GitHub workspace is waiting", async () => {
    m.forgejoOrgs.mockResolvedValueOnce([{ organizationId: "f1" }, { organizationId: "f2" }]);
    await GET(req());
    expect(m.forgejo.mock.calls[0]![1].signal).toBe(m.forgejo.mock.calls[1]![1].signal);
  });

  it("checks every workspace, in some order", async () => {
    m.githubOrgs.mockResolvedValueOnce([{ organizationId: "a" }, { organizationId: "b" }, { organizationId: "c" }]);
    const res = await GET(req());
    expect((await res.json()).githubWorkspaces).toBe(3);
    expect(m.github.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "b", "c"]);
  });

  it("refuses without the cron secret", async () => {
    const res = await GET(new NextRequest("https://v19.example.test/api/cron/forgejo-merge-checks"));
    expect(res.status).toBe(401);
    expect(m.sweep).not.toHaveBeenCalled();
  });
});
