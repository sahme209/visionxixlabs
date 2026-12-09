/**
 * Workflow change review: the rule pack, report types and verdict labels. Kept apart from the YAML reader so
 * Reach (which the desktop app also compiles) imports only these types and labels. Pure: no I/O.
 */

export type WfSeverity = "critical" | "high" | "medium" | "low";
export type WfAction = "block" | "warn" | "off";
export type WfVerdict = "stop" | "look" | "routine" | "not_checked";

export const WF_RULES = {
  "untrusted-checkout": { severity: "critical", action: "block", label: "Runs pull request code with repository secrets", fix: "A workflow started by pull_request_target or workflow_run has the repository's secrets and a writable token. Checking out the pull request's own code there lets anyone who opens a pull request run code with them. Use the pull_request trigger for building and testing contributed code." },
  "write-all": { severity: "high", action: "warn", label: "Token can change everything", fix: "permissions: write-all lets every step push code, publish packages and change releases. List only the scopes the job needs, for example contents: read." },
  "id-token": { severity: "high", action: "warn", label: "Can ask for cloud credentials", fix: "id-token: write lets the job sign in to a cloud account that trusts this repository. Check which roles trust it and that only the deploy job asks for it." },
  "write-scope": { severity: "medium", action: "warn", label: "Token gains write access", fix: "Each write scope lets the job change something in the repository. Keep it on the one job that needs it, and read on the others." },
  "permissions-dropped": { severity: "medium", action: "warn", label: "Token limits removed", fix: "Without a permissions block the token gets the repository's default, which V19 cannot see. Put the block back, or set the default to read in the repository settings." },
  "script-injection": { severity: "high", action: "warn", label: "Untrusted text inside a script", fix: "A pull request title, branch name or comment can contain shell commands. Pass it through an environment variable (env: TITLE: ${{ … }}) and use \"$TITLE\" in the script." },
  "risky-trigger": { severity: "medium", action: "warn", label: "Starts from outside events", fix: "This trigger runs with the repository's secrets on events other people can cause. Make sure the jobs never run code or text those people control." },
  "unpinned-action": { severity: "medium", action: "warn", label: "Action not pinned to a commit", fix: "A tag like @v4 can be moved to different code. Pin the full 40-character commit hash and keep the tag as a comment." },
  "secrets-inherit": { severity: "medium", action: "warn", label: "Passes every secret on", fix: "secrets: inherit hands every repository and organisation secret to the called workflow. Pass only the ones it needs by name." },
  "new-secret": { severity: "low", action: "warn", label: "Uses a secret it did not use before", fix: "Check that this workflow and the jobs that read the secret are the ones that should have it." },
  "self-hosted-pr": { severity: "high", action: "warn", label: "Pull requests run on your own machines", fix: "Code from a pull request runs on a self-hosted runner that keeps state between jobs. Run pull request jobs on fresh machines, or only on branches people with write access push." },
} as const satisfies Record<string, { severity: WfSeverity; action: Exclude<WfAction, "off">; label: string; fix: string }>;
export type WfRule = keyof typeof WF_RULES;
export const WF_RULE_IDS = Object.keys(WF_RULES) as WfRule[];

export interface WfFinding {
  rule: WfRule;
  severity: WfSeverity;
  action: Exclude<WfAction, "off">;
  file: string;
  /** Job id, or null for the whole workflow. */
  job: string | null;
  /** Plain words: what this change does. */
  why: string;
  fix: string;
}

export interface WfFile {
  path: string;
  state: "read" | "not_checked";
  change: "added" | "changed" | "removed";
  note: string | null;
  /** Workflow name (or file name), and its jobs at the commit under review. */
  name: string;
  jobs: number;
  triggers: string[];
}

export interface WfReviewReport {
  verdict: WfVerdict;
  files: WfFile[];
  /** Most serious first; only what the change introduces. */
  findings: WfFinding[];
  /** Scopes the token gains, as "job: scope" (or "workflow: scope"). */
  gained: string[];
  /** Secrets referenced at the commit under review that were not before. */
  newSecrets: string[];
  counts: { block: number; warn: number };
  policy: { off: WfRule[]; changed: Array<{ rule: WfRule; action: Exclude<WfAction, "off"> }> };
  sentence: string;
}

export interface WfInputFile {
  path: string;
  /** Text at the live commit; null when the file did not exist there. */
  before: string | null;
  /** Text at the commit under review; null when the change removes the file. */
  after: string | null;
  /** Why the text could not be fetched; the file is then "not checked". */
  unreadable?: string | null;
}

export const WF_VERDICT_LABEL: Record<WfVerdict, string> = {
  stop: "Workflows: policy says stop",
  look: "Workflows: worth a look",
  routine: "Workflows: nothing unusual found",
  not_checked: "Workflows: not checked",
};
