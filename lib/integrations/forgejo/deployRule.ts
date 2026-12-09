/**
 * Deploy before merging, for V19 Code pull requests. Pure.
 *
 * GitHub can require a pull request's head commit to have deployed to chosen
 * environments before it merges, but only from GitHub's own deployment records.
 * Gitea and Forgejo can't require it at all. V19 can, from V19's own records of
 * what went out: each `merge:deployed:<slug>` tag on the environment a branch
 * deploys to names another environment of the workspace (up to 3), and the
 * special value `preview` names the pull request's own preview on V19 Hosting.
 * The head commit must have succeeded in each before the pull request merges.
 *
 * A successful deploy is a V19 governed deploy of that repository and exact
 * commit that completed with success, or a V19 Hosting release of it that
 * became healthy (and may since have been replaced). A preview counts only when
 * it is healthy for that pull request and commit now. Anything V19 can't read,
 * including an environment the tag names that no longer exists, never passes.
 */

export const DEPLOYED_TAG_PREFIX = "merge:deployed:" as const;
export const PREVIEW_TARGET = "preview" as const;
export const MAX_DEPLOY_TARGETS = 3;

const SLUG = /^[a-z0-9][a-z0-9_-]{0,62}$/;

/** What V19 found for one pull request's head commit. */
export interface DeploymentEvidence {
  /** False when any target couldn't be read; then the rule never passes. */
  complete: boolean;
  /** Targets (environment slugs, or `preview`) where the head commit succeeded. */
  deployed: readonly string[];
}

export const UNREADABLE_DEPLOYMENTS: DeploymentEvidence = { complete: false, deployed: [] };

function normalizeTarget(input: string): string | null {
  const value = input.trim().toLowerCase();
  return SLUG.test(value) ? value : null;
}

/** The targets an environment's tags require, in tag order. Malformed tags are ignored. */
export function deployTargetsFromTags(tags: readonly string[]): string[] {
  const targets: string[] = [];
  for (const tag of tags) {
    if (!tag.startsWith(DEPLOYED_TAG_PREFIX)) continue;
    const target = normalizeTarget(tag.slice(DEPLOYED_TAG_PREFIX.length));
    if (target && !targets.includes(target) && targets.length < MAX_DEPLOY_TARGETS) targets.push(target);
  }
  return targets;
}

export type DeployRuleInputError = "targets_invalid" | "too_many_targets" | "unknown_environment" | "same_environment";

/**
 * Checks what a person asked for against the workspace's environment slugs.
 * The environment can't require a deploy to itself.
 */
export function parseDeployRuleInput(input: unknown, known: { slugs: readonly string[]; self: string }):
  { ok: true; targets: string[] } | { ok: false; error: DeployRuleInputError } {
  if (!Array.isArray(input) || input.some((item) => typeof item !== "string")) return { ok: false, error: "targets_invalid" };
  const targets: string[] = [];
  for (const raw of input as string[]) {
    const target = normalizeTarget(raw);
    if (!target) return { ok: false, error: "targets_invalid" };
    if (target === known.self.toLowerCase()) return { ok: false, error: "same_environment" };
    if (target !== PREVIEW_TARGET && !known.slugs.some((slug) => slug.toLowerCase() === target)) return { ok: false, error: "unknown_environment" };
    if (!targets.includes(target)) targets.push(target);
  }
  if (targets.length > MAX_DEPLOY_TARGETS) return { ok: false, error: "too_many_targets" };
  return { ok: true, targets };
}

/** The tags with the deploy rule replaced; every other tag kept as it was. */
export function withDeployTargetTags(tags: readonly string[], targets: readonly string[]): string[] {
  return [...tags.filter((tag) => !tag.startsWith(DEPLOYED_TAG_PREFIX)), ...targets.map((target) => `${DEPLOYED_TAG_PREFIX}${target}`)];
}

export function sameDeployTargets(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().every((target, index) => target === [...b].sort()[index]);
}

/** Required targets the head commit hasn't succeeded in, or null when the evidence can't be trusted. */
export function missingDeployTargets(required: readonly string[], evidence: DeploymentEvidence | null | undefined): string[] | null {
  if (required.length === 0) return [];
  if (!evidence || !evidence.complete) return null;
  return required.filter((target) => !evidence.deployed.includes(target));
}

export function targetLabel(target: string, names?: Readonly<Record<string, string>>): string {
  if (target === PREVIEW_TARGET) return "its pull request preview";
  return names?.[target] ?? target;
}

/** One line for the settings list: "Off" or "Deploys first to Staging and its pull request preview". */
export function deployRuleLine(targets: readonly string[], names?: Readonly<Record<string, string>>): string {
  if (targets.length === 0) return "Off";
  const labels = targets.map((target) => targetLabel(target, names));
  const joined = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  return `Deploys first to ${joined}`;
}
