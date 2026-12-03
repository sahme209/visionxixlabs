/**
 * Feed triggers: deploy when a new image version arrives in an image feed (Octopus "external feed
 * triggers", Harness "artifact triggers").
 *
 * V19 deploys commits, not loose images, so a feed trigger only deploys an image CI built: the new
 * version's digest must have been reported by CI as built from a commit (the build-once digest), and the
 * repository must have a git tag with the image tag's name (or the same name with a leading "v") that
 * points at exactly that commit. The deploy then goes through one API key with an explicit
 * `deploy:request` scope, as that key's owner, on the same governed path as POST /api/v1/deployments:
 * every gate applies unchanged and there is no emergency bypass.
 *
 * The first check only records the newest matching version as the starting point, so adding a trigger
 * never deploys what is already in the registry. Each digest deploys at most once per trigger.
 *
 * This file holds the pure matching and the run loop; I/O comes in as dependencies so it can be tested
 * without a database, a registry or GitHub.
 */

import type { ImageVersion } from "@/lib/releaseops/imageFeeds";

export const MAX_FEED_TRIGGERS = 30;
/** Triggers checked per scheduled run; the oldest-checked go first. */
export const FEED_TRIGGERS_PER_RUN = 25;

const PATTERN = /^[A-Za-z0-9._*-]{1,128}$/;
const TAG = /^[\w][\w.-]{0,127}$/;
const SHA = /^[0-9a-f]{40}$/;

export function isValidTagPattern(pattern: string): boolean {
  return PATTERN.test(pattern) && !/\*\*/.test(pattern);
}

/** Whether an image tag matches a pattern where `*` stands for any run of characters (and nothing else is special). */
export function tagMatches(pattern: string, tag: string): boolean {
  if (!isValidTagPattern(pattern) || !TAG.test(tag)) return false;
  const re = new RegExp(`^${pattern.split("*").map((p) => p.replace(/[.\\+?^${}()|[\]-]/g, "\\$&")).join(".*")}$`);
  return re.test(tag);
}

/** The newest version with a tag matching the pattern, and that version's highest matching tag. */
export function newestMatching(versions: readonly ImageVersion[], pattern: string): { digest: string; tag: string } | null {
  for (const v of versions) {
    const tag = v.tags.find((t) => tagMatches(pattern, t));
    if (tag) return { digest: v.digest, tag };
  }
  return null;
}

/** Git tag names that may hold the commit for an image tag: the same name, then with a leading "v". */
export function gitTagCandidates(imageTag: string): string[] {
  return imageTag.startsWith("v") ? [imageTag] : [imageTag, `v${imageTag}`];
}

export function feedTriggerIdempotencyKey(triggerId: string, digest: string): string {
  return `feed-trigger:${triggerId}:${digest}`;
}

export interface FeedTriggerDraft { tagPattern: string }

/** Problems with a new feed trigger, in plain words; empty when it can be saved. */
export function validateFeedTrigger(d: FeedTriggerDraft): string[] {
  return isValidTagPattern(d.tagPattern) ? [] : ["Enter a tag pattern such as v* or 1.*: letters, digits, dots, hyphens, underscores and * only."];
}

/** Plain-words label for a feed trigger's last outcome. */
export function describeFeedTriggerOutcome(outcome: string | null): string {
  if (!outcome) return "Not checked yet";
  const known: Record<string, string> = {
    dispatched: "Deployment started",
    baseline: "Watching for versions newer than the current one",
    up_to_date: "No new version",
    no_matching_tag: "No tag matches the pattern",
    feed_unreadable: "The feed could not be read",
    not_built_by_ci: "Newest version wasn't reported by CI, so it isn't deployed",
    git_tag_missing: "No git tag with the image tag's name",
    git_tag_mismatch: "The git tag points at a different commit than CI built",
    github_unavailable: "GitHub could not be reached",
    deploy_approval_required: "Waiting for approval of this commit",
    outside_change_window: "Outside the change window",
    deployment_freeze_active: "Deployments are frozen",
    api_key_unusable: "API key revoked, expired or without deploy scope",
    api_key_owner_not_member: "The key's owner is no longer a member",
    deploy_not_permitted: "The key's owner can't deploy",
    deploy_failed: "Could not be started",
  };
  return known[outcome] ?? `Refused: ${outcome.replace(/_/g, " ")}`;
}

export interface FeedTriggerRow {
  id: string;
  organizationId: string;
  feedId: string;
  tagPattern: string;
  repositoryFullName: string;
  environmentId: string;
  apiKeyId: string;
  lastDigest: string | null;
}

