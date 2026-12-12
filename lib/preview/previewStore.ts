import "server-only";
/**
 * Preview window, I/O boundary: the workspace's registered addresses, its setting, and recorded visits.
 * Decisions live in previewKernel.ts. Reads fall back to the default setting and an empty history while the
 * tables are not there yet, so the window works with V19's own addresses before the migration is applied.
 */
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { redactSecrets } from "@/lib/ai/contextRedaction";
import { cleanFacts } from "@/lib/hosting/hostingKernel";
import { defaultHost } from "@/lib/hosting/hostingPlatform";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import type { Prisma } from "@/lib/prismaClient";
import type { readPullHead } from "./previewPullHead";
import {
  DEFAULT_PREVIEW_POLICY, GATEWAY_LOOK_PHASE_LABEL, LOOK_NOTE_WINDOW_MS, validateLookNote, type LookNoteError, PREVIEW_MAX_SCREENSHOTS, gatewayLookPhase, sameRepository, PREVIEW_SCREENSHOT_WINDOW_MS, buildMatch, buildPreviewTargets, validatePreviewPolicy, validatePreviewScreenshot, validatePreviewVisit, visitSeconds, visitSentence,
  type BuildMatch, type PreviewActor, type PreviewPage, type PreviewPolicy, type PreviewPolicyError, type PreviewProbe, type PreviewScreenshotError, type PreviewScreenshotView, type PreviewTarget, type PreviewTargetInput, type PreviewVisitError, type PreviewVisitView,
} from "./previewKernel";

export async function readPreviewPolicy(organizationId: string): Promise<PreviewPolicy> {
  try {
    const row = await prisma.workspacePreviewPolicy.findUnique({ where: { organizationId }, select: { enabled: true, addedHosts: true, screenshots: true } });
    return row ? { enabled: row.enabled, addedHosts: row.addedHosts, screenshots: row.screenshots === true } : DEFAULT_PREVIEW_POLICY;
  } catch { /* the pictures column may not be there yet: read the setting without it */ }
  try {
    const row = await prisma.workspacePreviewPolicy.findUnique({ where: { organizationId }, select: { enabled: true, addedHosts: true } });
    return row ? { enabled: row.enabled, addedHosts: row.addedHosts, screenshots: false } : DEFAULT_PREVIEW_POLICY;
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
  const before = await readPreviewPolicy(input.organizationId);
  // A page that does not send the pictures choice (an older tab) leaves it as it was.
  const body = input.body && typeof input.body === "object" && !Array.isArray(input.body) && (input.body as Record<string, unknown>).screenshots === undefined
    ? { ...(input.body as Record<string, unknown>), screenshots: before.screenshots } : input.body;
  const parsed = validatePreviewPolicy(body);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error, ...(parsed.host !== undefined ? { host: parsed.host } : {}) };
  const values = { enabled: parsed.value.enabled, addedHosts: parsed.value.addedHosts, screenshots: parsed.value.screenshots, updatedBy: input.userId };
  try {
    await prisma.workspacePreviewPolicy.upsert({ where: { organizationId: input.organizationId }, create: { organizationId: input.organizationId, ...values }, update: values });
  } catch { return { ok: false, status: 503, error: "preview_setting_unavailable" }; }
  const added = parsed.value.addedHosts.filter((h) => !before.addedHosts.includes(h));
  const removed = before.addedHosts.filter((h) => !parsed.value.addedHosts.includes(h));
  const changes = [
    ...(before.enabled !== parsed.value.enabled ? [parsed.value.enabled ? "switched on" : "switched off"] : []),
    ...(added.length ? [`added ${added.join(", ")}`] : []),
    ...(removed.length ? [`removed ${removed.join(", ")}`] : []),
    ...(before.screenshots !== parsed.value.screenshots ? [parsed.value.screenshots ? "pictures of pages switched on" : "pictures of pages switched off"] : []),
  ];
  if (changes.length) {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId, actorUserId: input.userId, kind: "preview.setting_changed", subjectKind: "workspace", subjectId: input.organizationId,
      summary: `Preview window ${changes.join("; ")}`.slice(0, 300), detailJson: { enabled: parsed.value.enabled, added, removed, screenshots: parsed.value.screenshots },
    }).catch(() => undefined);
  }
  return { ok: true, policy: parsed.value };
}

