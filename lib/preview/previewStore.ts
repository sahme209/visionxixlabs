import "server-only";
/**
 * Preview window, I/O boundary: the workspace's registered addresses, its setting, and recorded visits.
 * Decisions live in previewKernel.ts. Reads fall back to the default setting and an empty history while the
 * tables are not there yet, so the window works with V19's own addresses before the migration is applied.
 */
import { prisma } from "@/lib/db";
import { cleanFacts } from "@/lib/hosting/hostingKernel";
import { defaultHost } from "@/lib/hosting/hostingPlatform";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import type { Prisma } from "@/lib/prismaClient";
import {
  DEFAULT_PREVIEW_POLICY, buildMatch, buildPreviewTargets, validatePreviewPolicy, validatePreviewVisit, visitSeconds, visitSentence,
  type BuildMatch, type PreviewActor, type PreviewPage, type PreviewPolicy, type PreviewPolicyError, type PreviewProbe, type PreviewTarget, type PreviewTargetInput, type PreviewVisitError, type PreviewVisitView,
} from "./previewKernel";

export async function readPreviewPolicy(organizationId: string): Promise<PreviewPolicy> {
  try {
    const row = await prisma.workspacePreviewPolicy.findUnique({ where: { organizationId }, select: { enabled: true, addedHosts: true } });
    return row ? { enabled: row.enabled, addedHosts: row.addedHosts } : DEFAULT_PREVIEW_POLICY;
  } catch { return DEFAULT_PREVIEW_POLICY; }
}

/** Every address the workspace registered, one per host, with the commit V19 Hosting reports live on it. */
export async function listPreviewTargets(organizationId: string, policy?: PreviewPolicy): Promise<PreviewTarget[]> {
  const setting = policy ?? await readPreviewPolicy(organizationId);
  const [targets, servers, apps, environments, rollouts, checks, services] = await Promise.all([
    prisma.hostingTarget.findMany({ where: { organizationId }, select: { id: true, environmentId: true, repositoryFullName: true, serverId: true, slot: true, appId: true, domains: true }, take: 300 }).catch(() => []),
    prisma.hostingServer.findMany({ where: { organizationId }, select: { id: true, facts: true }, take: 100 }).catch(() => []),
    prisma.hostingApp.findMany({ where: { organizationId }, select: { id: true, name: true }, take: 300 }).catch(() => []),
    prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true }, take: 300 }).catch(() => []),
    // Newest first: the first healthy release per target is what is live; the first rollout per pull request is its preview.
    prisma.hostingRollout.findMany({
      where: { organizationId, OR: [{ kind: "release", status: "healthy" }, { kind: "preview", removedAt: null }] },
      orderBy: { createdAt: "desc" }, take: 600,
      select: { targetId: true, serverId: true, slot: true, appId: true, kind: true, status: true, canaryState: true, commitSha: true, repositoryFullName: true, pullRequestNumber: true, pullRequestTitle: true, finishedAt: true, createdAt: true },
    }).catch(() => []),
    prisma.watchCheck.findMany({ where: { organizationId, enabled: true }, select: { serviceId: true, name: true, url: true }, take: 300 }).catch(() => []),
    prisma.watchService.findMany({ where: { organizationId }, select: { id: true, name: true, environmentId: true, repositoryFullName: true }, take: 100 }).catch(() => []),
  ]);
  const ipByServer = new Map(servers.map((s) => [s.id, cleanFacts(s.facts).publicIp]));
  const appName = new Map(apps.map((a) => [a.id, a.name]));
  const envName = new Map(environments.map((e) => [e.id, e.name]));
  const inputs: PreviewTargetInput[] = [];
  for (const target of targets) {
    const live = rollouts.find((r) => r.kind === "release" && r.targetId === target.id && r.canaryState !== "running") ?? null;
    const environmentName = envName.get(target.environmentId) ?? null;
    const name = (target.appId ? appName.get(target.appId) : null) ?? target.repositoryFullName;
    const hosts = [...target.domains, defaultHost(target.slot, ipByServer.get(target.serverId))].filter((h): h is string => Boolean(h));
    for (const host of hosts) {
      inputs.push({
        host, label: environmentName ? `${name} · ${environmentName}` : name, source: "hosting", environmentId: target.environmentId, environmentName,
        repositoryFullName: target.repositoryFullName, pullRequestNumber: null, liveCommitSha: live?.commitSha ?? null, liveSince: (live?.finishedAt ?? live?.createdAt)?.toISOString() ?? null,
      });
    }
  }
  const seenPreview = new Set<string>();
  for (const rollout of rollouts) {
    if (rollout.kind !== "preview" || !rollout.pullRequestNumber) continue;
    const key = `${rollout.appId ?? rollout.slot}:${rollout.pullRequestNumber}`;
    if (seenPreview.has(key)) continue;
    seenPreview.add(key);
    const host = defaultHost(rollout.slot, ipByServer.get(rollout.serverId));
    if (!host) continue;
    const healthy = rollout.status === "healthy";
    inputs.push({
      host, label: `${(rollout.appId ? appName.get(rollout.appId) : null) ?? rollout.repositoryFullName} · pull request #${rollout.pullRequestNumber}`, source: "hosting_preview", environmentId: null, environmentName: null,
      repositoryFullName: rollout.repositoryFullName, pullRequestNumber: rollout.pullRequestNumber, liveCommitSha: healthy ? rollout.commitSha : null, liveSince: healthy ? (rollout.finishedAt ?? rollout.createdAt).toISOString() : null,
    });
  }
  const serviceById = new Map(services.map((s) => [s.id, s]));
  for (const check of checks) {
    let host: string;
    try { host = new URL(check.url).hostname; } catch { continue; }
    const service = serviceById.get(check.serviceId);
    inputs.push({
      host, label: service ? `${service.name} · ${check.name}` : check.name, source: "watch", environmentId: service?.environmentId ?? null, environmentName: service ? envName.get(service.environmentId) ?? null : null,
      repositoryFullName: service?.repositoryFullName ?? null, pullRequestNumber: null, liveCommitSha: null, liveSince: null,
    });
  }
  for (const host of setting.addedHosts) {
    inputs.push({ host, label: host, source: "added", environmentId: null, environmentName: null, repositoryFullName: null, pullRequestNumber: null, liveCommitSha: null, liveSince: null });
  }
  return buildPreviewTargets(inputs);
}

