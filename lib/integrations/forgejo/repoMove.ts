/**
 * Moving a GitHub repository to V19 Code (pure, no IO).
 *
 * The move is one action with two modes:
 *  - rehearsal: copy everything (history, branches, tags, issues, pull requests, labels, milestones,
 *    releases, wiki) to V19 Code under a separate name, check the copy matches, and leave GitHub as
 *    the main copy. Nothing on GitHub changes. Run it as often as you like.
 *  - move: the same copy under the repository's own name, then protect its default branch with the
 *    V19 merge check, register it in V19 with the GitHub repository's deploy rules, and add a push
 *    mirror so every change on V19 Code reaches GitHub within minutes. GitHub becomes the backup;
 *    switching back is pointing clones at GitHub again and removing the mirror.
 *
 * This file decides what's ready, what needs work and what blocks the move, and builds the
 * requests sent to the server, so the IO layer (repoMoveRun.ts) only carries them out.
 */

export type MoveMode = "rehearsal" | "move";
export type ReadinessState = "ready" | "work" | "blocked";

export interface WorkflowFacts {
  path: string;
  /** Every runs-on label found in the file, lower-cased. */
  runsOn: string[];
}

export interface MoveReadinessInput {
  github: {
    fullName: string;
    private: boolean;
    archived: boolean;
    defaultBranch: string;
    sizeKb: number;
    hasWiki: boolean;
    openIssuesAndPulls: number;
    workflows: WorkflowFacts[];
    /** False when there were more workflow files than V19 reads. */
    workflowsComplete: boolean;
  };
  server: {
    connected: boolean;
    login: string | null;
    /** True when a repository with the target name already exists on V19 Code. */
    targetExists: boolean;
  };
  v19: {
    deployRules: number;
    /** The repository is on the workspace's do-not-move list (V19_CODE_MOVE_LOCKED_REPOS). */
    locked: boolean;
  };
  mode: MoveMode;
  target: { owner: string; name: string };
}

export interface ReadinessItem {
  id: string;
  state: ReadinessState;
  label: string;
  detail: string;
}

export interface MoveReadiness {
  canStart: boolean;
  items: ReadinessItem[];
}

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
const LARGE_KB = 2 * 1024 * 1024;
const HOSTED_ONLY = /^(macos|windows)/;

/** Names a target can take on V19 Code. */
export function validTarget(target: { owner: string; name: string }): boolean {
  return SEGMENT.test(target.owner) && SEGMENT.test(target.name) && !target.name.endsWith(".git");
}

/** The default name for a rehearsal copy, so it never collides with the real one. */
export function rehearsalName(name: string, now: Date): string {
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, "");
  return `${name}-rehearsal-${stamp}`.slice(0, 100);
}

/** Repositories that may not be moved (only rehearsed), from a comma-separated setting. */
export function lockedRepositories(setting: string | undefined): Set<string> {
  // V19's own code stays primary on GitHub until its owner says otherwise: locked unless the setting names the list explicitly.
  const value = setting === undefined ? "sahme209/visionxixlabs" : setting;
  return new Set(value.split(",").map((entry) => entry.trim().toLowerCase()).filter((entry) => /^[^/\s]+\/[^/\s]+$/.test(entry)));
}

/**
 * runs-on labels in a GitHub Actions workflow file. Reads `runs-on: x`, `runs-on: [x, y]` and the
 * block-list form; expressions (`${{ … }}`) are kept as written, so they show as needing a look.
 */
