import { useEffect, useState } from "react";
import { desktopClient, type VerifiedDesktopIdentity, type WatchAttention } from "./desktopClient";
import { readTicketDirectory } from "./ticketDirectoryClient";
import { needsReview } from "../../../lib/changes/changesShared";
import { guardSetupGaps, type GuardSetupGap } from "../../../lib/guard/guardStanding";
import { approvalKind, changeApprovalWhat, parseMergeReason, repositoryName } from "../../../lib/releaseops/approvalQueueKernel";
import { parseExceptionReason } from "../../../lib/integrations/forgejo/exceptionReason";
import { allDecisions, decisionCount, type DecisionItem, type DecisionQueue } from "../../../lib/needsYou/otherDecisions";
import { coverageAttention, type CoverageAttention } from "../../../lib/onCall/coverageAttention";
import { workspaceHealthAttention, type HealthAttention } from "../../../lib/security/workspaceHealthAttention";

/** How long a failed run keeps counting as "needs you" in the sidebar. */
export const FAILED_RUN_WINDOW_MS = 24 * 60 * 60 * 1000;
const REFRESH_MS = 60_000;

/** Something that needs this person, with a stable id so alerts fire once per item. */
export interface NeedsYouItem {
  id: string; kind: "approval" | "failed_run" | "ticket" | "change" | "page" | "watch" | "guard" | "decision" | "coverage" | "health"; title: string;
  /** For a "decision": which V19 service asks (access, change ticket, batch flow change), so it opens the right page. */
  queue?: DecisionQueue;
  /** When it started waiting, and one short line of context, for the Gravity picture on Home. */
  since?: string; detail?: string;
  /** Recorded with it, for its close-up: who asked, when it expires by itself, and a few facts. */
  by?: string; expiresAt?: string; facts?: Array<{ label: string; value: string; mono?: boolean }>;
}

/**
 * Sidebar "needs you" counts. Each count is undefined when it could not be read,
 * so the sidebar shows nothing rather than a misleading 0.
 */
export interface NeedsYouCounts {
  approvals?: number;
  failedRuns?: number;
  tickets?: number;
  /** Production changes no V19 deploy explains that nobody has reviewed yet. */
  changes?: number;
  /** V19 On-call pages paging you that nobody has acknowledged yet. */
  pages?: number;
  /** V19 Watch services whose live release is failing or degraded. */
  watch?: number;
  /** Guarded production environments the production guard holds because a Watch service or on-call rotation is missing. Owners and admins only. */
  guard?: number;
  /** Decisions other V19 services wait on for you: privileged access requests, V19 change tickets and V19 Batch flow changes. */
  decisions?: number;
  /** 1 when, as the schedules stand, a critical or high page would reach nobody in the next 14 days. Owners and admins only. */
  coverage?: number;
  /** Workspace health areas that need someone now (company sign-in, privileged access, audit trail…). Owners and admins only. */
  health?: number;
  /** The services behind `watch`, for the Deployments "Needs you" rows and their Roll back button. */
  watchServices?: WatchAttention[];
  /** Every counted item, for alerts. Only items from reads that succeeded. */
  items: NeedsYouItem[];
}

const FAILED_CONCLUSIONS = new Set(["failure", "failed", "timed_out", "startup_failure"]);

export function isFailedRun(run: { status: string; conclusion: string | null }) {
  return FAILED_CONCLUSIONS.has((run.conclusion ?? "").toLowerCase()) || run.status === "failed";
}

export function isRunningRun(run: { status: string; conclusion: string | null }) {
  return !run.conclusion && ["queued", "in_progress", "running", "waiting", "pending", "requested"].includes(run.status);
}

/** Recent failed runs, newest of each repository + source only, so a later success clears it. */
export function recentFailedRuns<T extends { id: string; repositoryFullName: string; sourceRef: string | null; environmentId: string; status: string; conclusion: string | null; createdAt: string }>(runs: readonly T[], now: number): T[] {
  const latest = new Map<string, T>();
  for (const run of runs) {
    const key = `${run.repositoryFullName}\u0000${run.sourceRef ?? ""}\u0000${run.environmentId}`;
    const current = latest.get(key);
    if (!current || Date.parse(run.createdAt) > Date.parse(current.createdAt)) latest.set(key, run);
  }
  return [...latest.values()].filter(run => isFailedRun(run) && now - Date.parse(run.createdAt) <= FAILED_RUN_WINDOW_MS);
}

