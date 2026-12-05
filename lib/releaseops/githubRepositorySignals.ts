/**
 * Live GitHub signals for one repository row: latest workflow run, open pull
 * request count and default-branch protection.
 *
 * The repository directory used to read only rows written by a manual cockpit
 * sync, and nothing ever recorded branch protection, so every repository showed
 * "No workflow recorded", protection "none" and 0 open pull requests. This reads
 * the same facts straight from GitHub. When a fact cannot be read, the result
 * carries a plain reason and how to fix it rather than a misleading zero.
 *
 * Pure: the caller passes `getJson` (already authenticated) so tests need no network.
 */

export type GithubGet = (path: string) => Promise<{ ok: true; body: unknown } | { ok: false; status: number }>;

export type SignalIssueCode =
  | "github_not_connected"
  | "repository_not_in_installation"
  | "permission_missing"
  | "repository_not_found"
  | "github_unavailable";

export interface SignalIssue { code: SignalIssueCode; reason: string; fix: string }

export type Signal<T> = { status: "live"; value: T } | { status: "unavailable"; issue: SignalIssue };

export interface LiveWorkflowRun {
  name: string;
  state: "queued" | "in_progress" | "completed";
  conclusion: string | null;
  startedAtIso: string | null;
  commitSha: string | null;
}

export interface RepositorySignals {
  workflow: Signal<{ latest: LiveWorkflowRun | null; totalRuns: number }>;
  pullRequests: Signal<{ open: number; capped: boolean }>;
  protection: Signal<{ defaultBranchProtected: boolean; codeownersPresent: boolean; prTemplatePresent: boolean }>;
}

const ISSUES: Record<SignalIssueCode, (what: string) => SignalIssue> = {
  github_not_connected: () => ({
    code: "github_not_connected",
    reason: "GitHub isn't connected to this workspace.",
    fix: "Connect GitHub in Settings → Git & PRs.",
  }),
  repository_not_in_installation: () => ({
    code: "repository_not_in_installation",
    reason: "V19 couldn't get GitHub access to this repository.",
    fix: "On GitHub, open Settings → GitHub Apps → V19 → Configure, make sure this repository is under Repository access, then refresh.",
  }),
  permission_missing: (what) => ({
    code: "permission_missing",
    reason: `The V19 GitHub App isn't allowed to read ${what} for this repository.`,
    fix: "On GitHub, open Settings → GitHub Apps → V19 and accept the requested read permissions.",
  }),
  repository_not_found: () => ({
    code: "repository_not_found",
    reason: "GitHub says this repository doesn't exist or was renamed.",
    fix: "Check the name on GitHub, then register the repository again.",
  }),
  github_unavailable: () => ({
    code: "github_unavailable",
    reason: "GitHub didn't answer in time.",
    fix: "Refresh the directory to try again.",
  }),
};

export function signalIssue(code: SignalIssueCode, what = "this data"): SignalIssue {
  return ISSUES[code](what);
}

function issueFor(status: number, what: string): SignalIssue {
  if (status === 403) return signalIssue("permission_missing", what);
  if (status === 404) return signalIssue("repository_not_found");
  return signalIssue("github_unavailable");
}

const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const STATES = new Set(["queued", "in_progress", "completed"]);

function toRun(raw: unknown): LiveWorkflowRun | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const status = typeof r.status === "string" ? r.status : "";
  // GitHub also reports waiting/requested/pending; they read as queued here.
  const state = (STATES.has(status) ? status : "queued") as LiveWorkflowRun["state"];
  const started = typeof r.run_started_at === "string" ? r.run_started_at : typeof r.created_at === "string" ? r.created_at : null;
  return {
    name: typeof r.name === "string" && r.name ? r.name : typeof r.display_title === "string" ? r.display_title : "Workflow",
    state,
    conclusion: typeof r.conclusion === "string" ? r.conclusion : null,
    startedAtIso: started && Number.isFinite(Date.parse(started)) ? new Date(started).toISOString() : null,
    commitSha: typeof r.head_sha === "string" && SHA.test(r.head_sha) ? r.head_sha.toLowerCase() : null,
  };
}