export async function savePreviewPolicy(input: { organizationId: string; userId: string; body: unknown }): Promise<{ ok: true; policy: PreviewPolicy } | { ok: false; status: number; error: PreviewPolicyError | "preview_setting_unavailable"; host?: string }> {
  const parsed = validatePreviewPolicy(input.body);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error, ...(parsed.host !== undefined ? { host: parsed.host } : {}) };
  const before = await readPreviewPolicy(input.organizationId);
  try {
    await prisma.workspacePreviewPolicy.upsert({
      where: { organizationId: input.organizationId },
      create: { organizationId: input.organizationId, enabled: parsed.value.enabled, addedHosts: parsed.value.addedHosts, updatedBy: input.userId },
      update: { enabled: parsed.value.enabled, addedHosts: parsed.value.addedHosts, updatedBy: input.userId },
    });
  } catch { return { ok: false, status: 503, error: "preview_setting_unavailable" }; }
  const added = parsed.value.addedHosts.filter((h) => !before.addedHosts.includes(h));
  const removed = before.addedHosts.filter((h) => !parsed.value.addedHosts.includes(h));
  const changes = [
    ...(before.enabled !== parsed.value.enabled ? [parsed.value.enabled ? "switched on" : "switched off"] : []),
    ...(added.length ? [`added ${added.join(", ")}`] : []),
    ...(removed.length ? [`removed ${removed.join(", ")}`] : []),
  ];
  if (changes.length) {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId, actorUserId: input.userId, kind: "preview.setting_changed", subjectKind: "workspace", subjectId: input.organizationId,
      summary: `Preview window ${changes.join("; ")}`.slice(0, 300), detailJson: { enabled: parsed.value.enabled, added, removed },
    }).catch(() => undefined);
  }
  return { ok: true, policy: parsed.value };
}

type VisitRow = {
  id: string; userId: string; actor: string; host: string; approvalId: string | null; repositoryFullName: string | null; commitSha: string | null; liveCommitSha: string | null;
  buildMatch: string; buildChanged: boolean; startedAt: Date; seconds: number; pages: unknown; refused: unknown; probe: unknown;
};

const VISIT_SELECT = { id: true, userId: true, actor: true, host: true, approvalId: true, repositoryFullName: true, commitSha: true, liveCommitSha: true, buildMatch: true, buildChanged: true, startedAt: true, seconds: true, pages: true, refused: true, probe: true } as const;

function visitView(row: VisitRow, names: Map<string, string>, viewerId: string | null): PreviewVisitView {
  const match: BuildMatch = row.buildMatch === "same" || row.buildMatch === "different" ? row.buildMatch : "unknown";
  return {
    id: row.id, host: row.host, actor: (row.actor === "agent" ? "agent" : "person") as PreviewActor, byName: names.get(row.userId) ?? "A former member", byYou: viewerId === row.userId,
    approvalId: row.approvalId, repositoryFullName: row.repositoryFullName, commitSha: row.commitSha, liveCommitSha: row.liveCommitSha, match, buildChanged: row.buildChanged,
    startedAt: row.startedAt.toISOString(), seconds: row.seconds, pages: Array.isArray(row.pages) ? row.pages as PreviewPage[] : [], refusedCount: Array.isArray(row.refused) ? row.refused.length : 0,
    probe: row.probe && typeof row.probe === "object" ? row.probe as PreviewProbe : null,
  };
}