async function settle<T>(read: () => Promise<T>): Promise<T | undefined> {
  try { return await read(); } catch { return undefined; }
}

/** Reads every count once. Exported for tests. */
export async function readNeedsYou(identity: VerifiedDesktopIdentity, signal: AbortSignal, now = Date.now()): Promise<NeedsYouCounts> {
  const items: NeedsYouItem[] = [];
  const canRead = identity.kind === "desktop_session" && identity.capabilities.includes("workspace:read");
  if (!canRead) return { items };
  const config = desktopClient.config;
  const canFixGuard = identity.role === "owner" || identity.role === "admin";
  const [deploy, gateway, runs, tickets, changes, onCall, watch, guard, decisions, health] = await Promise.all([
    settle(() => desktopClient.listDeployApprovalsToDecide()),
    settle(() => desktopClient.listGatewayRequestsToDecide()),
    settle(() => desktopClient.listDeploymentExecutions()),
    identity.userId ? settle(() => readTicketDirectory(config.apiBase, config.sessionToken, signal)) : Promise.resolve(undefined),
    settle(() => desktopClient.getProductionChanges()),
    settle(() => desktopClient.getOnCall()),
    settle(() => desktopClient.getWatchAttention()),
    canFixGuard ? settle(() => desktopClient.getGuard()) : Promise.resolve(undefined),
    settle(() => desktopClient.getOtherDecisions()),
    canFixGuard ? settle(() => desktopClient.getWorkspaceHealth()) : Promise.resolve(undefined),
  ]);
  const result: NeedsYouCounts = { items };
  if (deploy?.ok) {
    const pending = deploy.data.requests.filter(request => request.status === "pending");
    const gatewayPending = gateway?.ok ? gateway.data.requests : [];
    result.approvals = pending.length + gatewayPending.length;
    pending.forEach(request => items.push({ id: `approval:${request.id}`, kind: "approval", title: approvalTitle(request.repositoryFullName, request.kind, request.reason, request.pull), since: request.createdAt, detail: askedBy(request) ? `asked by ${askedBy(request)}` : undefined, by: askedBy(request), expiresAt: request.expiresAt,
      facts: [...(request.pull?.title ? [{ label: "Pull request", value: request.pull.title.slice(0, 120) }] : []), ...(request.commitSha ? [{ label: "Commit", value: request.commitSha.slice(0, 12), mono: true }] : []), ...(typeof request.requiredApprovals === "number" ? [{ label: "Approvals", value: `${request.approvals ?? 0} of ${request.requiredApprovals}` }] : [])] }));
    gatewayPending.forEach(request => items.push({ id: `gateway:${request.id}`, kind: "approval", title: `${request.agentName} asks to ${request.summary}`, since: request.createdAt, detail: request.environment, by: request.agentName, expiresAt: request.expiresAt,
      facts: [{ label: "Environment", value: request.environment }, ...(request.target ? [{ label: "Target", value: request.target.slice(0, 120) }] : []), ...(request.riskLevel ? [{ label: "Risk", value: request.riskLevel.replaceAll("_", " ") }] : [])] }));
  }
  if (runs?.ok) {
    const failed = recentFailedRuns(runs.data.executions, now);
    result.failedRuns = failed.length;
    failed.forEach(run => items.push({ id: `run:${run.id}`, kind: "failed_run", title: `Deploy of ${run.repositoryFullName}${run.sourceRef ? `@${run.sourceRef}` : ""} failed`, since: run.createdAt,
      facts: [{ label: "Repository", value: run.repositoryFullName }, ...(run.sourceRef ? [{ label: "Source", value: run.sourceRef, mono: true }] : [])] }));
  }
  if (tickets && tickets.workspaceId === identity.organizationId && tickets.actorId === identity.userId
    && tickets.assignmentAvailable && tickets.sources.incidents.state === "available") {
    const mine = tickets.records.filter(record => record.kind === "incident" && record.owner?.state === "assigned"
      && record.owner.userId === identity.userId && (record.status === "open" || record.status === "mitigated"));
    result.tickets = mine.length;
    mine.forEach(record => items.push({ id: `ticket:${record.id}`, kind: "ticket", title: record.title, since: record.kind === "incident" ? record.reportedAt : undefined, detail: record.status === "mitigated" ? "mitigated, not closed" : "open" }));
  }
  if (changes?.ok && (!changes.data.workspaceId || changes.data.workspaceId === identity.organizationId)) {
    const unreviewed = changes.data.observed.filter(needsReview);
    result.changes = unreviewed.length;
    unreviewed.forEach(change => items.push({ id: `change:${change.id}`, kind: "change", title: `${change.actor} changed ${change.resource} in ${change.environment}`, since: change.occurredAt, detail: "no V19 deploy explains it", by: change.actor,
      facts: [{ label: "Environment", value: change.environment }, { label: "What changed", value: change.resource }] }));
  }
  if (onCall?.ok) {
    result.pages = onCall.data.myPages.length;
    if (canFixGuard && onCall.data.coverage !== undefined && onCall.data.coverage !== null) {
      const gap = coverageAttention(onCall.data.coverage, now);
      result.coverage = gap ? 1 : 0;
      if (gap) items.push(coverageItem(gap));
    }
    onCall.data.myPages.forEach(page => items.push({ id: `page:${page.id}`, kind: "page", title: page.incident?.title ?? "A deployment incident", since: page.triggeredAt, detail: page.cause?.label ?? `${page.incident?.severity ?? "unknown"} severity` }));
  }
  if (watch?.ok) {
    result.watch = watch.data.services.length;
    result.watchServices = watch.data.services;
    watch.data.services.forEach(service => items.push(watchItem(service)));
  }
  if (guard?.ok) {
    const gaps = guardSetupGaps(guard.data.environments);
    result.guard = gaps.length;
    gaps.forEach(gap => items.push(guardItem(gap)));
  }
  if (decisions?.ok) {
    const lists = { access: decisions.data.access ?? undefined, changeTickets: decisions.data.changeTickets ?? undefined, batch: decisions.data.batch ?? undefined, releasePauses: decisions.data.releasePauses ?? undefined };
    result.decisions = decisionCount(lists);
    allDecisions(lists).forEach(item => items.push(decisionItem(item)));
  }
  if (health?.ok) {
    const areas = workspaceHealthAttention(health.data.scene);
    result.health = areas.length;
    areas.forEach(area => items.push(healthItem(area)));
  }
  return result;
}

