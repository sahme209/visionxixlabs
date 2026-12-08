/**
 * Dependency change review: the rule pack, report types and verdict labels. Kept apart from the parsers so
 * Reach (which the desktop app also compiles) imports only these types and labels. Pure: no I/O.
 */

export type DepSeverity = "critical" | "high" | "medium" | "low";
export type DepAction = "block" | "warn" | "off";
export type DepVerdict = "stop" | "look" | "routine" | "not_checked";
export type DepEcosystem = "npm" | "cargo" | "go" | "pip";
export type DepSource = "registry" | "other_registry" | "git" | "url" | "file";

export const DEP_RULES = {
  "checksum-changed": { severity: "critical", action: "block", label: "Same version, different bytes", fix: "A published version should never change. Find out why the checksum moved before anything installs it; regenerate the lockfile from the registry and compare." },
  "git-source": { severity: "high", action: "warn", label: "Installs from a Git repository", fix: "Code from a branch or commit skips the registry's checks. Pin a full commit hash, or publish the package to your registry." },
  "url-source": { severity: "high", action: "warn", label: "Installs from a web address", fix: "A tarball from a web address can change under the same name. Use the registry, or pin it by checksum." },
  "file-source": { severity: "medium", action: "warn", label: "Installs from a local path", fix: "A path inside the repository or the build machine is not a published release; make sure the build uses the reviewed copy." },
  "other-registry": { severity: "medium", action: "warn", label: "Comes from another registry", fix: "Check this registry is one your company uses. List it on the environment with a dep-registry: tag so V19 stops asking." },
  "install-script": { severity: "high", action: "warn", label: "Runs code when installed", fix: "An install script runs on every developer machine and build server. Check what it does, or install with scripts switched off." },
  "major-bump": { severity: "medium", action: "warn", label: "Major version upgrade", fix: "A major version may change behaviour on purpose. Read its release notes for breaking changes and make sure the tests cover the parts you use." },
  "downgrade": { severity: "medium", action: "warn", label: "Goes back to an older version", fix: "An older version can bring back fixed bugs and known vulnerabilities. Say why in the change reason." },
  "new-direct": { severity: "low", action: "warn", label: "New direct dependency", fix: "Check who maintains it, its licence and whether the code base needs it." },
} as const satisfies Record<string, { severity: DepSeverity; action: Exclude<DepAction, "off">; label: string; fix: string }>;
export type DepRule = keyof typeof DEP_RULES;
export const DEP_RULE_IDS = Object.keys(DEP_RULES) as DepRule[];

export interface DepFinding {
  rule: DepRule;
  severity: DepSeverity;
  action: Exclude<DepAction, "off">;
  ecosystem: DepEcosystem;
  name: string;
  /** Version at the live commit, null when the package is new. */
  from: string | null;
  /** Version at the commit under review, null when the package goes away. */
  to: string | null;
  file: string;
  /** Plain words: what this change does. */
  why: string;
  fix: string;
}

export interface DepFile {
  path: string;
  ecosystem: DepEcosystem | null;
  state: "read" | "not_checked";
  note: string | null;
  /** Packages in the file at the commit under review (0 when not read). */
  packages: number;
}

/** One package whose versions differ between the two commits. */
export interface DepChange {
  ecosystem: DepEcosystem;
  name: string;
  change: "added" | "removed" | "upgraded" | "downgraded" | "changed";
  from: string | null;
  to: string | null;
  direct: boolean;
  file: string;
}

export interface DepReviewReport {
  verdict: DepVerdict;
  files: DepFile[];
  /** Direct dependencies first, then by name. Capped at DEP_MAX_CHANGES; counts cover all of them. */
  changes: DepChange[];
  /** Most serious first; only what the change introduces. */
  findings: DepFinding[];
  counts: { added: number; removed: number; upgraded: number; downgraded: number; majors: number; block: number; warn: number };
  /** Rules switched off or changed by environment tags, and registries listed there, for the record. */
  policy: { off: DepRule[]; changed: Array<{ rule: DepRule; action: Exclude<DepAction, "off"> }>; registries: string[] };
  sentence: string;
}

export interface DepInputFile {
  path: string;
  /** Text at the live commit; null when the file did not exist there. */
  before: string | null;
  /** Text at the commit under review; null when the change removes the file. */
  after: string | null;
  /** Why the text could not be fetched; the file is then "not checked". */
  unreadable?: string | null;
}

export const DEP_VERDICT_LABEL: Record<DepVerdict, string> = {
  stop: "Dependencies: policy says stop",
  look: "Dependencies: worth a look",
  routine: "Dependencies: nothing unusual found",
  not_checked: "Dependencies: not checked",
};