export interface FeedTriggerResult {
  outcome: string;
  /** Set when the trigger has dealt with this digest and should not act on it again. */
  digest?: string;
  tag?: string;
  commitSha?: string;
  executionId?: string;
  /** True when a deploy was attempted (dispatched or refused by a gate). */
  attempted: boolean;
}

export interface FeedRunDeps {
  /** Due triggers, oldest-checked first. */
  dueTriggers(limit: number): Promise<FeedTriggerRow[]>;
  /** Newest-first versions of a feed in this workspace, or null when it can't be read or no longer exists. */
  readFeed(organizationId: string, feedId: string): Promise<ImageVersion[] | null>;
  /** The commit CI reported building this digest from, if any. */
  builtFrom(organizationId: string, digest: string): Promise<string | null>;
  /** The first candidate git tag that exists and the commit it points at; "unavailable" when GitHub failed. */
  gitTagCommit(organizationId: string, repositoryFullName: string, candidates: string[]): Promise<{ tag: string; commitSha: string } | null | "unavailable">;
  deploy(trigger: FeedTriggerRow, gitTag: string, idempotencyKey: string): Promise<{ outcome: string; executionId?: string; commitSha?: string }>;
  record(trigger: FeedTriggerRow, result: FeedTriggerResult, at: Date): Promise<void>;
  now(): Date;
}

/** Decide and act for one trigger. Never throws. */
export async function checkFeedTrigger(trigger: FeedTriggerRow, versions: ImageVersion[] | null, deps: Pick<FeedRunDeps, "builtFrom" | "gitTagCommit" | "deploy">): Promise<FeedTriggerResult> {
  if (!versions) return { outcome: "feed_unreadable", attempted: false };
  const pick = newestMatching(versions, trigger.tagPattern);
  if (!pick) return { outcome: "no_matching_tag", attempted: false };
  if (pick.digest === trigger.lastDigest) return { outcome: "up_to_date", attempted: false };
  // First check: remember where the feed is, never deploy what was already there.
  if (trigger.lastDigest === null) return { outcome: "baseline", digest: pick.digest, tag: pick.tag, attempted: false };
  try {
    const built = await deps.builtFrom(trigger.organizationId, pick.digest);
    if (!built || !SHA.test(built)) return { outcome: "not_built_by_ci", tag: pick.tag, attempted: false };
    const ref = await deps.gitTagCommit(trigger.organizationId, trigger.repositoryFullName, gitTagCandidates(pick.tag));
    if (ref === "unavailable") return { outcome: "github_unavailable", tag: pick.tag, attempted: false };
    if (!ref) return { outcome: "git_tag_missing", tag: pick.tag, commitSha: built, attempted: false };
    if (ref.commitSha !== built) return { outcome: "git_tag_mismatch", tag: pick.tag, commitSha: built, attempted: false };
    let result: { outcome: string; executionId?: string; commitSha?: string };
    try {
      result = await deps.deploy(trigger, ref.tag, feedTriggerIdempotencyKey(trigger.id, pick.digest));
    } catch {
      result = { outcome: "deploy_failed" };
    }
    return { outcome: result.outcome, digest: pick.digest, tag: pick.tag, commitSha: result.commitSha ?? built, ...(result.executionId ? { executionId: result.executionId } : {}), attempted: true };
  } catch {
    return { outcome: "deploy_failed", tag: pick.tag, attempted: false };
  }
}

/** One scheduled pass: read each due trigger's feed once and act. Never throws. */
export async function runFeedTriggers(deps: FeedRunDeps): Promise<{ checked: number; attempted: number }> {
  let due: FeedTriggerRow[];
  try { due = await deps.dueTriggers(FEED_TRIGGERS_PER_RUN); } catch { return { checked: 0, attempted: 0 }; }
  const feeds = new Map<string, Promise<ImageVersion[] | null>>();
  let attempted = 0;
  for (const trigger of due.slice(0, FEED_TRIGGERS_PER_RUN)) {
    const key = `${trigger.organizationId}:${trigger.feedId}`;
    if (!feeds.has(key)) feeds.set(key, deps.readFeed(trigger.organizationId, trigger.feedId).catch(() => null));
    const result = await checkFeedTrigger(trigger, await feeds.get(key)!, deps);
    if (result.attempted) attempted++;
    try { await deps.record(trigger, result, deps.now()); } catch { /* best-effort */ }
  }
  return { checked: due.length, attempted };
}