/**
 * What the approval is, in words. Secret, flag and settings changes ride on deploy approvals under a
 * "change:" name; merge approvals name the pull request; never "a deploy of change:…" or "github:owner/name".
 */
export function approvalTitle(repositoryFullName: string, kind?: string, reason?: string, pull?: { number: number; targetBranch: string }): string {
  const what = approvalKind(kind, repositoryFullName);
  if (what === "change") return `Approve a ${changeApprovalWhat(repositoryFullName)} change`;
  const repository = repositoryName(repositoryFullName);
  if (what === "merge") {
    const merge = pull ?? parseMergeReason(reason);
    return merge ? `Approve merging ${repository}#${merge.number} into ${merge.targetBranch}` : `Approve a merge in ${repository}`;
  }
  if (what === "bypass") return `Agree to an emergency deploy of ${repository}`;
  if (what === "exception") {
    const exception = parseExceptionReason(reason);
    return exception ? `Approve an exception for ${repository}#${exception.number}` : `Approve an exception to merge rules in ${repository}`;
  }
  return `Approve a deploy of ${repository}`;
}

/**
 * Who asked, in words: the server's name for them ("sahme209 on GitHub", a member's name), else a GitHub
 * login from a "github:" id. Never a raw V19 user id; unknown is left out.
 */