type VisitRow = {
  id: string; userId: string; actor: string; host: string; approvalId: string | null; pullRequestNumber?: number | null; gatewayRequestId?: string | null; repositoryFullName: string | null; commitSha: string | null; liveCommitSha: string | null;
  buildMatch: string; buildChanged: boolean; startedAt: Date; seconds: number; pages: unknown; refused: unknown; probe: unknown; note?: string | null; size?: string | null;
};

const ROUND3_SELECT = { id: true, userId: true, actor: true, host: true, approvalId: true, pullRequestNumber: true, gatewayRequestId: true, repositoryFullName: true, commitSha: true, liveCommitSha: true, buildMatch: true, buildChanged: true, startedAt: true, seconds: true, pages: true, refused: true, probe: true } as const;
const { pullRequestNumber: _pr, gatewayRequestId: _gw, ...LEGACY_VISIT_SELECT } = ROUND3_SELECT;
void _pr; void _gw;
const VISIT_SELECT = { ...ROUND3_SELECT, note: true } as const;
/** The same select without the note, for the time before the note migration is applied (the note then reads as none). */
const NOTELESS_SELECT = ROUND3_SELECT as unknown as typeof VISIT_SELECT;
/** With the window size too (round 9). */
const SIZED_SELECT = { ...VISIT_SELECT, size: true } as unknown as typeof VISIT_SELECT;
const errorText = (error: unknown) => String((error as { message?: unknown })?.message ?? error);
/**
 * Runs a visit read with the note and size columns, and again without them while those columns are not there yet
 * (`sized` tells a write whether it may store the size). Only a missing note or size column falls back;
 * anything else (including a missing round 3 column) is the caller's to handle.
 */
async function withNotes<T>(read: (select: typeof VISIT_SELECT, sized: boolean) => Promise<T>): Promise<T> {
  const noteMissing = (error: unknown) => /\bnote(At)?\b/.test(errorText(error));
  try { return await read(SIZED_SELECT, true); } catch (error) {
    // The note came before the size: a missing note means neither is there yet.
    if (noteMissing(error)) return read(NOTELESS_SELECT, false);
    if (!/\bsize\b/.test(errorText(error))) throw error;
  }
  try { return await read(VISIT_SELECT, false); } catch (error) { if (!noteMissing(error)) throw error; }
  return read(NOTELESS_SELECT, false);
}

function visitView(row: VisitRow, names: Map<string, string>, viewerId: string | null, screenshots: PreviewScreenshotView[] = []): PreviewVisitView {
  const match: BuildMatch = row.buildMatch === "same" || row.buildMatch === "different" ? row.buildMatch : "unknown";
  return {
    id: row.id, host: row.host, actor: (row.actor === "agent" ? "agent" : "person") as PreviewActor, byName: names.get(row.userId) ?? "A former member", byYou: viewerId === row.userId,
    approvalId: row.approvalId, pullRequestNumber: row.pullRequestNumber ?? null, gatewayRequestId: row.gatewayRequestId ?? null, repositoryFullName: row.repositoryFullName, commitSha: row.commitSha, liveCommitSha: row.liveCommitSha, match, buildChanged: row.buildChanged,
    startedAt: row.startedAt.toISOString(), seconds: row.seconds, pages: Array.isArray(row.pages) ? row.pages as PreviewPage[] : [], refusedCount: Array.isArray(row.refused) ? row.refused.length : 0,
    probe: row.probe && typeof row.probe === "object" ? row.probe as PreviewProbe : null,
    screenshots,
    note: row.note ?? null,
    size: row.size === "phone" ? "phone" : "desktop",
  };
}

const SHOT_SELECT = { visitId: true, position: true, path: true, takenAt: true, width: true, height: true, bytes: true, sha256: true } as const;

