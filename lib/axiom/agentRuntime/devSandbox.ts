/**
 * Build mode — "build freely in dev, ship governed".
 *
 * Pure kernel (no I/O). Decides whether one Agent write is a development
 * write that may run straight away, without a per-action approval:
 *
 *   - create a branch whose new name is an Agent working branch (v19/*),
 *   - commit to an Agent working branch,
 *   - open a pull request from an Agent working branch.
 *
 * Everything else stays a proposal that a person approves: deployments,
 * environments, deployment targets, identity providers, anything aimed at a
 * production environment, and any commit that touches CI/CD or repository
 * automation files (a workflow pushed to any branch can run with repository
 * secrets, which would be a path from dev to production credentials).
 *
 * Shipping tools (merge_github_pull_request, deploy_hosting_app) also run
 * in Build mode, because they carry their own gate on the exact commit:
 * a merge always needs green checks plus a person's approval in V19, and a
 * deploy to UAT, staging or production needs a person's approval. Only dev
 * and test deploys go straight through. The Agent can ask for an approval
 * but never decide one, so code still only reaches the default branch,
 * staging or production through a person.
 */

export const AGENT_WORK_BRANCH_PREFIXES = ["v19/", "axiom/"] as const;

export type DevSandboxDecision =
  | { kind: "run_now" }
  | { kind: "needs_approval"; reason: DevSandboxRefusal };

export type DevSandboxRefusal =
  | "build_mode_off"
  | "not_a_repository_write"
  | "not_an_agent_branch"
  | "protected_path"
  | "targets_production";

const REPOSITORY_WRITES = new Set([
  "create_github_branch",
  "commit_github_file",
  "commit_github_files",
  "open_github_pull_request",
]);

/** Tools whose execution enforces its own per-commit approval gate. */
export const SELF_GATED_SHIPPING_TOOLS: ReadonlySet<string> = new Set([
  "merge_github_pull_request",
  "deploy_hosting_app",
]);

export function isAgentWorkBranch(value: unknown): value is string {
  return typeof value === "string"
    && AGENT_WORK_BRANCH_PREFIXES.some(prefix => value.startsWith(prefix) && value.length > prefix.length);
}

/**
 * Paths whose change can alter what runs with repository or deployment
 * credentials. These always go through a reviewed proposal, even on an Agent
 * branch. Lower-cased and normalised before matching.
 */
export function isProtectedAutomationPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
  return normalized.startsWith(".github/")
    || normalized.startsWith(".gitlab-ci")
    || normalized.startsWith(".circleci/")
    || normalized.startsWith(".buildkite/")
    || normalized === "azure-pipelines.yml"
    || normalized === "jenkinsfile"
    || normalized === "codeowners"
    || normalized.startsWith(".v19/")
    || normalized.startsWith(".axiom/");
}

function committedPaths(toolName: string, args: Record<string, unknown>): string[] | null {
  if (toolName === "commit_github_file") return typeof args.path === "string" ? [args.path] : null;
  if (toolName !== "commit_github_files" || !Array.isArray(args.files)) return null;
  const paths = args.files.map(file => typeof file === "object" && file !== null && typeof (file as Record<string, unknown>).path === "string"
    ? (file as Record<string, unknown>).path as string : null);
  return paths.every((path): path is string => path !== null) ? paths : null;
}

export function classifyDevSandboxWrite(input: {
  toolName: string;
  args: Record<string, unknown>;
  /** Admin's workspace setting AND the requester chose Build mode. */
  buildModeAllowed: boolean;
  targetsProdEnvironment: boolean;
}): DevSandboxDecision {
  const { toolName, args } = input;
  if (!input.buildModeAllowed) return { kind: "needs_approval", reason: "build_mode_off" };
  if (SELF_GATED_SHIPPING_TOOLS.has(toolName)) return { kind: "run_now" };
  if (!REPOSITORY_WRITES.has(toolName)) return { kind: "needs_approval", reason: "not_a_repository_write" };
  if (input.targetsProdEnvironment) return { kind: "needs_approval", reason: "targets_production" };

  if (toolName === "create_github_branch") {
    return isAgentWorkBranch(args.newBranchName) && args.newBranchName !== args.baseBranch
      ? { kind: "run_now" }
      : { kind: "needs_approval", reason: "not_an_agent_branch" };
  }
  if (toolName === "open_github_pull_request") {
    return isAgentWorkBranch(args.head) && args.head !== args.base
      ? { kind: "run_now" }
      : { kind: "needs_approval", reason: "not_an_agent_branch" };
  }
  if (!isAgentWorkBranch(args.branch)) return { kind: "needs_approval", reason: "not_an_agent_branch" };
  const paths = committedPaths(toolName, args);
  if (!paths || paths.length === 0) return { kind: "needs_approval", reason: "not_a_repository_write" };
  if (paths.some(isProtectedAutomationPath)) return { kind: "needs_approval", reason: "protected_path" };
  return { kind: "run_now" };
}

export const DEV_SANDBOX_REFUSAL_TEXT: Record<DevSandboxRefusal, string> = {
  build_mode_off: "Build mode is off for this request, so this change needs an approval.",
  not_a_repository_write: "Only repository work on the Agent's own branches runs without an approval.",
  not_an_agent_branch: "This change is not on one of the Agent's own v19/ branches, so it needs an approval.",
  protected_path: "This change touches CI/CD or repository automation files, which always need an approval.",
  targets_production: "This change is aimed at production, so it needs an approval.",
};
