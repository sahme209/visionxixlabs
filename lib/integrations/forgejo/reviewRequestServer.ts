import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { forgejoErrorCode, type ForgejoApiError } from "./forgejoApi";
import type { CodePull, ForgejoCodeClient } from "./forgejoCodeClient";
import { collectCodeOwners, createForgejoMergeCheckClient, type ForgejoMergeCheckClient } from "./forgejoMergeCheckClient";
import { autoRequestDue, isLogin, MAX_REVIEW_REQUESTS, ownersToRequest } from "./reviewRequests";
import { openCodeRepository, type RegisteredCodeRepository } from "./forgejoCode";

/**
 * Asking people for a review on V19 Code pull requests: by hand from the
 * pull request page, and the code owners automatically when a pull request
 * opens (from V19 or the merge check run, once per pull request).
 */

export const REVIEW_REQUESTED_KIND = "forgejo.review_requested";
export const REVIEW_REQUEST_REMOVED_KIND = "forgejo.review_request_removed";

type CheckClientPart = Partial<Pick<ForgejoMergeCheckClient, "listChangedFiles" | "readCodeOwners" | "teamMembers">>;

async function audit(input: { organizationId: string; registered: Pick<RegisteredCodeRepository, "id" | "owner" | "name">; number: number; kind: string; logins: string[]; teams: string[]; auto: boolean; userId: string | null }) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId,
    kind: input.kind,
    subjectKind: "repository",
    subjectId: input.registered.id,
    summary: `${input.kind === REVIEW_REQUESTED_KIND ? (input.auto ? "Asked the code owners for a review on" : "Asked for a review on") : "Withdrew a review request on"} ${input.registered.owner}/${input.registered.name}#${input.number}: ${[...input.logins, ...input.teams.map((team) => `team ${team}`)].join(", ")}`,
    actorUserId: input.userId,
    detailJson: { number: input.number, logins: input.logins, teams: input.teams, auto: input.auto },
  }).catch(() => undefined);
}

/** Whether V19 already asked this pull request's code owners automatically. Unreadable counts as asked, so V19 never asks twice. */
async function alreadyAutoRequested(organizationId: string, repositoryId: string, number: number): Promise<boolean> {
  try {
    const row = await prisma.auditEvent.findFirst({
      where: { organizationId, subjectKind: "repository", subjectId: repositoryId, kind: REVIEW_REQUESTED_KIND, AND: [{ detailJson: { path: ["number"], equals: number } }, { detailJson: { path: ["auto"], equals: true } }] },
      select: { id: true },
    });
    return Boolean(row);
  } catch {
    return true;
  }
}

/**
 * Asks the code owners of a just-opened pull request for a review, once.
 * Never asks the author, V19's own account, or anyone already asked or who
 * already reviewed; asks nobody when the owners can't be read in full.
 */
export async function autoRequestCodeOwners(input: {
  organizationId: string;
  registered: Pick<RegisteredCodeRepository, "id" | "owner" | "name">;
  codeClient: Pick<ForgejoCodeClient, "requestReviewers" | "listReviews">;
  checkClient: CheckClientPart;
  pull: Pick<CodePull, "number" | "baseRef" | "authorLogin" | "requestedReviewers">;
  botLogin: string | null;
  userId: string | null;
}): Promise<string[]> {
  if (await alreadyAutoRequested(input.organizationId, input.registered.id, input.pull.number)) return [];
  const owners = await collectCodeOwners(input.checkClient, { number: input.pull.number, targetBranch: input.pull.baseRef }).catch(() => null);
  const reviews = await input.codeClient.listReviews(input.pull.number).catch(() => null);
  if (!reviews) return [];
  const logins = ownersToRequest({
    owners,
    author: input.pull.authorLogin,
    botLogin: input.botLogin,
    alreadyRequested: input.pull.requestedReviewers ?? [],
    reviewed: reviews.filter((review) => review.state.toUpperCase() !== "REQUEST_REVIEW").map((review) => review.login),
  });
  if (!logins.length) return [];
  await input.codeClient.requestReviewers(input.pull.number, logins);
  await audit({ organizationId: input.organizationId, registered: input.registered, number: input.pull.number, kind: REVIEW_REQUESTED_KIND, logins, teams: [], auto: true, userId: input.userId });
  return logins;
}