/** Pictures (without their bytes) for a set of visits, by visit. Empty while the table is not there yet. */
async function screenshotsOf(organizationId: string, visitIds: string[]): Promise<Map<string, PreviewScreenshotView[]>> {
  const byVisit = new Map<string, PreviewScreenshotView[]>();
  if (visitIds.length === 0) return byVisit;
  const rows = await prisma.previewScreenshot.findMany({ where: { organizationId, visitId: { in: visitIds } }, orderBy: [{ visitId: "asc" }, { position: "asc" }], select: SHOT_SELECT }).catch(() => []);
  for (const row of rows) {
    const list = byVisit.get(row.visitId) ?? [];
    list.push({ position: row.position, path: row.path, takenAt: row.takenAt.toISOString(), width: row.width, height: row.height, bytes: row.bytes, sha256: row.sha256 });
    byVisit.set(row.visitId, list);
  }
  return byVisit;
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
    rows = await withNotes((select) => prisma.previewVisit.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take, select }))
      // Before the round 3 columns are there, the same visits are read without them.
      .catch(() => prisma.previewVisit.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take, select: LEGACY_VISIT_SELECT }));
  } catch { return []; }
  const [names, shots] = await Promise.all([namesOf(rows.map((r) => r.userId)), screenshotsOf(organizationId, rows.map((r) => r.id))]);
  return rows.map((row) => visitView(row, names, viewerId, shots.get(row.id) ?? []));
}

/** Every visit recorded for one repository commit, oldest first, for the release evidence pack. */
export async function listPreviewVisitsForCommit(organizationId: string, repositoryFullName: string, commitShas: string[]): Promise<Array<PreviewVisitView & { byEmail: string | null; endedAt: string; refused: Array<{ host: string; reason: string; at: string }> }>> {
  let rows: Array<VisitRow & { endedAt: Date }>;
  try {
    const where = { organizationId, repositoryFullName, commitSha: { in: commitShas } };
    rows = await withNotes((select) => prisma.previewVisit.findMany({ where, orderBy: { createdAt: "asc" }, take: 200, select: { ...select, endedAt: true } }))
      .catch(() => prisma.previewVisit.findMany({ where, orderBy: { createdAt: "asc" }, take: 200, select: { ...LEGACY_VISIT_SELECT, endedAt: true } }));
  } catch { return []; }
  if (rows.length === 0) return [];
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, name: true, email: true } }).catch(() => []);
  const names = new Map(users.map((u) => [u.id, u.name?.trim() || u.email]));
  const shots = await screenshotsOf(organizationId, rows.map((r) => r.id));
  return rows.map((row) => ({
    ...visitView(row, names, null, shots.get(row.id) ?? []), byEmail: users.find((u) => u.id === row.userId)?.email ?? null, endedAt: row.endedAt.toISOString(),
    refused: Array.isArray(row.refused) ? (row.refused as Array<{ host: string; reason: string; at: string }>) : [],
  }));
}

export type RecordScreenshotError = PreviewScreenshotError | "screenshots_off" | "visit_not_found" | "visit_closed" | "too_many_screenshots" | "preview_history_unavailable";

/**
 * Files one picture for a visit the same person just recorded. Only while the workspace keeps pictures, only
 * for a few minutes after the visit, and only up to the limit. The server computes the SHA-256 it stores.
 */
