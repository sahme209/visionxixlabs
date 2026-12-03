/**
 * Linking a deploy to the release request it carries out. A desktop release request (Deployments) records
 * what is being released and why; the environment deploy that ships it can name that request, so the
 * request shows the deploys that ran it and the deploy shows the request it belongs to.
 *
 * Pure: no I/O. The caller reads the request scoped to the workspace.
 */

export interface ReleaseRequestForLink {
  id: string;
  status: string;
  submittedAt: Date | null;
  closedAt: Date | null;
  /** GitHub repositories the request names (owner/name); empty when it names none. */
  githubRepositories: readonly string[];
}

export type ReleaseRequestLinkError = "release_request_not_found" | "release_request_not_submitted" | "release_request_closed" | "release_request_repository_mismatch";

export type ReleaseRequestLinkDecision = { ok: true; releaseRequestId: string } | { ok: false; error: ReleaseRequestLinkError; message: string };

const ID = /^[A-Za-z0-9_-]{1,160}$/;

/** The optional releaseRequestId from a request body: undefined when absent, null when present but malformed. */
export function readReleaseRequestId(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return typeof value === "string" && ID.test(value.trim()) ? value.trim() : null;
}

/** Whether a deploy of `repositoryFullName` may be recorded against this release request. */
export function decideReleaseRequestLink(request: ReleaseRequestForLink | null, repositoryFullName: string): ReleaseRequestLinkDecision {
  if (!request) return { ok: false, error: "release_request_not_found", message: "That release request doesn't exist in this workspace." };
  if (request.closedAt || request.status === "closed") return { ok: false, error: "release_request_closed", message: "That release request is closed. Open a new request or revise it before deploying under it." };
  if (!request.submittedAt || request.status === "draft") return { ok: false, error: "release_request_not_submitted", message: "That release request is still a draft. Submit it before deploying under it." };
  const repo = repositoryFullName.trim().toLowerCase();
  if (request.githubRepositories.length && !request.githubRepositories.some((r) => r.toLowerCase() === repo)) {
    return { ok: false, error: "release_request_repository_mismatch", message: `That release request covers ${request.githubRepositories.join(", ")}, not ${repositoryFullName}.` };
  }
  return { ok: true, releaseRequestId: request.id };
}
