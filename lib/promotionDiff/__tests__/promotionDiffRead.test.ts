// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ envs: vi.fn(), exec: vi.fn(), flagStates: vi.fn(), flags: vi.fn(), secrets: vi.fn(), token: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findMany: m.envs }, deploymentExecution: { findFirst: m.exec },
  v19FlagState: { findMany: m.flagStates }, v19Flag: { findMany: m.flags }, releaseSecret: { findMany: m.secrets },
} }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({
  parseRepositoryFullName: (s: string) => { const [owner, repo] = s.split("/"); return owner && repo ? { owner, repo } : null; },
  resolveTenantScopedToken: m.token,
}));

import { readPromotionDiff } from "../promotionDiffRead";

const A = "a".repeat(40); const B = "b".repeat(40);
beforeEach(() => {
  vi.clearAllMocks();
  m.envs.mockResolvedValue([{ id: "stg", name: "Staging", changeWindowRuleJson: null }, { id: "prd", name: "Production", changeWindowRuleJson: null }]);
  m.exec.mockImplementation(({ where }: { where: { environmentId: string } }) => Promise.resolve({ sourceCommitSha: where.environmentId === "stg" ? A : B, completedAt: new Date("2026-12-07T00:00:00Z"), createdAt: new Date() }));
  m.flagStates.mockResolvedValue([]); m.flags.mockResolvedValue([]);
  m.secrets.mockResolvedValue([{ name: "STRIPE_KEY", environmentId: "stg", version: 2 }, { name: "SENTRY_DSN", environmentId: "", version: 1 }]);
  m.token.mockResolvedValue({ ok: true, token: "t" });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ahead_by: 1, behind_by: 0, total_commits: 1, commits: [{ sha: A, commit: { message: "Add export" }, author: { login: "dana" } }], files: [{ filename: "src/a.ts", status: "modified", patch: "+x" }] }) }));
});

describe("readPromotionDiff", () => {
  it("compares the two deployed commits and lists secrets by name, never selecting values", async () => {
    const r = await readPromotionDiff("o", { fromEnvironmentId: "stg", toEnvironmentId: "prd", repository: "acme/web" }, new Date("2026-12-07T12:00:00Z"));
    expect(r.ok && r.diff.code.state).toBe("ahead");
    expect(r.ok && r.diff.secrets.missingInTarget).toEqual(["STRIPE_KEY"]);
    expect(String((fetch as unknown as { mock: { calls: string[][] } }).mock.calls[0][0])).toContain(`compare/${B}...${A}`);
    expect(m.secrets.mock.calls[0][0].select).toEqual({ name: true, environmentId: true, version: true });
  });

  it("refuses the same environment twice and unknown environments", async () => {
    expect(await readPromotionDiff("o", { fromEnvironmentId: "stg", toEnvironmentId: "stg", repository: "acme/web" })).toEqual({ ok: false, error: "same_environment" });
    m.envs.mockResolvedValue([{ id: "stg", name: "Staging", changeWindowRuleJson: null }]);
    expect(await readPromotionDiff("o", { fromEnvironmentId: "stg", toEnvironmentId: "prd", repository: "acme/web" })).toEqual({ ok: false, error: "environment_not_found" });
  });

  it("says not known when GitHub is not connected", async () => {
    m.token.mockResolvedValue({ ok: false });
    const r = await readPromotionDiff("o", { fromEnvironmentId: "stg", toEnvironmentId: "prd", repository: "acme/web" });
    expect(r.ok && r.diff.verdict).toBe("not_known");
  });
});