export async function recordPreviewScreenshot(input: { organizationId: string; userId: string; visitId: string; body: unknown; now?: Date }): Promise<{ ok: true; screenshot: PreviewScreenshotView } | { ok: false; status: number; error: RecordScreenshotError }> {
  const now = input.now ?? new Date();
  const parsed = validatePreviewScreenshot(input.body, now);
  if (!parsed.ok) return { ok: false, status: parsed.error === "screenshot_too_large" ? 413 : 400, error: parsed.error };
  const policy = await readPreviewPolicy(input.organizationId);
  if (!policy.enabled || !policy.screenshots) return { ok: false, status: 403, error: "screenshots_off" };
  const visit = await prisma.previewVisit.findFirst({ where: { id: input.visitId, organizationId: input.organizationId, userId: input.userId }, select: { id: true, host: true, approvalId: true, environmentId: true, createdAt: true, pages: true } }).catch(() => null);
  if (!visit) return { ok: false, status: 404, error: "visit_not_found" };
  if (now.getTime() - visit.createdAt.getTime() > PREVIEW_SCREENSHOT_WINDOW_MS) return { ok: false, status: 409, error: "visit_closed" };
  // A picture must be of a page the visit recorded.
  const paths = Array.isArray(visit.pages) ? (visit.pages as unknown as PreviewPage[]).map((page) => page?.path) : [];
  if (!paths.includes(parsed.value.path)) return { ok: false, status: 400, error: "screenshot_invalid" };
  const sha256 = createHash("sha256").update(parsed.value.data).digest("hex");
  let position: number;
  try {
    const count = await prisma.previewScreenshot.count({ where: { visitId: visit.id } });
    if (count >= PREVIEW_MAX_SCREENSHOTS) return { ok: false, status: 409, error: "too_many_screenshots" };
    position = count + 1;
    // Two uploads racing for one position: the unique index lets one through.
    await prisma.previewScreenshot.create({
      data: { organizationId: input.organizationId, visitId: visit.id, position, path: parsed.value.path, takenAt: new Date(parsed.value.takenAt), width: parsed.value.width, height: parsed.value.height, bytes: parsed.value.data.length, sha256, data: Buffer.from(parsed.value.data) },
      select: { id: true },
    });
  } catch {
    return { ok: false, status: 503, error: "preview_history_unavailable" };
  }
  const screenshot: PreviewScreenshotView = { position, path: parsed.value.path, takenAt: parsed.value.takenAt, width: parsed.value.width, height: parsed.value.height, bytes: parsed.value.data.length, sha256 };
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId, actorUserId: input.userId, correlationId: `preview_${visit.id}`, kind: "preview.screenshot_recorded",
    subjectKind: visit.approvalId && visit.environmentId ? "environment" : "workspace", subjectId: visit.approvalId && visit.environmentId ? visit.environmentId : input.organizationId,
    summary: `Picture ${position} of ${visit.host}${parsed.value.path} kept with the preview visit (sha256 ${sha256.slice(0, 12)}…).`.slice(0, 400),
    detailJson: { visitId: visit.id, approvalId: visit.approvalId, host: visit.host, position, path: parsed.value.path, sha256, bytes: screenshot.bytes, width: screenshot.width, height: screenshot.height },
  }).catch(() => undefined);
  return { ok: true, screenshot };
}

/**
 * The looks made for one pull request: those opened from it, and those made on a merge approval of its
 * current commit. Oldest first. Empty while the table or its round 3 columns are not there yet.
 */
export async function listPreviewVisitsForPull(organizationId: string, repository: string, number: number, headSha: string | null, viewerId: string | null): Promise<PreviewVisitView[]> {
  const names = [repository, `github:${repository}`, `forgejo:${repository}`];
  let rows: VisitRow[];
  try {
    rows = await withNotes((select) => prisma.previewVisit.findMany({
      where: { organizationId, repositoryFullName: { in: names, mode: "insensitive" }, OR: [{ pullRequestNumber: number }, ...(headSha ? [{ commitSha: headSha, approvalId: { not: null } }] : [])] },
      orderBy: { createdAt: "asc" }, take: 40, select,
    }));
  } catch { return []; }
  const [people, shots] = await Promise.all([namesOf(rows.map((r) => r.userId)), screenshotsOf(organizationId, rows.map((r) => r.id))]);
  return rows.map((row) => visitView(row, people, viewerId, shots.get(row.id) ?? []));
}

/**
 * The looks on a set of open pull requests, for the pull request list: keyed `owner/repo#n` (lower case), oldest first.
 * The same rows `listPreviewVisitsForPull` counts for one pull request (looks recorded on it, plus approval looks at its
 * head commit). One query for the whole list; an empty map while the table or its round 3 columns are not there yet.
 */
