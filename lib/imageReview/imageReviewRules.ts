/**
 * Dockerfile change review: the rule pack, report types and verdict labels. Kept apart from the Dockerfile reader so
 * Reach (which the desktop app also compiles) imports only these types and labels. Pure: no I/O.
 */

export type DfSeverity = "critical" | "high" | "medium" | "low";
export type DfAction = "block" | "warn" | "off";
export type DfVerdict = "stop" | "look" | "routine" | "not_checked";

export const DF_RULES = {
  "secret-in-image": { severity: "critical", action: "block", label: "Writes a secret into the image", fix: "A value set with ENV or ARG stays in the image and its history, where anyone who can pull the image can read it. Pass it at build time with RUN --mount=type=secret, or at run time from the environment." },
  "curl-pipe-shell": { severity: "high", action: "warn", label: "Runs a script straight from the internet", fix: "Whatever that address serves when the image is built is run with no check. Download the file, check its SHA-256, then run it, or install the tool from a package with a fixed version." },
  "tls-off": { severity: "high", action: "warn", label: "Turns off download checks", fix: "Without certificate or signature checks, anyone on the network path can swap what the build downloads. Remove the flag and add the missing certificate or key instead." },
  "runs-as-root": { severity: "high", action: "warn", label: "Container runs as root", fix: "If the app is broken into, root inside the container makes escaping it easier. Add a user and end the final stage with USER <name>." },
  "base-latest": { severity: "medium", action: "warn", label: "Base image has no fixed version", fix: "latest (or no tag) can mean a different image each time the release is built. Name a version, and pin its digest (@sha256:…) as well." },
  "base-unpinned": { severity: "medium", action: "warn", label: "Base image not pinned to a digest", fix: "A tag can be moved to a different image. Add @sha256:… after the tag so every build starts from the same bytes." },
  "base-registry": { severity: "medium", action: "warn", label: "Base image comes from a different registry", fix: "The same image name on another registry can be someone else's image. Check that the new registry is one your team trusts." },
  "base-older": { severity: "medium", action: "warn", label: "Base image goes back to an older version", fix: "An older base image can bring back security fixes that were already shipped. Check that the downgrade is intended." },
  "add-remote": { severity: "medium", action: "warn", label: "Downloads a file without a checksum", fix: "ADD with an address fetches whatever is there at build time. Add --checksum=sha256:… so a changed file fails the build." },
  "base-major": { severity: "low", action: "warn", label: "Base image moves to a new major version", fix: "A new major version can change system libraries, default users and paths. Run the full tests on the built image before it goes out." },
  "new-port": { severity: "low", action: "warn", label: "Opens a new port", fix: "Check that the new port is meant to be reachable and that nothing listens on it by accident." },
} as const satisfies Record<string, { severity: DfSeverity; action: Exclude<DfAction, "off">; label: string; fix: string }>;
export type DfRule = keyof typeof DF_RULES;
export const DF_RULE_IDS = Object.keys(DF_RULES) as DfRule[];

export interface DfFinding {
  rule: DfRule;
  severity: DfSeverity;
  action: Exclude<DfAction, "off">;
  file: string;
  /** Stage name (FROM … AS name), "final stage", or null for the whole file. */
  stage: string | null;
  /** Plain words: what this change does. Never contains a secret's value. */
  why: string;
  fix: string;
}

export type DfUser = "root" | "non_root" | "not_set";

export interface DfFile {
  path: string;
  state: "read" | "not_checked";
  change: "added" | "changed" | "removed";
  note: string | null;
  /** Build stages at the commit under review. */
  stages: number;
  /** The image the final stage is built on (outside this file), or null when not known. */
  finalBase: string | null;
  /** Who the final stage runs as; null when the file is removed or unreadable. */
  user: DfUser | null;
}

/** One base image that changed: from → to, paired by image name. */
export interface DfBaseChange {
  file: string;
  from: string | null;
  to: string | null;
}

export interface DfReviewReport {
  verdict: DfVerdict;
  files: DfFile[];
  /** Most serious first; only what the change introduces. */
  findings: DfFinding[];
  bases: DfBaseChange[];
  counts: { block: number; warn: number };
  policy: { off: DfRule[]; changed: Array<{ rule: DfRule; action: Exclude<DfAction, "off"> }> };
  sentence: string;
}

export interface DfInputFile {
  path: string;
  /** Text at the live commit; null when the file did not exist there. */
  before: string | null;
  /** Text at the commit under review; null when the change removes the file. */
  after: string | null;
  /** Why the text could not be fetched; the file is then "not checked". */
  unreadable?: string | null;
}

export const DF_VERDICT_LABEL: Record<DfVerdict, string> = {
  stop: "Dockerfiles: policy says stop",
  look: "Dockerfiles: worth a look",
  routine: "Dockerfiles: nothing unusual found",
  not_checked: "Dockerfiles: not checked",
};