async function namesOf(userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, name: true, email: true } }).catch(() => []);
  return new Map(users.map((u) => [u.id, u.name?.trim() || u.email]));
}

/** Recent visits in the workspace, newest first. Empty while the table is not there yet. */
export async function listPreviewVisits(organizationId: string, viewerId: string | null, take = 60): Promise<PreviewVisitView[]> {
  let rows: VisitRow[];
  try {
    rows = await prisma.previewVisit.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take, select: VISIT_SELECT });
  } catch { return []; }
  const names = await namesOf(rows.map((r) => r.userId));
  return rows.map((row) => visitView(row, names, viewerId));
}

export type RecordVisitError = PreviewVisitError | "preview_off" | "host_not_registered" | "approval_not_found" | "agent_run_not_found" | "preview_history_unavailable";

/** Records one visit the desktop reports. The host must be registered now; the approval must be the workspace's. */
export async function recordPreviewVisit(input: { organizationId: string; userId: string; body: unknown; correlationId?: string | null }): Promise<{ ok: true; visit: PreviewVisitView } | { ok: false; status: number; error: RecordVisitError }> {
  const parsed = validatePreviewVisit(input.body);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const visit = parsed.value;
  const policy = await readPreviewPolicy(input.organizationId);
  if (!policy.enabled) return { ok: false, status: 403, error: "preview_off" };
  const target = (await listPreviewTargets(input.organizationId, policy)).find((t) => t.host === visit.host);
  if (!target) return { ok: false, status: 403, error: "host_not_registered" };
  const approval = visit.approvalId
    ? await prisma.deployApprovalRequest.findFirst({ where: { id: visit.approvalId, organizationId: input.organizationId }, select: { id: true, environmentId: true, repositoryFullName: true, commitSha: true } }).catch(() => null)
    : null;
  if (visit.approvalId && !approval) return { ok: false, status: 404, error: "approval_not_found" };
  if (visit.actor === "agent") {
    // An Agent visit must belong to an app run this person started; nobody can file one for the Agent by hand.
    const run = visit.agentRunId
      ? await prisma.agentActionProposal.findFirst({ where: { id: visit.agentRunId, organizationId: input.organizationId, proposedByUserId: input.userId }, select: { id: true } }).catch(() => null)
      : null;
    if (!run) return { ok: false, status: 404, error: "agent_run_not_found" };
  }
  const expected = approval?.commitSha ?? null;
  const match = buildMatch(target.liveCommitSha, expected);
  const buildChanged = Boolean(visit.seenCommitSha && target.liveCommitSha && buildMatch(target.liveCommitSha, visit.seenCommitSha) === "different");
  const seconds = visitSeconds(visit.startedAt, visit.endedAt);
  let row: VisitRow;
  try {
    row = await prisma.previewVisit.create({
      data: {
        organizationId: input.organizationId, userId: input.userId, actor: visit.actor, agentRunId: visit.actor === "agent" ? visit.agentRunId : null, host: visit.host,
        approvalId: approval?.id ?? null, environmentId: approval?.environmentId ?? target.environmentId, repositoryFullName: approval?.repositoryFullName ?? target.repositoryFullName, commitSha: expected,
        liveCommitSha: target.liveCommitSha, buildMatch: match, buildChanged, startedAt: new Date(visit.startedAt), endedAt: new Date(visit.endedAt), seconds,
        pages: visit.pages as unknown as Prisma.InputJsonValue, refused: visit.refused as unknown as Prisma.InputJsonValue, ...(visit.probe ? { probe: visit.probe as unknown as Prisma.InputJsonValue } : {}),
      },
      select: VISIT_SELECT,
    });
  } catch {
    return { ok: false, status: 503, error: "preview_history_unavailable" };
  }
  const view = visitView(row, await namesOf([input.userId]), null);
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId, actorUserId: input.userId, correlationId: input.correlationId ?? `preview_${row.id}`,
    kind: visit.actor === "agent" ? "preview.agent_visit_recorded" : "preview.visit_recorded",
    subjectKind: approval ? "environment" : "workspace", subjectId: approval ? approval.environmentId : input.organizationId,
    summary: `${visitSentence(view)}${approval ? ` Before deciding ${approval.repositoryFullName}@${approval.commitSha.slice(0, 12)}.` : ""}`.slice(0, 400),
    detailJson: { visitId: row.id, host: visit.host, approvalId: approval?.id ?? null, commitSha: expected, liveCommitSha: target.liveCommitSha, buildMatch: match, buildChanged, seconds, pages: visit.pages.map((p) => p.path), refused: visit.refused, probe: visit.probe },
  }).catch(() => undefined);
  return { ok: true, visit: { ...view, byYou: true } };
}