export function workflowRunners(text: string): string[] {
  const labels = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^\s*runs-on:\s*(.*)$/.exec(lines[i] ?? "");
    if (!match) continue;
    const value = (match[1] ?? "").replace(/\s+#.*$/, "").trim();
    if (value.startsWith("[")) {
      for (const part of value.replace(/^\[|\]$/g, "").split(",")) add(part);
    } else if (value) {
      add(value);
    } else {
      for (let j = i + 1; j < lines.length; j += 1) {
        const item = /^\s*-\s*(.+)$/.exec(lines[j] ?? "");
        if (!item) break;
        add(item[1] ?? "");
      }
    }
  }
  return [...labels].sort();

  function add(raw: string) {
    const label = raw.trim().replace(/^['"]|['"]$/g, "").toLowerCase();
    if (label) labels.add(label.slice(0, 120));
  }
}

export function assessRepoMove(input: MoveReadinessInput): MoveReadiness {
  const items: ReadinessItem[] = [];
  const { github, server, v19, mode, target } = input;

  items.push(server.connected
    ? { id: "server", state: "ready", label: "V19 Code server", detail: `Connected${server.login ? ` as ${server.login}` : ""}.` }
    : { id: "server", state: "blocked", label: "V19 Code server", detail: "Connect your V19 Code server first (above)." });

  if (!validTarget(target)) items.push({ id: "name", state: "blocked", label: "Name on V19 Code", detail: "Use letters, digits, dots, dashes and underscores." });
  else if (server.targetExists) items.push({ id: "name", state: "blocked", label: "Name on V19 Code", detail: `${target.owner}/${target.name} already exists on V19 Code. Pick another name, or delete it there first.` });
  else items.push({ id: "name", state: "ready", label: "Name on V19 Code", detail: `Will be created as ${target.owner}/${target.name}${github.private ? " (private)" : ""}.` });

  if (mode === "move" && v19.locked) {
    items.push({ id: "locked", state: "blocked", label: "Allowed to move", detail: `${github.fullName} is on this workspace's do-not-move list. You can still rehearse it.` });
  }
  if (github.archived) items.push({ id: "archived", state: "work", label: "Archived on GitHub", detail: "It's read-only on GitHub; the copy on V19 Code is a normal repository." });

  items.push(github.sizeKb > LARGE_KB
    ? { id: "size", state: "work", label: "Size", detail: `About ${Math.round(github.sizeKb / 1024)} MB. Copying can take several minutes; if it runs past five, V19 reports it unfinished and you can check again.` }
    : { id: "size", state: "ready", label: "Size", detail: `About ${Math.max(1, Math.round(github.sizeKb / 1024))} MB.` });

  items.push({ id: "content", state: "ready", label: "What's copied", detail: `Full history, every branch and tag, ${github.openIssuesAndPulls} open issues and pull requests (and closed ones), labels, milestones, releases${github.hasWiki ? " and the wiki" : ""}.` });

  const hosted = github.workflows.filter((workflow) => workflow.runsOn.some((label) => HOSTED_ONLY.test(label)));
  const expressions = github.workflows.filter((workflow) => workflow.runsOn.some((label) => label.includes("${{")));
  if (github.workflows.length === 0) items.push({ id: "ci", state: "ready", label: "CI", detail: "No GitHub Actions workflows." });
  else if (hosted.length > 0) items.push({ id: "ci", state: "work", label: "CI", detail: `${hosted.length} of ${github.workflows.length} workflows need macOS or Windows (${hosted.slice(0, 3).map((w) => w.path.split("/").pop()).join(", ")}). They keep running on GitHub through the backup copy until you add such a runner. The rest run on a Linux runner on your server.` });
  else if (expressions.length > 0) items.push({ id: "ci", state: "work", label: "CI", detail: `${expressions.length} workflows pick their runner from an expression; check each one runs on a Linux runner.` });
  else items.push({ id: "ci", state: "ready", label: "CI", detail: `${github.workflows.length} workflows, all Linux. V19 Code runs GitHub-style workflows unchanged on a runner on your server.` });
  if (!github.workflowsComplete) items.push({ id: "ci_more", state: "work", label: "CI", detail: "More workflow files than V19 reads at once; check the rest by hand." });

  if (mode === "move") {
    items.push(v19.deployRules > 0
      ? { id: "rules", state: "ready", label: "Deploy rules", detail: `${v19.deployRules} deploy rule${v19.deployRules === 1 ? "" : "s"} carried over, so the V19 merge check holds pull requests on V19 Code too.` }
      : { id: "rules", state: "work", label: "Deploy rules", detail: "No deploy rule yet: the merge check won't hold pull requests until you add one." });
    items.push({ id: "backup", state: "ready", label: "GitHub becomes the backup", detail: "A push mirror sends every change on V19 Code to GitHub. Needs a GitHub token with Contents: read and write on this repository (V19 passes it to your server and doesn't keep it)." });
    items.push({ id: "secrets", state: "work", label: "Secrets", detail: "GitHub never reveals secret values, so add your Actions secrets on V19 Code by hand before workflows need them." });
  } else {
    items.push({ id: "github", state: "ready", label: "GitHub", detail: "Nothing on GitHub changes. The rehearsal copy is for checking; delete it when you're done." });
  }

  return { canStart: !items.some((item) => item.state === "blocked"), items };
}

/** Body of POST /api/v1/repos/migrate. The token is GitHub's, used by the server for this copy only. */
export function migrateRequest(input: { cloneUrl: string; githubToken: string; owner: string; name: string; private: boolean; description: string; wiki: boolean }) {
  return {
    clone_addr: input.cloneUrl,
    service: "github",
    auth_token: input.githubToken,
    repo_owner: input.owner,
    repo_name: input.name,
    private: input.private,
    description: input.description.slice(0, 2048),
    mirror: false,
    wiki: input.wiki,
    issues: true,
    labels: true,
    milestones: true,
    pull_requests: true,
    releases: true,
    lfs: false,
  };
}

/** Body of POST /repos/{owner}/{repo}/branch_protections: no direct pushes, the V19 merge check required. */
export function protectionRequest(branch: string) {
  return {
    branch_name: branch,
    rule_name: branch,
    enable_push: false,
    enable_status_check: true,
    status_check_contexts: ["v19/merge-check"],
    required_approvals: 0,
    block_on_rejected_reviews: true,
    dismiss_stale_approvals: true,
  };
}

/** Body of POST /repos/{owner}/{repo}/push_mirrors: GitHub receives every change, on each push and hourly. */
export function pushMirrorRequest(input: { githubFullName: string; githubToken: string }) {
  return {
    remote_address: `https://github.com/${input.githubFullName}.git`,
    remote_username: "x-access-token",
    remote_password: input.githubToken,
    interval: "1h0m0s",
    sync_on_commit: true,
  };
}

export interface RefSet { branches: Record<string, string>; tags: Record<string, string> }

export interface CopyComparison {
  matches: boolean;
  branches: { total: number; missing: string[]; different: string[] };
  tags: { total: number; missing: string[]; different: string[] };
  /** False when either side had more refs than V19 reads; the comparison then covers what was read. */
  complete: boolean;
}

/** Every branch and tag on GitHub must be on V19 Code at the same commit. Extra refs on V19 Code don't matter. */
export function compareCopies(github: RefSet, copy: RefSet, complete: boolean): CopyComparison {
  const side = (from: Record<string, string>, to: Record<string, string>) => {
    const names = Object.keys(from).sort();
    return {
      total: names.length,
      missing: names.filter((name) => !(name in to)).slice(0, 20),
      different: names.filter((name) => name in to && to[name] !== from[name]).slice(0, 20),
    };
  };
  const branches = side(github.branches, copy.branches);
  const tags = side(github.tags, copy.tags);
  const matches = branches.missing.length === 0 && branches.different.length === 0 && tags.missing.length === 0 && tags.different.length === 0;
  return { matches, branches, tags, complete };
}
