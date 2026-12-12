import "server-only";
/**
 * Reads a promotion diff (lib/promotionDiff/promotionDiffKernel.ts) from V19's own records: the last
 * successful V19 deploy of the repository to each environment, the target's change window, V19 Flags and
 * V19 Secrets (names and versions only; ciphertext is never selected). The one outside read is GitHub's
 * compare between the two deployed commits (commits plus the changed files' text, so the Undo check can
 * read migrations). When that cannot be read, the code and database parts say "not known".
 */
import { prisma } from "@/lib/db";
import { evaluateChangeWindow, parseChangeWindowRule } from "@/lib/releaseops/environmentChangeWindow";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import type { UndoInputFile } from "@/lib/undoCheck/undoKernel";
import { servingNow } from "@/lib/watch/liveTruthStore";
import { buildPromotionDiff, type FlagSide, type PromotionCompare, type PromotionDiff, type PromotionEnvInput, type ServingSide } from "./promotionDiffKernel";

const GITHUB_TIMEOUT_MS = 8_000;
const SHA = /^[0-9a-f]{40}$/;

export type PromotionDiffResult = { ok: true; diff: PromotionDiff } | { ok: false; error: "environment_not_found" | "same_environment" | "invalid_repository" };

export async function compareCommits(organizationId: string, repository: string, base: string, head: string): Promise<PromotionCompare> {
  const ref = parseRepositoryFullName(repository.replace(/^github:/, ""));
  if (!ref) return { ok: false, note: "Not a GitHub repository V19 can compare." };
  const token = await resolveTenantScopedToken(organizationId, ref).catch(() => ({ ok: false as const }));
  if (!token.ok) return { ok: false, note: "GitHub isn't connected for this repository." };
  try {
    const res = await fetch(`https://api.github.com/repos/${ref.owner}/${ref.repo}/compare/${base}...${head}?per_page=250`, {
      headers: { Authorization: `Bearer ${token.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-promotion-diff/1.0" },
      cache: "no-store", signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, note: res.status === 404 ? "GitHub could not compare the two commits." : "GitHub did not answer the compare request." };
    const body = await res.json() as {
      ahead_by?: unknown; behind_by?: unknown; total_commits?: unknown;
      commits?: Array<{ sha?: unknown; commit?: { message?: unknown; author?: { name?: unknown } }; author?: { login?: unknown } | null }>;
      files?: Array<{ filename?: unknown; status?: unknown; patch?: unknown }>;
    };
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    const commits = (body.commits ?? []).map((c) => ({
      sha: typeof c.sha === "string" ? c.sha : "",
      message: typeof c.commit?.message === "string" ? c.commit.message : "",
      author: typeof c.author?.login === "string" ? c.author.login : typeof c.commit?.author?.name === "string" ? c.commit.author.name : null,
    })).filter((c) => c.sha).reverse(); // newest first
    const files: UndoInputFile[] = (body.files ?? []).filter((f) => typeof f.filename === "string").map((f) => ({
      path: f.filename as string, status: typeof f.status === "string" ? f.status : undefined, patch: typeof f.patch === "string" ? f.patch : null,
    }));
    return { ok: true, aheadBy: num(body.ahead_by), behindBy: num(body.behind_by), commits, files, truncated: files.length >= 300 || num(body.total_commits) > commits.length };
  } catch {
    return { ok: false, note: "GitHub did not answer in time." };
  }
}

export async function readPromotionDiff(organizationId: string, input: { fromEnvironmentId: string; toEnvironmentId: string; repository: string }, now = new Date()): Promise<PromotionDiffResult> {
  if (input.fromEnvironmentId === input.toEnvironmentId) return { ok: false, error: "same_environment" };
  const repository = input.repository.trim();
  if (!/^(github:)?[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) return { ok: false, error: "invalid_repository" };
  const plain = repository.replace(/^github:/, "");
  const envs = await prisma.environment.findMany({ where: { organizationId, id: { in: [input.fromEnvironmentId, input.toEnvironmentId] } }, select: { id: true, name: true, changeWindowRuleJson: true } });
  const fromEnv = envs.find((e) => e.id === input.fromEnvironmentId); const toEnv = envs.find((e) => e.id === input.toEnvironmentId);
  if (!fromEnv || !toEnv) return { ok: false, error: "environment_not_found" };

  const lastDeploy = (environmentId: string) => prisma.deploymentExecution.findFirst({
    where: { organizationId, environmentId, repositoryFullName: { in: [plain, `github:${plain}`] }, status: "completed", conclusion: "success", sourceCommitSha: { not: null } },
    orderBy: { createdAt: "desc" }, select: { sourceCommitSha: true, completedAt: true, createdAt: true },
  }).catch(() => null);
  const [fromRun, toRun] = await Promise.all([lastDeploy(fromEnv.id), lastDeploy(toEnv.id)]);

  const env = (e: typeof fromEnv, run: typeof fromRun): PromotionEnvInput => {
    const parsed = parseChangeWindowRule(e.changeWindowRuleJson ?? null);
    return {
      id: e.id, name: e.name,
      commit: run?.sourceCommitSha && SHA.test(run.sourceCommitSha) ? run.sourceCommitSha : null,
      deployedAt: run ? (run.completedAt ?? run.createdAt).toISOString() : null,
      window: parsed.kind === "unreadable" ? "unreadable" : evaluateChangeWindow(parsed, now),
    };
  };
  const from = env(fromEnv, fromRun); const to = env(toEnv, toRun);

  const [compare, flagRows, secretRows] = await Promise.all([
    from.commit && to.commit && from.commit !== to.commit ? compareCommits(organizationId, plain, to.commit, from.commit) : Promise.resolve(null),
    prisma.v19FlagState.findMany({ where: { organizationId, environmentId: { in: [from.id, to.id] } }, select: { flagId: true, environmentId: true, enabled: true, rolloutPercent: true, onVariant: true, offVariant: true } }).catch(() => []),
    prisma.releaseSecret.findMany({ where: { organizationId, environmentId: { in: [from.id, to.id, ""] } }, select: { name: true, environmentId: true, version: true } }).catch(() => []),
  ]);

  // Live truth, best-effort: an unreadable side says nothing rather than "matches".
  const serving = async (environmentId: string): Promise<ServingSide | null> => {
    const s = await servingNow(organizationId, environmentId, plain, now).catch(() => null);
    return s ? { service: s.service, verdict: s.truth.verdict, sentence: s.truth.sentence } : null;
  };
  const [servingFrom, servingTo] = await Promise.all([serving(from.id), serving(to.id)]);

  const flagIds = [...new Set(flagRows.map((r) => r.flagId))];
  const flagMeta = flagIds.length ? await prisma.v19Flag.findMany({ where: { organizationId, id: { in: flagIds }, archivedAt: null }, select: { id: true, key: true, name: true } }).catch(() => []) : [];
  const side = (flagId: string, environmentId: string): FlagSide | null => {
    const r = flagRows.find((x) => x.flagId === flagId && x.environmentId === environmentId);
    return r ? { enabled: r.enabled, rolloutPercent: r.rolloutPercent, onVariant: r.onVariant, offVariant: r.offVariant } : null;
  };
  const flags = flagMeta.map((f) => ({ key: f.key, name: f.name, from: side(f.id, from.id), to: side(f.id, to.id) }));

  const shared = secretRows.filter((s) => s.environmentId === "").map((s) => ({ name: s.name, version: s.version, shared: true }));
  const scoped = (environmentId: string) => [...secretRows.filter((s) => s.environmentId === environmentId).map((s) => ({ name: s.name, version: s.version, shared: false })),
    ...shared.filter((s) => !secretRows.some((x) => x.environmentId === environmentId && x.name === s.name))];

  return { ok: true, diff: buildPromotionDiff({ repository: plain, from, to, compare, flags, secrets: { from: scoped(from.id), to: scoped(to.id) }, serving: { from: servingFrom, to: servingTo } }) };
}