export function askedBy(request: { requester?: string; requestedBy?: string }): string | undefined {
  if (request.requester?.trim()) return request.requester.trim();
  if (request.requestedBy?.startsWith("github:")) return `${request.requestedBy.slice(7)} on GitHub`;
  return undefined;
}

/** A decision another V19 service waits on, as a "needs you" item. */
export function decisionItem(item: DecisionItem): NeedsYouItem {
  return { id: item.id, kind: "decision", queue: item.queue, title: item.title, since: item.since, by: item.by, detail: item.detail, facts: item.facts };
}

/** One Watch service as a "needs you" item. The id carries the live release, so a new failing release alerts again. */
export function watchItem(service: WatchAttention): NeedsYouItem {
  return {
    id: `watch:${service.serviceId}:${service.release?.executionId ?? "none"}`, kind: "watch",
    title: `${service.service} in ${service.environment} is ${service.verdict}`,
    since: service.release?.liveSince, detail: service.reasons[0],
    facts: [{ label: "Repository", value: service.repositoryFullName }, ...(service.release?.commitSha ? [{ label: "Live commit", value: service.release.commitSha.slice(0, 12), mono: true }] : [])],
  };
}

/** A guarded environment the production guard holds until something is set up. The id carries what is missing, so it alerts again only when that changes. */
export function guardItem(gap: GuardSetupGap): NeedsYouItem {
  return {
    id: gap.id, kind: "guard", title: `Production guard is holding every deploy to ${gap.environment}`, detail: gap.why,
    facts: [{ label: "Environment", value: gap.environment }, ...(gap.fix ? [{ label: "To fix", value: gap.fix }] : [])],
  };
}

/** On-call coverage gap: the id carries the first unreached stretch and how many there are, so it alerts again only when that changes. */
export function coverageItem(gap: CoverageAttention): NeedsYouItem {
  return { id: gap.id, kind: "coverage", title: gap.title, detail: gap.detail, since: undefined,
    facts: [{ label: "Starts", value: gap.firstFrom.slice(0, 16).replace("T", " ") + " UTC" }, { label: "Stretches", value: String(gap.stretches) }] };
}

/** A workspace health area that needs someone now. The id carries the number of problems, so it alerts again only when that changes. */
export function healthItem(area: HealthAttention): NeedsYouItem {
  return { id: area.id, kind: "health", title: area.title, detail: area.detail, facts: [{ label: "Problems", value: String(area.problems) }] };
}

/** True once any list behind the bell was read, so "nothing needs you" is said only when it is known. */
export function needsYouKnown(counts: Pick<NeedsYouCounts, "approvals" | "failedRuns" | "tickets" | "changes" | "pages" | "watch" | "guard" | "decisions"> & Partial<Pick<NeedsYouCounts, "health">>) {
  return counts.health !== undefined || counts.approvals !== undefined || counts.failedRuns !== undefined || counts.tickets !== undefined || counts.changes !== undefined || counts.pages !== undefined || counts.watch !== undefined || counts.guard !== undefined || counts.decisions !== undefined;
}

/** Live counts: read on mount, every minute, and when the window regains focus. */
export function useNeedsYouCounts(identity: VerifiedDesktopIdentity, revision: number): NeedsYouCounts {
  const [counts, setCounts] = useState<NeedsYouCounts>({ items: [] });
  const identityKey = JSON.stringify([identity.organizationId, identity.userId, identity.kind]);
  useEffect(() => {
    let abort = new AbortController();
    let live = true;
    const read = () => {
      abort.abort();
      abort = new AbortController();
      const signal = abort.signal;
      void readNeedsYou(identity, signal).then(next => { if (live && !signal.aborted) setCounts(next); }, () => undefined);
    };
    setCounts({ items: [] });
    read();
    const timer = window.setInterval(read, REFRESH_MS);
    window.addEventListener("focus", read);
    return () => { live = false; abort.abort(); window.clearInterval(timer); window.removeEventListener("focus", read); };
  }, [identityKey, revision]); // eslint-disable-line react-hooks/exhaustive-deps
  return counts;
}
