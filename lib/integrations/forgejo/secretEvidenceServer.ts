import "server-only";

import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import type { ForgejoCodeClient } from "./forgejoCodeClient";
import { MAX_SECRET_COMMITS, MAX_SECRET_FINDINGS, scanCommitDiff, UNREADABLE_SECRETS, type SecretEvidence, type SecretFinding } from "./secretRule";

/**
 * Reads a V19 Code pull request's commits for credentials (secretRule.ts) and the
 * allowances owners and admins recorded. Commit diffs never change, so each commit's
 * findings are kept in memory by commit hash; the credential itself never is.
 */

export const SECRET_ALLOWED_KIND = "forgejo.secret_allowed";
const MAX_ALLOWANCES = 500;
/** Diff bytes read per pull request in one check; more is "couldn't check". */
const MAX_TOTAL_DIFF_BYTES = 24 * 1024 * 1024;
const CACHE_LIMIT = 5000;
const scanned = new Map<string, SecretFinding[]>();

export function fingerprintOf(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** For tests: forget every cached commit scan. */
export function clearSecretScanCache(): void {
  scanned.clear();
}

function remember(sha: string, findings: SecretFinding[]): void {
  if (scanned.size >= CACHE_LIMIT) {
    const oldest = scanned.keys().next().value;
    if (oldest !== undefined) scanned.delete(oldest);
  }
  scanned.set(sha, findings);
}

export async function readSecretAllowances(organizationId: string, repositoryId: string, number: number): Promise<{ complete: boolean; allowed: Map<string, { by: string | null; reason: string; at: string }> }> {
  const rows = await prisma.auditEvent.findMany({
    where: { organizationId, subjectKind: "repository", subjectId: repositoryId, kind: SECRET_ALLOWED_KIND, detailJson: { path: ["number"], equals: number } },
    orderBy: { createdAt: "asc" },
    select: { detailJson: true, actorUserId: true, createdAt: true },
    take: MAX_ALLOWANCES + 1,
  });
  const kept = rows.slice(0, MAX_ALLOWANCES);
  const userIds = [...new Set(kept.map((row) => row.actorUserId).filter((id): id is string => Boolean(id)))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
  const allowed = new Map<string, { by: string | null; reason: string; at: string }>();
  for (const row of kept) {
    const detail = row.detailJson as { fingerprint?: unknown; reason?: unknown } | null;
    if (typeof detail?.fingerprint !== "string" || typeof detail.reason !== "string") continue;
    const user = users.find((entry) => entry.id === row.actorUserId);
    allowed.set(detail.fingerprint, { by: user?.name || user?.email || null, reason: detail.reason, at: row.createdAt.toISOString() });
  }
  return { complete: rows.length <= MAX_ALLOWANCES, allowed };
}

/** Scans the pull request's commits (merge commits left out). Anything not read in full is incomplete. */
export async function scanPullCommits(client: Pick<ForgejoCodeClient, "listPullCommits" | "getCommitDiff">, number: number): Promise<SecretEvidence> {
  try {
    const commits = await client.listPullCommits(number);
    // The server lists at most 50 a page; a full page may hide more.
    if (commits.length >= MAX_SECRET_COMMITS) return UNREADABLE_SECRETS;
    const findings: SecretFinding[] = [];
    let bytes = 0;
    for (const commit of commits) {
      if ((commit.parents?.length ?? 0) > 1) continue;
      let found = scanned.get(commit.sha);
      if (!found) {
        const text = await client.getCommitDiff(commit.sha);
        if (text === null) return UNREADABLE_SECRETS;
        bytes += text.length;
        if (bytes > MAX_TOTAL_DIFF_BYTES) return UNREADABLE_SECRETS;
        found = scanCommitDiff(text, commit.sha, fingerprintOf);
        remember(commit.sha, found);
      }
      findings.push(...found);
      if (findings.length >= MAX_SECRET_FINDINGS) break;
    }
    return { complete: true, findings: findings.slice(0, MAX_SECRET_FINDINGS) };
  } catch {
    return UNREADABLE_SECRETS;
  }
}

/** Findings with the allowances recorded for this pull request. Unreadable allowances never pass. */
export async function loadSecretEvidence(
  organizationId: string,
  client: Pick<ForgejoCodeClient, "listPullCommits" | "getCommitDiff">,
  repositoryId: string,
  number: number,
): Promise<SecretEvidence> {
  const scan = await scanPullCommits(client, number);
  if (!scan.complete || scan.findings.length === 0) return scan;
  try {
    const { complete, allowed } = await readSecretAllowances(organizationId, repositoryId, number);
    if (!complete) return UNREADABLE_SECRETS;
    return { complete: true, findings: scan.findings.map((finding) => ({ ...finding, allowed: allowed.get(finding.fingerprint) ?? null })) };
  } catch {
    return UNREADABLE_SECRETS;
  }
}

/**
 * Allows one finding on one pull request, with the person's reason. Refused when the
 * pull request doesn't hold that finding now, or it is already allowed.
 */
export async function allowSecretFinding(input: {
  organizationId: string;
  userId: string;
  client: Pick<ForgejoCodeClient, "listPullCommits" | "getCommitDiff">;
  repository: { id: string; owner: string; name: string };
  number: number;
  fingerprint: string;
  reason: string;
}): Promise<{ ok: true } | { ok: false; error: "finding_not_found" | "already_allowed" | "secrets_unverifiable" | "not_recorded" }> {
  const evidence = await loadSecretEvidence(input.organizationId, input.client, input.repository.id, input.number);
  if (!evidence.complete) return { ok: false, error: "secrets_unverifiable" };
  const finding = evidence.findings.find((entry) => entry.fingerprint === input.fingerprint);
  if (!finding) return { ok: false, error: "finding_not_found" };
  if (finding.allowed) return { ok: false, error: "already_allowed" };
  const name = `${input.repository.owner}/${input.repository.name}`;
  // Written before returning: the merge check reads this record, so it is not best-effort.
  const recorded = await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId,
    kind: SECRET_ALLOWED_KIND,
    subjectKind: "repository",
    subjectId: input.repository.id,
    outcome: "ok",
    summary: `Allowed a flagged credential on ${name}#${input.number} (${finding.path}:${finding.line})`,
    actorUserId: input.userId,
    detailJson: { number: input.number, fingerprint: finding.fingerprint, kind: finding.kind, path: finding.path, line: finding.line, commit: finding.commit, reason: input.reason },
  });
  return recorded ? { ok: true } : { ok: false, error: "not_recorded" };
}