export async function listPreviewVisitsForPulls(organizationId: string, pulls: ReadonlyArray<{ repository: string; number: number; headSha: string | null }>, viewerId: string | null): Promise<Map<string, PreviewVisitView[]>> {
  const byPull = new Map<string, PreviewVisitView[]>();
  if (pulls.length === 0) return byPull;
  const names = [...new Set(pulls.flatMap((p) => [p.repository, `github:${p.repository}`, `forgejo:${p.repository}`]))];
  const numbers = [...new Set(pulls.map((p) => p.number))];
  const heads = [...new Set(pulls.map((p) => p.headSha).filter((sha): sha is string => !!sha))];
  let rows: VisitRow[];
  try {
    rows = await withNotes((select) => prisma.previewVisit.findMany({
      where: { organizationId, repositoryFullName: { in: names, mode: "insensitive" }, OR: [{ pullRequestNumber: { in: numbers } }, ...(heads.length ? [{ commitSha: { in: heads }, approvalId: { not: null } }] : [])] },
      orderBy: { createdAt: "asc" }, take: 400, select,
    }));
  } catch { return byPull; }
  if (rows.length === 0) return byPull;
  const people = await namesOf(rows.map((r) => r.userId));
  const bare = (name: string | null) => (name ?? "").replace(/^(github|forgejo):/i, "").toLowerCase();
  for (const pull of pulls) {
    const repo = pull.repository.toLowerCase();
    const head = pull.headSha?.toLowerCase() ?? null;
    const mine = rows.filter((row) => bare(row.repositoryFullName) === repo && (row.pullRequestNumber === pull.number || (!!head && !!row.approvalId && (row.commitSha ?? "").toLowerCase() === head)));
    if (mine.length) byPull.set(`${repo}#${pull.number}`, mine.map((row) => visitView(row, people, viewerId)));
  }
  return byPull;
}

/** The looks made for a set of Agent gateway requests, by request, oldest first. */
export async function listPreviewVisitsForGatewayRequests(organizationId: string, requestIds: string[], viewerId: string | null): Promise<Map<string, PreviewVisitView[]>> {
  const byRequest = new Map<string, PreviewVisitView[]>();
  if (requestIds.length === 0) return byRequest;
  let rows: VisitRow[];
  try {
    rows = await withNotes((select) => prisma.previewVisit.findMany({ where: { organizationId, gatewayRequestId: { in: requestIds } }, orderBy: { createdAt: "asc" }, take: 200, select }));
  } catch { return byRequest; }
  const [people, shots] = await Promise.all([namesOf(rows.map((r) => r.userId)), screenshotsOf(organizationId, rows.map((r) => r.id))]);
  for (const row of rows) {
    if (!row.gatewayRequestId) continue;
    const list = byRequest.get(row.gatewayRequestId) ?? [];
    list.push(visitView(row, people, viewerId, shots.get(row.id) ?? []));
    byRequest.set(row.gatewayRequestId, list);
  }
  return byRequest;
}

/** The bytes of one picture, for a member of the workspace it belongs to. */
export async function readPreviewScreenshot(organizationId: string, visitId: string, position: number): Promise<{ data: Uint8Array; sha256: string; path: string } | null> {
  if (!Number.isInteger(position) || position < 1 || position > PREVIEW_MAX_SCREENSHOTS) return null;
  const row = await prisma.previewScreenshot.findFirst({ where: { organizationId, visitId, position }, select: { data: true, sha256: true, path: true } }).catch(() => null);
  return row ? { data: new Uint8Array(row.data), sha256: row.sha256, path: row.path } : null;
}

export type RecordVisitError = PreviewVisitError | "preview_off" | "host_not_registered" | "approval_not_found" | "pull_request_not_found" | "gateway_request_not_found" | "host_not_for_subject" | "agent_run_not_found" | "preview_history_unavailable";

