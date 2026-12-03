import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { forgejoErrorCode, type ForgejoApiError } from "./forgejoApi";
import { openCodeRepository, type RegisteredCodeRepository } from "./forgejoCode";
import { ISSUES_PER_PAGE, type CodeIssue, type CodeIssueEvent, type CodeLabel, type CodeMilestone, type CodeRepository } from "./forgejoCodeClient";
import { BOARD_COLUMNS, boardColumn, labelsForColumn, referencedIssues, type BoardColumn } from "./issueBoard";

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
  assignable: string[];
  milestones: CodeMilestone[];
  botLogin: string | null;
}

export async function loadIssue(organizationId: string, owner: string, name: string, number: number, fetchImpl?: typeof fetch): Promise<{ ok: true; data: IssueData } | { ok: false; error: OpenError | "issue_not_found" | ForgejoApiError }> {
  const opened = await openCodeRepository(organizationId, owner, name, fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const [issue, meta] = await Promise.all([client.getIssue(number), client.getRepository().catch(() => null)]);
    if (!issue) return { ok: false, error: "issue_not_found" };
    const [events, labels, assignable, milestones, botLogin] = await Promise.all([
      client.listIssueTimeline(number).catch(async () => (await client.listComments(number)).map((comment) => ({ kind: "comment" as const, id: comment.id, login: comment.login, body: comment.body, at: comment.createdAt }))),
      client.listLabels().catch(() => [] as CodeLabel[]),
      client.listAssignees().catch(() => [] as string[]),
      client.listMilestones("all").catch(() => [] as CodeMilestone[]),
      client.tokenLogin(),
    ]);
    return { ok: true, data: { repository: registered, meta, issue, events, labels, assignable: assignable.filter((login) => login.toLowerCase() !== botLogin), milestones, botLogin } };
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

/** These logins, spelled as the server knows them, ignoring ones that can't be assigned here. */
function knownLogins(all: string[], wanted: readonly string[]): string[] {
  const byLower = new Map(all.map((login) => [login.toLowerCase(), login]));
  return [...new Set(wanted.map((login) => byLower.get(login.toLowerCase())).filter((login): login is string => Boolean(login)))].slice(0, 10);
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
  assignees?: string[];
  milestoneId?: number | null;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; number: number } | { ok: false; error: OpenError | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  try {
    const ids = input.labels.length ? labelIds(await opened.client.listLabels(), input.labels) : [];
    const body = `${input.body.trim()}${input.body.trim() ? "\n\n" : ""}_Opened in V19 by **${input.userName}**._`;
    const assignees = input.assignees?.length ? knownLogins(await opened.client.listAssignees(), input.assignees) : [];
    const created = await opened.client.createIssue({ title: input.title, body, labelIds: ids, assignees, milestoneId: input.milestoneId ?? null });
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

export async function setIssueAssigneesFromV19(input: {
  organizationId: string;
  userId: string;
  repository: string;
  number: number;
  assignees: string[];
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; assignees: string[] } | { ok: false; error: OpenError | "issue_not_found" | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const issue = await client.getIssue(input.number);
    if (!issue) return { ok: false, error: "issue_not_found" };
    const assignees = knownLogins(await client.listAssignees(), input.assignees);
    await client.setIssueAssignees(issue.number, assignees);
    await audit({ ...input, registered, kind: "forgejo.issue_assigned", summary: `Set assignees on issue ${registered.owner}/${registered.name}#${issue.number}`, detail: { number: issue.number, before: [...issue.assignees].sort(), after: assignees } });
    return { ok: true, assignees };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export async function setIssueMilestoneFromV19(input: {
  organizationId: string;
  userId: string;
  repository: string;
  number: number;
  /** 0 removes the milestone. */
  milestoneId: number;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true } | { ok: false; error: OpenError | "issue_not_found" | "milestone_not_found" | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const issue = await client.getIssue(input.number);
    if (!issue) return { ok: false, error: "issue_not_found" };
    const milestone = input.milestoneId === 0 ? null : (await client.listMilestones("all")).find((row) => row.id === input.milestoneId);
    if (input.milestoneId !== 0 && !milestone) return { ok: false, error: "milestone_not_found" };
    await client.setIssueMilestone(issue.number, input.milestoneId);
    await audit({ ...input, registered, kind: "forgejo.issue_milestoned", summary: `${milestone ? `Moved issue ${registered.owner}/${registered.name}#${issue.number} to milestone ${milestone.title.slice(0, 120)}` : `Removed the milestone from issue ${registered.owner}/${registered.name}#${issue.number}`}`, detail: { number: issue.number, before: issue.milestone?.id ?? null, after: milestone?.id ?? null } });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** Most issues read per board state (open ones, and recently closed ones for Done). */
export const BOARD_OPEN_LIMIT = 100;
export const BOARD_DONE_LIMIT = 25;

export interface BoardCard {
  issue: CodeIssue;
  column: BoardColumn;
  /** True when V19 placed it (no status label yet). */
  automatic: boolean;
  /** Open pull requests that mention it. */
  pulls: Array<{ number: number; title: string }>;
}

export interface BoardData {
  repo: CodeRepository | null;
  cards: BoardCard[];
  milestones: CodeMilestone[];
  /** True when there were more open issues than the board read. */
  more: boolean;
}

/**
 * The issue board for a repository, optionally one milestone's issues.
 * Columns come from `status/…` labels and the issue's state; see issueBoard.ts.
 */
export async function loadBoard(organizationId: string, owner: string, name: string, milestone: string | null, fetchImpl?: typeof fetch): Promise<{ ok: true; data: BoardData } | { ok: false; error: OpenError | ForgejoApiError }> {
  const opened = await openCodeRepository(organizationId, owner, name, fetchImpl);
  if (!opened.ok) return opened;
  const { client } = opened;
  try {
    const filter = milestone ? { milestone } : {};
    const pages = Math.ceil(BOARD_OPEN_LIMIT / ISSUES_PER_PAGE);
    const [repo, milestones, pulls, closed, ...openPages] = await Promise.all([
      client.getRepository(),
      client.listMilestones("all").catch(() => [] as CodeMilestone[]),
      client.listPulls("open").catch(() => []),
      client.listIssues("closed", 1, filter),
      ...Array.from({ length: pages }, (_, index) => client.listIssues("open", index + 1, filter)),
    ]);
    const open = openPages.flat();
    const byIssue = new Map<number, Array<{ number: number; title: string }>>();
    for (const pull of pulls) for (const number of referencedIssues(`${pull.title}\n${pull.body}`)) byIssue.set(number, [...(byIssue.get(number) ?? []), { number: pull.number, title: pull.title }]);
    const cards = [...open, ...closed.slice(0, BOARD_DONE_LIMIT)].map((issue) => {
      const linked = byIssue.get(issue.number) ?? [];
      const placed = boardColumn(issue, linked.length > 0);
      return { issue, column: placed.column, automatic: placed.automatic, pulls: linked };
    });
    return { ok: true, data: { repo, cards, milestones, more: (openPages[openPages.length - 1]?.length ?? 0) === ISSUES_PER_PAGE } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/**
 * Moves an issue to a board column: sets its `status/…` label (creating
 * the label the first time), and closes it for Done or reopens it when it
 * leaves Done.
 */
export async function moveIssueOnBoardFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  repository: string;
  number: number;
  column: BoardColumn;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true } | { ok: false; error: OpenError | "issue_not_found" | ForgejoApiError }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const issue = await client.getIssue(input.number);
    if (!issue) return { ok: false, error: "issue_not_found" };
    const from = boardColumn(issue, false).column;
    const wanted = labelsForColumn(issue.labels.map((label) => label.name), input.column);
    let all = await client.listLabels();
    const column = BOARD_COLUMNS.find((row) => row.id === input.column);
    if (column?.label && !all.some((label) => label.name.toLowerCase() === column.label)) {
      await client.createLabel({ name: column.label, color: column.color, description: `V19 board: ${column.title}` });
      all = await client.listLabels();
    }
    const before = issue.labels.map((label) => label.name).sort();
    if (before.join("\n") !== [...wanted].sort().join("\n")) await client.setIssueLabels(issue.number, labelIds(all, wanted));
    if (input.column === "done" && issue.state === "open") await client.setIssueState(issue.number, "closed");
    if (input.column !== "done" && issue.state === "closed") await client.setIssueState(issue.number, "open");
    const title = column?.title ?? input.column;
    await audit({ ...input, registered, kind: "forgejo.issue_moved", summary: `Moved issue ${registered.owner}/${registered.name}#${issue.number} to ${title} on the board`, detail: { number: issue.number, from, to: input.column } });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}
