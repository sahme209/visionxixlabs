/**
 * Reads deployed commits' titles and authors from GitHub for the app page (read-only, best-effort, bounded in time).
 * Kernel: hostingCommitInfo.ts. Switch off with V19_HOSTING_COMMIT_INFO=off.
 */
import { listCommitSummaries } from "@/lib/connectors/github/githubWriteClient";
import { resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { CommitInfoCache, commitTitle, planLookups, type CommitInfo, type WantedCommit } from "./hostingCommitInfo";

const cache = new CommitInfoCache();
const keyOf = (repo: string, sha: string) => `${repo.toLowerCase()}@${sha}`;

/** Titles for the wanted commits, keyed "owner/repo@sha" (lowercase repo). Never throws; waits at most `budgetMs`. */
export async function commitInfoFor(organizationId: string, wanted: WantedCommit[], budgetMs = 2500): Promise<Map<string, CommitInfo>> {
  const out = new Map<string, CommitInfo>();
  if (process.env.V19_HOSTING_COMMIT_INFO === "off") return out;
  const now = Date.now();
  const missing: WantedCommit[] = [];
  for (const w of wanted) {
    const hit = cache.get(w.repo, w.sha, now);
    if (hit) out.set(keyOf(w.repo, w.sha), hit);
    else if (hit === undefined) missing.push(w);
  }
  if (!missing.length) return out;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budgetMs);
  try {
    const plan = planLookups(missing);
    const tokens = new Map<string, Promise<string | null>>();
    const tokenFor = (repo: string) => {
      if (!tokens.has(repo)) {
        const [owner, name] = repo.split("/");
        tokens.set(repo, resolveTenantScopedToken(organizationId, { owner, repo: name }).then((t) => (t?.ok ? t.token : null)).catch(() => null));
      }
      return tokens.get(repo)!;
    };
    const learn = (repo: string, list: Array<{ sha: string; message: string; author: string | null }>) => {
      for (const c of list) { const info = { title: commitTitle(c.message), author: c.author }; cache.set(repo, c.sha, info, Date.now()); out.set(keyOf(repo, c.sha), info); }
    };
    const ask = async (repo: string, ref: string, single: boolean) => {
      const token = await tokenFor(repo);
      if (!token || controller.signal.aborted) return false;
      const [owner, name] = repo.split("/");
      const r = await listCommitSummaries({ owner, repo: name, ref, installationToken: token, signal: controller.signal, single }).catch(() => null);
      if (r?.ok) learn(repo, r.data);
      return Boolean(r?.ok);
    };
    await Promise.all(plan.branches.map((b) => ask(b.repo, b.branch, false)));
    const singles = plan.singles((repo, sha) => out.has(keyOf(repo, sha)));
    await Promise.all(singles.map(async (s) => {
      // Remember a commit GitHub couldn't answer for only when the question was really asked (not cut off).
      const ok = await ask(s.repo, s.sha, true);
      if (!ok && !controller.signal.aborted) cache.set(s.repo, s.sha, null, Date.now());
    }));
  } catch { /* best-effort: deployments show without titles */ } finally { clearTimeout(timer); }
  return out;
}