/** Records one visit the desktop reports. The host must be registered now; the approval must be the workspace's. */
export async function recordPreviewVisit(input: { organizationId: string; userId: string; body: unknown; correlationId?: string | null; pullHead?: typeof readPullHead }): Promise<{ ok: true; visit: PreviewVisitView } | { ok: false; status: number; error: RecordVisitError }> {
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
  // A look made for a pull request must be at an address of that repository, and the commit under review
  // is the pull request's head as GitHub reports it now (unknown when GitHub cannot be asked, never a guess).
  let pullHeadSha: string | null = null;
  if (visit.pullRequest) {
    if (!sameRepository(target.repositoryFullName, visit.pullRequest.repository)) return { ok: false, status: 403, error: "host_not_for_subject" };
    // Loaded only here: pages that merely list visits do not need the GitHub connection.
    const head = await (input.pullHead ?? (await import("./previewPullHead")).readPullHead)(input.organizationId, visit.pullRequest.repository, visit.pullRequest.number);
    if (head.state === "not_found") return { ok: false, status: 404, error: "pull_request_not_found" };
    pullHeadSha = head.state === "found" ? head.headSha : null;
  }
  // A look made for an Agent gateway request must be at an address of the environment the request names.
  const gatewayRequest = visit.gatewayRequestId
    ? await prisma.agentGatewayRequest.findFirst({ where: { id: visit.gatewayRequestId, organizationId: input.organizationId }, select: { id: true, environmentId: true, agentName: true, target: true, environment: true, decidedAt: true, outcomeAt: true } }).catch(() => null)
    : null;
  if (visit.gatewayRequestId && !gatewayRequest) return { ok: false, status: 404, error: "gateway_request_not_found" };
  if (gatewayRequest && (!gatewayRequest.environmentId || target.environmentId !== gatewayRequest.environmentId)) return { ok: false, status: 403, error: "host_not_for_subject" };
  if (visit.actor === "agent") {
    // An Agent visit must belong to an app run this person started; nobody can file one for the Agent by hand.
    const run = visit.agentRunId
      ? await prisma.agentActionProposal.findFirst({ where: { id: visit.agentRunId, organizationId: input.organizationId, proposedByUserId: input.userId }, select: { id: true } }).catch(() => null)
      : null;
    if (!run) return { ok: false, status: 404, error: "agent_run_not_found" };
  }
  const expected = approval?.commitSha ?? pullHeadSha;
  const match = buildMatch(target.liveCommitSha, expected);
  const buildChanged = Boolean(visit.seenCommitSha && target.liveCommitSha && buildMatch(target.liveCommitSha, visit.seenCommitSha) === "different");
  const seconds = visitSeconds(visit.startedAt, visit.endedAt);
  let row: VisitRow;
  try {
    row = await withNotes((select, sized) => prisma.previewVisit.create({
      data: {
        organizationId: input.organizationId, userId: input.userId, actor: visit.actor, agentRunId: visit.actor === "agent" ? visit.agentRunId : null, host: visit.host,
        approvalId: approval?.id ?? null, environmentId: approval?.environmentId ?? target.environmentId, repositoryFullName: approval?.repositoryFullName ?? target.repositoryFullName, commitSha: expected,
        ...(visit.pullRequest ? { pullRequestNumber: visit.pullRequest.number } : {}), ...(gatewayRequest ? { gatewayRequestId: gatewayRequest.id } : {}),
        liveCommitSha: target.liveCommitSha, buildMatch: match, buildChanged, startedAt: new Date(visit.startedAt), endedAt: new Date(visit.endedAt), seconds,
        pages: visit.pages as unknown as Prisma.InputJsonValue, refused: visit.refused as unknown as Prisma.InputJsonValue, ...(visit.probe ? { probe: visit.probe as unknown as Prisma.InputJsonValue } : {}),
        ...(sized && visit.size === "phone" ? { size: "phone" } : {}),
      },
      select,
    }));
  } catch {
    return { ok: false, status: 503, error: "preview_history_unavailable" };
  }
  const view = visitView(row, await namesOf([input.userId]), null);
  const forWhat = approval
    ? ` Before deciding ${approval.repositoryFullName}@${approval.commitSha.slice(0, 12)}.`
    : visit.pullRequest
      ? ` On pull request ${visit.pullRequest.repository}#${visit.pullRequest.number}${pullHeadSha ? ` at ${pullHeadSha.slice(0, 12)}` : ""}.`
      : gatewayRequest
        ? ` On the request from ${gatewayRequest.agentName} for ${gatewayRequest.environment}, ${GATEWAY_LOOK_PHASE_LABEL[gatewayLookPhase(visit.startedAt, gatewayRequest)]}.`
        : "";
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId, actorUserId: input.userId, correlationId: input.correlationId ?? `preview_${row.id}`,
    kind: visit.actor === "agent" ? "preview.agent_visit_recorded" : "preview.visit_recorded",
    subjectKind: approval || gatewayRequest?.environmentId ? "environment" : "workspace", subjectId: approval?.environmentId ?? gatewayRequest?.environmentId ?? input.organizationId,
    summary: `${visitSentence(view)}${forWhat}`.slice(0, 400),
    detailJson: { visitId: row.id, host: visit.host, approvalId: approval?.id ?? null, pullRequest: visit.pullRequest, gatewayRequestId: gatewayRequest?.id ?? null, commitSha: expected, liveCommitSha: target.liveCommitSha, buildMatch: match, buildChanged, seconds, size: visit.size, pages: visit.pages.map((p) => p.path), refused: visit.refused, probe: visit.probe },
  }).catch(() => undefined);
  return { ok: true, visit: { ...view, byYou: true } };
}