function names(body: unknown): string[] {
  return Array.isArray(body)
    ? body.flatMap((e) => (e && typeof e === "object" && typeof (e as { name?: unknown }).name === "string" ? [(e as { name: string }).name] : []))
    : [];
}

const PR_TEMPLATE = /^pull_request_template(\.md|\.txt)?$/i;

export async function readGithubRepositorySignals(input: {
  get: GithubGet; owner: string; repo: string; defaultBranch: string;
}): Promise<RepositorySignals> {
  const base = `/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
  const [runs, pulls, branch, dotGithub, root] = await Promise.all([
    input.get(`${base}/actions/runs?per_page=1&exclude_pull_requests=true`),
    input.get(`${base}/pulls?state=open&per_page=100`),
    input.defaultBranch ? input.get(`${base}/branches/${encodeURIComponent(input.defaultBranch)}`) : Promise.resolve({ ok: false as const, status: 404 }),
    input.get(`${base}/contents/.github`),
    input.get(`${base}/contents`),
  ]);

  let workflow: RepositorySignals["workflow"];
  if (runs.ok) {
    const body = runs.body as { workflow_runs?: unknown; total_count?: unknown };
    const list = Array.isArray(body?.workflow_runs) ? body.workflow_runs : [];
    workflow = { status: "live", value: { latest: toRun(list[0]), totalRuns: typeof body?.total_count === "number" ? body.total_count : list.length } };
  } else {
    workflow = { status: "unavailable", issue: issueFor(runs.status, "Actions") };
  }

  const pullRequests: RepositorySignals["pullRequests"] = pulls.ok && Array.isArray(pulls.body)
    ? { status: "live", value: { open: pulls.body.length, capped: pulls.body.length >= 100 } }
    : { status: "unavailable", issue: issueFor(pulls.ok ? 0 : pulls.status, "pull requests") };

  let protection: RepositorySignals["protection"];
  // A missing .github folder is a normal 404, not a failure.
  const contentsFailed = [dotGithub, root].find((r) => !r.ok && r.status !== 404);
  if (!branch.ok) {
    protection = { status: "unavailable", issue: input.defaultBranch ? issueFor(branch.status, "branches") : signalIssue("repository_not_found") };
  } else if (contentsFailed && !contentsFailed.ok) {
    protection = { status: "unavailable", issue: issueFor(contentsFailed.status, "repository contents") };
  } else {
    const github = dotGithub.ok ? names(dotGithub.body) : [];
    const top = root.ok ? names(root.body) : [];
    protection = {
      status: "live",
      value: {
        defaultBranchProtected: (branch.body as { protected?: unknown })?.protected === true,
        codeownersPresent: github.includes("CODEOWNERS") || top.includes("CODEOWNERS"),
        prTemplatePresent: github.some((n) => PR_TEMPLATE.test(n)) || top.some((n) => PR_TEMPLATE.test(n)) || github.includes("PULL_REQUEST_TEMPLATE"),
      },
    };
  }
  return { workflow, pullRequests, protection };
}

/** Same rule as the recorded classifier: protected + CODEOWNERS + PR template is strong. */
export function classifyLiveProtection(v: { defaultBranchProtected: boolean; codeownersPresent: boolean; prTemplatePresent: boolean }): "strong" | "weak" | "none" {
  if (!v.defaultBranchProtected) return "none";
  return v.codeownersPresent && v.prTemplatePresent ? "strong" : "weak";
}

/** Every signal unavailable for the same reason (e.g. no token for this repository). */
export function allUnavailable(issue: SignalIssue): RepositorySignals {
  return {
    workflow: { status: "unavailable", issue },
    pullRequests: { status: "unavailable", issue },
    protection: { status: "unavailable", issue },
  };
}
