import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { forgejoErrorCode, type ForgejoApiError } from "./forgejoApi";
import { openCodeRepository, type RegisteredCodeRepository } from "./forgejoCode";
import type { CodeIssue, CodeIssueEvent, CodeLabel, CodeRepository } from "./forgejoCodeClient";

/**
 * Issues on the workspace's V19 Code server, read and changed from V19.
 * Every change is made with V19's token, signed with the V19 user's name
 * where the server shows text, and recorded in the audit trail.
 */

type OpenError = "forgejo_not_connected" | "repository_not_registered";

export interface IssueData {
  repository: RegisteredCodeRepository;
  meta: CodeRepository | null;
  issue: CodeIssue;
  events: CodeIssueEvent[];
  labels: CodeLabel[];
  botLogin: string | null;
}

export async function loadIssue(organizationId: string, owner: string, name: string, number: number, fetchImpl?: typeof fetch): Promise<{ ok: true; data: IssueData } | { ok: false; error: OpenError | "issue_not_found" | ForgejoApiError }> {
  const opened = await openCodeRepository(organizationId, owner, name, fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const [issue, meta] = await Promise.all([client.getIssue(number), client.getRepository().catch(() => null)]);
    if (!issue) return { ok: false, error: "issue_not_found" };
    const [events, labels, botLogin] = await Promise.all([
      client.listIssueTimeline(number).catch(async () => (await client.listComments(number)).map((comment) => ({ kind: "comment" as const, id: comment.id, login: comment.login, body: comment.body, at: comment.createdAt }))),
      client.listLabels().catch(() => [] as CodeLabel[]),
      client.tokenLogin(),
    ]);
    return { ok: true, data: { repository: registered, meta, issue, events, labels, botLogin } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

function audit(input: { organizationId: string; userId: string; registered: RegisteredCodeRepository; kind: string; summary: string; detail: Record<string, unknown> }) {
  return appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId,
    kind: input.kind,
    subjectKind: "repository",
    subjectId: input.registered.id,
    summary: input.summary,
    actorUserId: input.userId,
    detailJson: input.detail,
  }).catch(() => undefined);
}

/** Label ids for these names, ignoring names the repository doesn't have. */
function labelIds(all: CodeLabel[], names: readonly string[]): number[] {
  const wanted = new Set(names.map((label) => label.toLowerCase()));
  return all.filter((label) => wanted.has(label.name.toLowerCase())).map((label) => label.id);
}

export async function openIssueFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  title: string;
  body: string;
  labels: string[];
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; number: number } | { ok: false; error: OpenError | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  try {
    const ids = input.labels.length ? labelIds(await opened.client.listLabels(), input.labels) : [];
    const body = `${input.body.trim()}${input.body.trim() ? "\n\n" : ""}_Opened in V19 by **${input.userName}**._`;
    const created = await opened.client.createIssue({ title: input.title, body, labelIds: ids });
    await audit({ ...input, registered: opened.registered, kind: "forgejo.issue_opened", summary: `Opened issue ${opened.registered.owner}/${opened.registered.name}#${created.number}: ${input.title.slice(0, 120)}`, detail: { number: created.number, labels: ids.length } });
    return { ok: true, number: created.number };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export async function commentOnIssueFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  number: number;
  body: string;
  /** Also close or reopen the issue, like GitHub's "Close with comment". */
  state?: "open" | "closed";
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true } | { ok: false; error: OpenError | "issue_not_found" | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const issue = await client.getIssue(input.number);
    if (!issue) return { ok: false, error: "issue_not_found" };
    const where = `${registered.owner}/${registered.name}#${issue.number}`;
    if (input.body.trim()) {
      const result = await client.addComment(issue.number, `**${input.userName}** (via V19):\n\n${input.body.trim()}`);
      await audit({ ...input, registered, kind: "forgejo.issue_commented", summary: `Commented on issue ${where}`, detail: { number: issue.number, commentId: result.id } });
    }
    if (input.state && input.state !== issue.state) {
      await client.setIssueState(issue.number, input.state);
      if (!input.body.trim()) await client.addComment(issue.number, `${input.state === "closed" ? "Closed" : "Reopened"} in V19 by **${input.userName}**.`).catch(() => undefined);
      await audit({ ...input, registered, kind: input.state === "closed" ? "forgejo.issue_closed" : "forgejo.issue_reopened", summary: `${input.state === "closed" ? "Closed" : "Reopened"} issue ${where}`, detail: { number: issue.number } });
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export async function setIssueLabelsFromV19(input: {
  organizationId: string;
  userId: string;
  repository: string;
  number: number;
  labels: string[];
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true } | { ok: false; error: OpenError | "issue_not_found" | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const issue = await client.getIssue(input.number);
    if (!issue) return { ok: false, error: "issue_not_found" };
    const ids = labelIds(await client.listLabels(), input.labels);
    await client.setIssueLabels(issue.number, ids);
    const before = issue.labels.map((label) => label.name).sort();
    await audit({ ...input, registered, kind: "forgejo.issue_labeled", summary: `Set labels on issue ${registered.owner}/${registered.name}#${issue.number}`, detail: { number: issue.number, before, after: input.labels.slice(0, 20) } });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}