export type SaveLookNoteError = LookNoteError | "visit_not_found" | "note_window_closed" | "preview_history_unavailable";

/**
 * Writes (or clears) what a person says they checked during their own look. Only the person who took the look,
 * only for a look they took themselves (not one the Agent took for them), and only within a day of it ending.
 * The note is evidence in their words: it is audited and goes into the release evidence pack. It approves nothing.
 */
export async function saveLookNote(input: { organizationId: string; userId: string; visitId: string; body: unknown; correlationId?: string | null; now?: Date }): Promise<{ ok: true; visit: PreviewVisitView } | { ok: false; status: number; error: SaveLookNoteError }> {
  const now = input.now ?? new Date();
  const raw = input.body && typeof input.body === "object" ? (input.body as { note?: unknown }).note : undefined;
  const parsed = validateLookNote(raw, (text) => Object.keys(redactSecrets(text).redactions).length > 0);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  let visit: { id: string; userId: string; actor: string; host: string; endedAt: Date; approvalId: string | null; environmentId: string | null; note?: string | null } | null;
  try {
    visit = await withNotes((select) => prisma.previewVisit.findFirst({ where: { id: input.visitId, organizationId: input.organizationId }, select: { ...select, endedAt: true, environmentId: true } }));
  } catch { return { ok: false, status: 503, error: "preview_history_unavailable" }; }
  // Someone else's look (or the Agent's) reads as not found: a note is only ever the looker's own words.
  if (!visit || visit.userId !== input.userId || visit.actor !== "person") return { ok: false, status: 404, error: "visit_not_found" };
  if (now.getTime() - visit.endedAt.getTime() > LOOK_NOTE_WINDOW_MS) return { ok: false, status: 409, error: "note_window_closed" };
  let row: VisitRow;
  try {
    row = await prisma.previewVisit.update({ where: { id: visit.id }, data: { note: parsed.value, noteAt: now }, select: VISIT_SELECT });
  } catch { return { ok: false, status: 503, error: "preview_history_unavailable" }; }
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId, actorUserId: input.userId, correlationId: input.correlationId ?? `preview_note_${visit.id}`,
    kind: "preview.note_recorded",
    subjectKind: visit.environmentId ? "environment" : "workspace", subjectId: visit.environmentId ?? input.organizationId,
    summary: (parsed.value ? `Noted what they checked on ${visit.host}: ${parsed.value}` : `Removed their note on the look at ${visit.host}`).slice(0, 400),
    detailJson: { visitId: visit.id, host: visit.host, approvalId: visit.approvalId, note: parsed.value, previous: visit.note ?? null },
  }).catch(() => undefined);
  const shots = await screenshotsOf(input.organizationId, [row.id]);
  return { ok: true, visit: visitView(row, await namesOf([input.userId]), input.userId, shots.get(row.id) ?? []) };
}