/** The merge check run's part: asks the code owners of every pull request opened in the last 15 minutes. Best-effort. */
export async function autoRequestRecentPulls(input: {
  organizationId: string;
  registered: Pick<RegisteredCodeRepository, "id" | "owner" | "name">;
  codeClient: Pick<ForgejoCodeClient, "requestReviewers" | "listReviews" | "listOpenPulls" | "tokenLogin">;
  checkClient: CheckClientPart;
  now?: number;
}): Promise<number> {
  const now = input.now ?? Date.now();
  const pulls = await input.codeClient.listOpenPulls().catch(() => [] as CodePull[]);
  const due = pulls.filter((pull) => autoRequestDue(pull, now)).slice(0, 10);
  if (!due.length) return 0;
  const botLogin = await input.codeClient.tokenLogin();
  let asked = 0;
  for (const pull of due) {
    const logins = await autoRequestCodeOwners({ ...input, pull, botLogin, userId: null }).catch(() => []);
    if (logins.length) asked += 1;
  }
  return asked;
}

export type ReviewRequestError = "forgejo_not_connected" | "repository_not_registered" | "pull_request_not_found" | "pull_request_closed" | "nobody_to_ask" | "reviewer_unknown" | "too_many_reviewers" | ForgejoApiError;

/**
 * Asks people for a review (or withdraws the request) from V19. "owners"
 * asks every code owner who hasn't been asked or reviewed yet. Only people
 * the server lets review (the repository's assignees) can be asked.
 */
export async function requestReviewFromV19(input: {
  organizationId: string;
  userId: string;
  repository: string;
  number: number;
  action: "request" | "remove" | "owners";
  logins: string[];
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; logins: string[] } | { ok: false; error: ReviewRequestError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered, credential } = opened;
  try {
    const pull = await client.getPull(input.number);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    if (pull.state !== "open") return { ok: false, error: "pull_request_closed" };
    if (input.action === "owners") {
      const checkClient = createForgejoMergeCheckClient(credential, { owner: registered.owner, name: registered.name }, input.fetchImpl ? { fetchImpl: input.fetchImpl } : {});
      const [owners, reviews, botLogin] = await Promise.all([
        collectCodeOwners(checkClient, { number: pull.number, targetBranch: pull.baseRef }).catch(() => null),
        client.listReviews(pull.number),
        client.tokenLogin(),
      ]);
      const logins = ownersToRequest({ owners, author: pull.authorLogin, botLogin, alreadyRequested: pull.requestedReviewers ?? [], reviewed: reviews.filter((review) => review.state.toUpperCase() !== "REQUEST_REVIEW" && !review.stale).map((review) => review.login) });
      if (!logins.length) return { ok: false, error: "nobody_to_ask" };
      await client.requestReviewers(pull.number, logins);
      await audit({ organizationId: input.organizationId, registered, number: pull.number, kind: REVIEW_REQUESTED_KIND, logins, teams: [], auto: false, userId: input.userId });
      return { ok: true, logins };
    }
    const logins = [...new Set(input.logins.map((login) => login.trim().toLowerCase()).filter(Boolean))];
    if (!logins.length) return { ok: false, error: "nobody_to_ask" };
    if (logins.length > MAX_REVIEW_REQUESTS) return { ok: false, error: "too_many_reviewers" };
    if (!logins.every(isLogin)) return { ok: false, error: "reviewer_unknown" };
    if (input.action === "request") {
      const known = new Set((await client.listAssignees()).map((login) => login.toLowerCase()));
      if (!logins.every((login) => known.has(login))) return { ok: false, error: "reviewer_unknown" };
      await client.requestReviewers(pull.number, logins);
    } else {
      await client.removeReviewRequest(pull.number, logins);
    }
    await audit({ organizationId: input.organizationId, registered, number: pull.number, kind: input.action === "request" ? REVIEW_REQUESTED_KIND : REVIEW_REQUEST_REMOVED_KIND, logins, teams: [], auto: false, userId: input.userId });
    return { ok: true, logins };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}
