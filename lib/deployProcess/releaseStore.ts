import "server-only";
/**
 * Deploy process releases and lifecycles (IO boundary). A release pins a process version, a commit and the
 * lifecycle's phases; it never changes (a database trigger refuses updates). Deploying a release compiles the
 * pinned version for the environment and hands each part to the governed deploy, so every gate still runs.
 * Docs: docs/product/deploy-processes.md (Releases and lifecycles).
 */
import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { resolveDeploymentVariables, type ConfigSnapshotRepo } from "@/lib/releaseops/deploymentConfigSnapshot";
import { runGovernedDeploy } from "@/lib/releaseops/governedDeploy";
import { createCockpitGithubWriteGuard, resolveCockpitDeployActor } from "@/lib/hosting/cockpitDeployAuthority";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { resolveGitReference } from "@/lib/connectors/github/githubWriteClient";
import { readWatchSignals } from "@/lib/watch/watchStore";
import type { CiPipeline } from "@/lib/ci/ciKernel";
import { canonicalJson, readDefinition } from "./processKernel";
import { compileForEnvironment, type Compiled } from "./processCompile";
import { environmentFacts } from "./processStore";
import { lifecycleProgress, mayDeploy, readLifecycle, validateLifecycle, type EnvironmentProof, type LifecycleDefinition, type WatchState } from "./lifecycleKernel";
import {
  advanceRun, mayAnswerPause, partAfterPause, RELEASE_NOTES_CHARS, verifyMove, VERIFY_REASON_SENTENCE, snapshotCanonical, variableDrift, variablesCanonical, versionRefusal,
  type RunPart, type RunStatus, type VariableDrift,
} from "./releaseKernel";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const MAX_LIFECYCLES = 50;
const RUN_LIMIT = 200;

export type StoredPart = RunPart & { pipeline: CiPipeline };

async function audit(organizationId: string, kind: string, subjectId: string, summary: string, actorUserId: string | null, detailJson: Record<string, unknown>) {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "deploy_release", subjectId, summary, ...(actorUserId ? { actorUserId } : {}), detailJson }); } catch { /* best-effort */ }
}

// ---------- lifecycles ----------

export async function listLifecycles(organizationId: string) {
  const rows = await prisma.deployLifecycle.findMany({ where: { organizationId, archivedAt: null }, orderBy: { name: "asc" }, take: MAX_LIFECYCLES });
  return rows.map((r) => ({ id: r.id, slug: r.slug, name: r.name, phases: readLifecycle(r.phases).phases, updatedAt: r.updatedAt }));
}

export async function saveLifecycle(input: { organizationId: string; userId: string; slug: string; name: string; definition: LifecycleDefinition }): Promise<{ ok: true; slug: string } | { ok: false; status: 409 | 422; error: string; issues?: unknown }> {
  const slug = input.slug.trim().toLowerCase();
  const name = input.name.trim().slice(0, 80);
  if (!SLUG.test(slug) || !name) return { ok: false, status: 422, error: "lifecycle_name_invalid" };
  const environments = await environmentFacts(input.organizationId);
  const issues = validateLifecycle(input.definition, new Set(environments.map((e) => e.id)));
  if (issues.length) return { ok: false, status: 422, error: "lifecycle_invalid", issues };
  const phases = input.definition.phases.map((p) => ({ ...p, name: p.name.trim() }));
  const digest = sha256(canonicalJson({ phases }));
  const existing = await prisma.deployLifecycle.findFirst({ where: { organizationId: input.organizationId, slug } });
  if (!existing) {
    const count = await prisma.deployLifecycle.count({ where: { organizationId: input.organizationId, archivedAt: null } });
    if (count >= MAX_LIFECYCLES) return { ok: false, status: 409, error: "lifecycle_limit" };
    await prisma.deployLifecycle.create({ data: { organizationId: input.organizationId, slug, name, phases: { phases } as object, digest, createdByUserId: input.userId } });
  } else {
    await prisma.deployLifecycle.update({ where: { id: existing.id }, data: { name, phases: { phases } as object, digest, archivedAt: null } });
  }
  await audit(input.organizationId, existing ? "deploy_lifecycle.changed" : "deploy_lifecycle.created", slug, `${existing ? "Changed" : "Created"} lifecycle ${name}: ${phases.map((p) => p.name).join(" → ")}. Releases already made keep the phases they were made with.`, input.userId, { phases: phases.map((p) => ({ name: p.name, environments: p.environmentIds.length, minimum: p.minimum, soakMinutes: p.soakMinutes, watchHealthy: p.watchHealthy, optional: p.optional })), digest });
  return { ok: true, slug };
}

export async function setProcessLifecycle(organizationId: string, userId: string, processSlug: string, lifecycleSlug: string | null): Promise<{ ok: true } | { ok: false; status: 404; error: string }> {
  const process = await prisma.deployProcess.findFirst({ where: { organizationId, slug: processSlug, archivedAt: null } });
  if (!process) return { ok: false, status: 404, error: "process_not_found" };
  const lifecycle = lifecycleSlug ? await prisma.deployLifecycle.findFirst({ where: { organizationId, slug: lifecycleSlug, archivedAt: null } }) : null;
  if (lifecycleSlug && !lifecycle) return { ok: false, status: 404, error: "lifecycle_not_found" };
  await prisma.deployProcess.update({ where: { id: process.id }, data: { lifecycleId: lifecycle?.id ?? null } });
  await audit(organizationId, "deploy_process.lifecycle_set", process.slug, lifecycle ? `New releases of ${process.name} follow lifecycle ${lifecycle.name}` : `${process.name} has no lifecycle; it can't make releases`, userId, { lifecycle: lifecycle?.slug ?? null });
  return { ok: true };
}

// ---------- variables ----------

/** Digest of an environment's resolved variables: names and value hashes, never values. Null when unreadable. */
async function variablesDigest(organizationId: string, environmentId: string): Promise<string | null> {
  const resolved = await resolveDeploymentVariables(prisma as unknown as ConfigSnapshotRepo, { organizationId, environmentId }).catch(() => null);
  if (!resolved) return null;
  return sha256(variablesCanonical(resolved.map((v) => [v.key, sha256(v.value)] as const)));
}

/** Names of an environment's resolved variables, for the compile check. Undefined when unreadable (never "none"). */
async function variableNames(organizationId: string, environmentId: string): Promise<string[] | undefined> {
  const resolved = await resolveDeploymentVariables(prisma as unknown as ConfigSnapshotRepo, { organizationId, environmentId }).catch(() => null);
  return resolved ? resolved.map((v) => v.key) : undefined;
}

// ---------- releases ----------

export type CreateReleaseResult = { ok: true; version: string; commitSha: string } | { ok: false; status: number; error: string; message?: string };

export async function createRelease(input: { organizationId: string; userId: string; processSlug: string; version: string; sourceRef: string; sourceKind: "branch" | "tag"; notes: string | null }): Promise<CreateReleaseResult> {
  const { organizationId } = input;
  const process = await prisma.deployProcess.findFirst({ where: { organizationId, slug: input.processSlug, archivedAt: null } });
  if (!process) return { ok: false, status: 404, error: "process_not_found" };
  if (!process.repositoryFullName) return { ok: false, status: 409, error: "process_has_no_repository", message: "Name the repository this process deploys before making releases." };
  if (!process.lifecycleId || !process.currentVersion) return { ok: false, status: 409, error: process.lifecycleId ? "process_has_no_version" : "process_has_no_lifecycle", message: process.lifecycleId ? "Save the process's steps first." : "Choose the lifecycle releases follow first." };
  const [lifecycle, version, taken] = await Promise.all([
    prisma.deployLifecycle.findFirst({ where: { id: process.lifecycleId, organizationId, archivedAt: null } }),
    prisma.deployProcessVersion.findFirst({ where: { processId: process.id, version: process.currentVersion } }),
    prisma.deployRelease.findMany({ where: { processId: process.id }, select: { versionKey: true }, take: 5_000 }),
  ]);
  if (!lifecycle) return { ok: false, status: 409, error: "process_has_no_lifecycle" };
  if (!version) return { ok: false, status: 409, error: "process_has_no_version" };
  const refusal = versionRefusal(input.version, new Set(taken.map((t) => t.versionKey)));
  if (refusal) return { ok: false, status: 422, error: "version_invalid", message: refusal };
  const ref = input.sourceRef.trim().slice(0, 250);
  if (!ref) return { ok: false, status: 422, error: "source_ref_required" };
  const repo = parseRepositoryFullName(process.repositoryFullName.replace(/^github:/, ""));
  if (!repo) return { ok: false, status: 409, error: "repository_invalid" };
  const token = await resolveTenantScopedToken(organizationId, repo).catch(() => ({ ok: false as const }));
  if (!token.ok) return { ok: false, status: 503, error: "github_unavailable", message: "GitHub isn't connected for this repository." };
  const resolved = await resolveGitReference({ owner: repo.owner, repo: repo.repo, ref, kind: input.sourceKind, installationToken: token.token, signal: AbortSignal.timeout(8_000) }).catch(() => null);
  if (!resolved || !resolved.ok) return { ok: false, status: 409, error: "source_ref_not_found", message: `${ref} isn't a ${input.sourceKind} in ${process.repositoryFullName}.` };
  const commitSha = resolved.data.commitSha;
  const phases = readLifecycle(lifecycle.phases);
  const variables: Record<string, string> = {};
  for (const id of [...new Set(phases.phases.flatMap((p) => p.environmentIds))]) {
    const d = await variablesDigest(organizationId, id);
    if (d) variables[id] = d;
  }
  const snapshot = { processId: process.id, processVersion: version.version, processDigest: version.digest, repositoryFullName: process.repositoryFullName, sourceRef: ref, commitSha, lifecycleId: lifecycle.id, lifecycleDigest: lifecycle.digest, variables };
  const digest = sha256(snapshotCanonical(snapshot));
  const notes = input.notes?.trim().slice(0, RELEASE_NOTES_CHARS) || null;
  try {
    await prisma.deployRelease.create({ data: {
      organizationId, processId: process.id, version: input.version, versionKey: input.version.toLowerCase(), processVersion: version.version, processDigest: version.digest,
      repositoryFullName: process.repositoryFullName, sourceRef: ref, sourceKind: input.sourceKind, commitSha, lifecycleId: lifecycle.id, lifecycleDigest: lifecycle.digest,
      lifecyclePhases: phases as unknown as object, variablesDigests: variables, notes, digest, createdByUserId: input.userId,
    } });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return { ok: false, status: 409, error: "version_taken" };
    throw error;
  }
  await audit(organizationId, "deploy_release.created", `${process.slug}@${input.version}`, `Release ${input.version} of ${process.name}: process version ${version.version}, ${ref} at ${commitSha.slice(0, 12)}, lifecycle ${lifecycle.name}`, input.userId, { process: process.slug, version: input.version, processVersion: version.version, processDigest: version.digest, commitSha, sourceRef: ref, lifecycle: lifecycle.slug, lifecycleDigest: lifecycle.digest, digest, variablesRecorded: Object.keys(variables).length });
  return { ok: true, version: input.version, commitSha };
}

async function releaseBy(organizationId: string, processSlug: string, version: string) {
  const process = await prisma.deployProcess.findFirst({ where: { organizationId, slug: processSlug } });
  if (!process) return null;
  const release = await prisma.deployRelease.findFirst({ where: { processId: process.id, versionKey: version.toLowerCase() } });
  return release ? { process, release } : null;
}

async function watchFor(organizationId: string, environmentId: string, repositoryFullName: string, commitSha: string): Promise<WatchState> {
  const signals = await readWatchSignals(organizationId, { environmentId, repositoryFullName }).catch(() => null);
  if (!signals) return "unknown";
  if (!signals.length) return "not_watched";
  const mine = signals.filter((s) => s.release?.commitSha === commitSha);
  if (!mine.length) return "unknown";
  if (mine.some((s) => s.verdict === "failing")) return "failing";
  if (mine.some((s) => s.verdict === "unknown")) return "unknown";
  if (mine.some((s) => s.verdict === "degraded")) return "degraded";
  return "healthy";
}

/** The proof V19 has for a release in each of its lifecycle's environments. */
async function proofsFor(organizationId: string, release: { id: string; repositoryFullName: string; commitSha: string }, def: LifecycleDefinition): Promise<EnvironmentProof[]> {
  const runs = await prisma.deployReleaseRun.findMany({ where: { organizationId, releaseId: release.id }, orderBy: { createdAt: "asc" }, take: RUN_LIMIT });
  const envIds = [...new Set(def.phases.flatMap((p) => p.environmentIds))];
  return Promise.all(envIds.map(async (environmentId): Promise<EnvironmentProof> => {
    const mine = runs.filter((r) => r.environmentId === environmentId);
    const lastSuccess = [...mine].reverse().find((r) => r.status === "succeeded");
    const last = mine[mine.length - 1];
    const finishedAfter = mine.filter((r) => (r.status === "failed" || r.status === "cancelled") && (!lastSuccess || r.createdAt > lastSuccess.createdAt));
    return {
      environmentId,
      succeededAt: lastSuccess?.completedAt ?? null,
      running: !!last && (last.status === "running" || last.status === "waiting" || last.status === "verifying"),
      failedAfter: finishedAfter.length > 0 && last?.status !== "succeeded",
      watch: lastSuccess ? await watchFor(organizationId, environmentId, release.repositoryFullName, release.commitSha) : "unknown",
    };
  }));
}

export async function listReleases(organizationId: string, processSlug: string) {
  const process = await prisma.deployProcess.findFirst({ where: { organizationId, slug: processSlug } });
  if (!process) return null;
  const rows = await prisma.deployRelease.findMany({ where: { processId: process.id }, orderBy: { createdAt: "desc" }, take: 30 });
  const runs = rows.length ? await prisma.deployReleaseRun.findMany({ where: { organizationId, releaseId: { in: rows.map((r) => r.id) } }, select: { releaseId: true, environmentId: true, status: true }, take: 2_000 }) : [];
  return rows.map((r) => ({ version: r.version, commitSha: r.commitSha, sourceRef: r.sourceRef, processVersion: r.processVersion, createdAt: r.createdAt, createdByUserId: r.createdByUserId, notes: r.notes, digest: r.digest, environmentsReached: [...new Set(runs.filter((x) => x.releaseId === r.id && x.status === "succeeded").map((x) => x.environmentId))].length }));
}

/** One release: its evidence, where it stands in its lifecycle, and the compiled plan for every environment. */
export async function readRelease(organizationId: string, processSlug: string, version: string, now = new Date()) {
  const found = await releaseBy(organizationId, processSlug, version);
  if (!found) return null;
  const { process, release } = found;
  const def = readLifecycle(release.lifecyclePhases);
  const [environments, processVersion, runs, proofs] = await Promise.all([
    environmentFacts(organizationId),
    prisma.deployProcessVersion.findFirst({ where: { processId: process.id, version: release.processVersion } }),
    prisma.deployReleaseRun.findMany({ where: { organizationId, releaseId: release.id }, orderBy: { createdAt: "desc" }, take: 50 }),
    proofsFor(organizationId, release, def),
  ]);
  const name = (id: string) => environments.find((e) => e.id === id)?.name ?? "Removed environment";
  const progress = lifecycleProgress(def, proofs, now, name);
  const definition = readDefinition(processVersion?.definition ?? { steps: [] });
  const plans = (await Promise.all(def.phases.flatMap((p) => p.environmentIds).map(async (id) => {
    const env = environments.find((e) => e.id === id);
    if (!env) return null;
    const compiled = compileForEnvironment(definition, env, { releaseVersion: release.version, knownVariables: await variableNames(organizationId, id) });
    return { environmentId: id, environment: env.name, tier: env.tier, may: mayDeploy(progress, id), compiled: summarizeCompiled(compiled) };
  }))).filter(Boolean);
  const variables = release.variablesDigests as Record<string, string>;
  const drift = await Promise.all(Object.keys(variables).map(async (id) => [id, variableDrift(variables, id, await variablesDigest(organizationId, id))] as const));
  return {
    process: { slug: process.slug, name: process.name },
    release: {
      version: release.version, commitSha: release.commitSha, sourceRef: release.sourceRef, sourceKind: release.sourceKind, repositoryFullName: release.repositoryFullName,
      processVersion: release.processVersion, processDigest: release.processDigest, lifecycleDigest: release.lifecycleDigest, digest: release.digest, notes: release.notes,
      createdAt: release.createdAt, createdByUserId: release.createdByUserId, processChangedSince: process.currentVersion !== release.processVersion,
    },
    progress, plans, drift: Object.fromEntries(drift),
    runs: runs.map((r) => ({ id: r.id, environmentId: r.environmentId, environment: name(r.environmentId), status: r.status as RunStatus, part: r.part, parts: (r.parts as unknown as StoredPart[]).map(({ pipeline: _p, ...rest }) => rest), executionIds: r.executionIds, variableDrift: r.variableDrift, startedByUserId: r.startedByUserId, reason: r.reason, decisions: r.decisions, createdAt: r.createdAt, completedAt: r.completedAt })),
  };
}

/** The compiled plan without the generated shell text, for the screen (the exact runner text is in `steps[].run`). */
export function summarizeCompiled(c: Compiled) {
  return {
    ok: c.ok, problems: c.problems, notes: c.notes,
    parts: c.segments.map((s) => ({ steps: s.pipeline.steps.map((st) => ({ name: st.name, timeoutMinutes: st.timeoutMinutes, run: st.run })), stepSlugs: s.stepSlugs, secrets: s.pipeline.secrets ?? [], pauseAfter: s.pauseAfter })),
    skipped: c.plan.skipped,
  };
}

// ---------- deploying ----------

async function governedPart(organizationId: string, userId: string, release: { id: string; version: string; repositoryFullName: string; sourceRef: string; sourceKind: string; commitSha: string }, environmentId: string, part: number, pipeline: CiPipeline, idempotencyKey: string): Promise<{ response: NextResponse; executionId: string | null }> {
  const actor = await resolveCockpitDeployActor(organizationId, userId);
  if (!actor.ok) return { response: NextResponse.json({ ok: false, error: actor.error }, { status: actor.status }), executionId: null };
  const inner = new Request("https://v19.internal/api/control/deploy-processes", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    signal: AbortSignal.timeout(55_000),
    body: JSON.stringify({ repositoryFullName: release.repositoryFullName, environmentId, sourceRef: release.sourceRef, sourceKind: release.sourceKind === "tag" ? "tag" : "branch" }),
  }) as unknown as NextRequest;
  const response = await runGovernedDeploy(inner, actor.actor, (profile) => createCockpitGithubWriteGuard(inner, { organizationId, userId }, profile), {
    processRelease: { runnerPipeline: pipeline, releaseId: release.id, releaseVersion: release.version, segment: part, commitSha: release.commitSha },
  });
  const body = await response.clone().json().catch(() => null) as { data?: { execution?: { id?: unknown } | null } } | null;
  const id = body?.data?.execution?.id;
  return { response, executionId: typeof id === "string" ? id : null };
}

export type DeployReleaseResult =
  | { ok: true; runId: string; response: NextResponse }
  | { ok: false; status: number; error: string; message?: string; problems?: unknown }
  | { ok: false; passthrough: NextResponse };

export async function deployRelease(input: { organizationId: string; userId: string; processSlug: string; version: string; environmentId: string; idempotencyKey: string }, now = new Date()): Promise<DeployReleaseResult> {
  const { organizationId, userId } = input;
  const found = await releaseBy(organizationId, input.processSlug, input.version);
  if (!found) return { ok: false, status: 404, error: "release_not_found" };
  const { process, release } = found;
  const def = readLifecycle(release.lifecyclePhases);
  const active = await prisma.deployReleaseRun.findFirst({ where: { organizationId, releaseId: release.id, environmentId: input.environmentId, status: { in: ["running", "waiting", "verifying"] } } });
  if (active) return { ok: false, status: 409, error: "release_run_active", message: "This release is already deploying there." };
  const progress = lifecycleProgress(def, await proofsFor(organizationId, release, def), now);
  const may = mayDeploy(progress, input.environmentId);
  if (!may.ok) {
    await audit(organizationId, "deploy_release.promotion_refused", `${process.slug}@${release.version}`, `Release ${release.version} was not deployed: ${may.message}`, userId, { environmentId: input.environmentId, code: may.code });
    return { ok: false, status: 409, error: may.code, message: may.message };
  }
  const env = (await environmentFacts(organizationId)).find((e) => e.id === input.environmentId);
  if (!env) return { ok: false, status: 404, error: "environment_not_found" };
  const processVersion = await prisma.deployProcessVersion.findFirst({ where: { processId: process.id, version: release.processVersion } });
  if (!processVersion) return { ok: false, status: 409, error: "process_version_missing" };
  const compiled = compileForEnvironment(readDefinition(processVersion.definition), env, { releaseVersion: release.version, knownVariables: await variableNames(organizationId, env.id) });
  if (!compiled.ok) return { ok: false, status: 409, error: "process_not_runnable", message: "This release's steps can't run on the V19 Runner here yet.", problems: compiled.problems };
  const parts: StoredPart[] = compiled.segments.map((s) => ({ stepSlugs: s.stepSlugs, pauseAfter: s.pauseAfter, pipeline: s.pipeline }));
  const first = parts.findIndex((p) => p.stepSlugs.length > 0);
  const drift: VariableDrift = variableDrift(release.variablesDigests as Record<string, string>, input.environmentId, await variablesDigest(organizationId, input.environmentId));
  const { response, executionId } = await governedPart(organizationId, userId, release, input.environmentId, first, parts[first]!.pipeline, input.idempotencyKey);
  if (!executionId) return { ok: false, passthrough: response };
  const run = await prisma.deployReleaseRun.create({ data: { organizationId, releaseId: release.id, environmentId: input.environmentId, status: "running", part: first, parts: parts as unknown as object, executionIds: [executionId], variableDrift: drift, startedByUserId: userId } });
  await audit(organizationId, "deploy_release.run_started", `${process.slug}@${release.version}`, `Started release ${release.version} of ${process.name} in ${env.name}: ${parts.length} part${parts.length === 1 ? "" : "s"} on the V19 Runner${drift === "changed" ? "; its variables changed since the release was made" : ""}`, userId, { runId: run.id, environmentId: env.id, executionId, parts: parts.map((p) => ({ steps: p.stepSlugs, pauseAfter: p.pauseAfter?.slug ?? null })), variableDrift: drift, releaseDigest: release.digest });
  return { ok: true, runId: run.id, response };
}

/** A person answers the pause a run is waiting on: continue starts the next part through the governed deploy. */
export async function answerPause(input: { organizationId: string; userId: string; runId: string; decision: "continue" | "abort"; note: string; idempotencyKey: string }, now = new Date()): Promise<DeployReleaseResult> {
  const run = await prisma.deployReleaseRun.findFirst({ where: { id: input.runId, organizationId: input.organizationId } });
  if (!run) return { ok: false, status: 404, error: "run_not_found" };
  if (run.status !== "waiting") return { ok: false, status: 409, error: "run_not_waiting" };
  const parts = run.parts as unknown as StoredPart[];
  const pause = parts[run.part]?.pauseAfter;
  if (!pause) return { ok: false, status: 409, error: "run_not_waiting" };
  const note = input.note.trim().slice(0, 500);
  if (note.length < 3) return { ok: false, status: 422, error: "note_required", message: "Say in a few words what you checked." };
  const membership = await prisma.orgMembership.findFirst({ where: { organizationId: input.organizationId, userId: input.userId, acceptedAt: { not: null } }, select: { role: true } });
  if (!membership) return { ok: false, status: 403, error: "workspace_membership_required" };
  const group = pause.responsibleGroupId ? await prisma.approverGroup.findFirst({ where: { id: pause.responsibleGroupId, organizationId: input.organizationId }, select: { memberUserIds: true } }) : null;
  const allowed = mayAnswerPause(pause, { userId: input.userId, role: String(membership.role), inResponsibleGroup: !!group?.memberUserIds.includes(input.userId) }, run.startedByUserId);
  if (!allowed.ok) return { ok: false, status: 403, error: "pause_not_yours", message: allowed.reason };
  const release = await prisma.deployRelease.findFirst({ where: { id: run.releaseId, organizationId: input.organizationId } });
  if (!release) return { ok: false, status: 404, error: "release_not_found" };
  const decisions = [...((run.decisions as unknown[]) ?? []), { part: run.part, decision: input.decision, userId: input.userId, note, at: now.toISOString() }];
  const subject = `${release.version}:${run.environmentId}`;
  if (input.decision === "abort") {
    const won = await prisma.deployReleaseRun.updateMany({ where: { id: run.id, status: "waiting" }, data: { status: "cancelled", reason: "stopped_at_pause", decisions: decisions as object, completedAt: now } });
    if (won.count !== 1) return { ok: false, status: 409, error: "run_not_waiting" };
    await audit(input.organizationId, "deploy_release.pause_answered", subject, `Stopped release ${release.version} at "${pause.name}": ${note}. Steps already run are not undone.`, input.userId, { runId: run.id, decision: "abort", part: run.part });
    return { ok: true, runId: run.id, response: NextResponse.json({ ok: true, data: { status: "cancelled" } }) };
  }
  const next = partAfterPause({ part: run.part, parts });
  if (next === null) {
    const won = await prisma.deployReleaseRun.updateMany({ where: { id: run.id, status: "waiting" }, data: { status: "succeeded", decisions: decisions as object, completedAt: now } });
    if (won.count !== 1) return { ok: false, status: 409, error: "run_not_waiting" };
    await audit(input.organizationId, "deploy_release.pause_answered", subject, `Confirmed "${pause.name}" for release ${release.version}: ${note}. That was the last step.`, input.userId, { runId: run.id, decision: "continue", part: run.part });
    return { ok: true, runId: run.id, response: NextResponse.json({ ok: true, data: { status: "succeeded" } }) };
  }
  // Claim the pause before starting anything, so two people pressing Continue start one part.
  const claimed = await prisma.deployReleaseRun.updateMany({ where: { id: run.id, status: "waiting", part: run.part }, data: { status: "running", part: next, reason: null, decisions: decisions as object } });
  if (claimed.count !== 1) return { ok: false, status: 409, error: "run_not_waiting" };
  const { response, executionId } = await governedPart(input.organizationId, input.userId, release, run.environmentId, next, parts[next]!.pipeline, input.idempotencyKey);
  if (!executionId) {
    // The next part didn't start (an approval, a freeze, a gate): the run waits at the same pause again.
    await prisma.deployReleaseRun.updateMany({ where: { id: run.id, status: "running", part: next }, data: { status: "waiting", part: run.part, decisions: run.decisions as object } });
    return { ok: false, passthrough: response };
  }
  await prisma.deployReleaseRun.update({ where: { id: run.id }, data: { executionIds: [...run.executionIds, executionId] } });
  await audit(input.organizationId, "deploy_release.pause_answered", subject, `Confirmed "${pause.name}" for release ${release.version}: ${note}. Part ${next + 1} started.`, input.userId, { runId: run.id, decision: "continue", part: run.part, executionId });
  return { ok: true, runId: run.id, response };
}

/** Cron: move runs on when their current part's deploy ends, and when a verify step's time with V19 Watch is up. */
export async function tendReleaseRuns(now = new Date()): Promise<{ checked: number; moved: number }> {
  const runs = await prisma.deployReleaseRun.findMany({ where: { status: { in: ["running", "verifying"] } }, orderBy: { updatedAt: "asc" }, take: RUN_LIMIT });
  let moved = 0;
  for (const run of runs) {
    try {
      if (run.status === "verifying") { if (await tendVerifying(run, now)) moved++; continue; }
      const executionId = run.executionIds[run.executionIds.length - 1];
      const execution = executionId ? await prisma.deploymentExecution.findFirst({ where: { id: executionId, organizationId: run.organizationId }, select: { status: true, conclusion: true } }).catch(() => null) : null;
      const parts = run.parts as unknown as StoredPart[];
      const move = advanceRun({ status: "running", part: run.part, parts, execution: execution ? { status: String(execution.status), conclusion: execution.conclusion ? String(execution.conclusion) : null } : null });
      if (move.kind === "none") continue;
      const data = move.kind === "pause" ? { status: "waiting" } : move.kind === "verify" ? { status: "verifying" } : move.kind === "succeed" ? { status: "succeeded", completedAt: now } : { status: "failed", reason: move.reason, completedAt: now };
      const won = await prisma.deployReleaseRun.updateMany({ where: { id: run.id, status: "running", part: run.part }, data });
      if (won.count !== 1) continue;
      moved++;
      const release = await prisma.deployRelease.findFirst({ where: { id: run.releaseId }, select: { version: true } });
      const label = release?.version ?? run.releaseId;
      const pauseName = parts[run.part]?.pauseAfter?.name;
      const summary = move.kind === "pause" ? `Release ${label} is waiting for a person: ${pauseName ?? "manual intervention"}`
        : move.kind === "verify" ? `Release ${label} is checking with V19 Watch: ${pauseName ?? "verification"} (${parts[run.part]?.pauseAfter?.verifyMinutes} minutes)`
        : move.kind === "succeed" ? `Release ${label} deployed` : `Release ${label} failed in part ${run.part + 1}`;
      const kind = move.kind === "pause" ? "deploy_release.waiting" : move.kind === "verify" ? "deploy_release.verifying" : move.kind === "succeed" ? "deploy_release.run_succeeded" : "deploy_release.run_failed";
      await audit(run.organizationId, kind, `${label}:${run.environmentId}`, summary, null, { runId: run.id, part: run.part, executionId });
    } catch {
      /* one run's failure never stops the others */
    }
  }
  return { checked: runs.length, moved };
}

type RunRow = Awaited<ReturnType<typeof prisma.deployReleaseRun.findMany>>[number];

/** A run at a verify step: read V19 Watch for this release there and decide. The step started when the run became verifying. */
async function tendVerifying(run: RunRow, now: Date): Promise<boolean> {
  const parts = run.parts as unknown as StoredPart[];
  const pause = parts[run.part]?.pauseAfter;
  const release = await prisma.deployRelease.findFirst({ where: { id: run.releaseId }, select: { id: true, version: true, repositoryFullName: true, sourceRef: true, sourceKind: true, commitSha: true } });
  if (!pause?.verifyMinutes || !release) return false;
  const watch = await watchFor(run.organizationId, run.environmentId, release.repositoryFullName, release.commitSha);
  const move = verifyMove({ minutes: pause.verifyMinutes, since: run.updatedAt, now, watch });
  if (move.kind === "none") return false;
  const subject = `${release.version}:${run.environmentId}`;
  const decisions = [...((run.decisions as unknown as unknown[]) ?? []), { part: run.part, decision: move.kind === "continue" ? "verified" : move.kind === "fail" ? "verification_failed" : "verification_asked", userId: null, note: `V19 Watch: ${watch}`, at: now.toISOString() }];
  if (move.kind === "fail") {
    const won = await prisma.deployReleaseRun.updateMany({ where: { id: run.id, status: "verifying", part: run.part }, data: { status: "failed", reason: move.reason, decisions: decisions as object, completedAt: now } });
    if (won.count !== 1) return false;
    await audit(run.organizationId, "deploy_release.verification_failed", subject, `Release ${release.version} stopped at "${pause.name}": V19 Watch says failing. Steps already run are not undone.`, null, { runId: run.id, part: run.part, watch });
    return true;
  }
  if (move.kind === "ask") {
    const won = await prisma.deployReleaseRun.updateMany({ where: { id: run.id, status: "verifying", part: run.part }, data: { status: "waiting", reason: move.reason, decisions: decisions as object } });
    if (won.count !== 1) return false;
    await audit(run.organizationId, "deploy_release.verification_asked", subject, `Release ${release.version} waits for a person at "${pause.name}": ${VERIFY_REASON_SENTENCE[move.reason]}`, null, { runId: run.id, part: run.part, watch });
    return true;
  }
  const next = partAfterPause({ part: run.part, parts });
  if (next === null) {
    const won = await prisma.deployReleaseRun.updateMany({ where: { id: run.id, status: "verifying", part: run.part }, data: { status: "succeeded", decisions: decisions as object, completedAt: now } });
    if (won.count !== 1) return false;
    await audit(run.organizationId, "deploy_release.verified", subject, `Release ${release.version} verified by V19 Watch at "${pause.name}" (healthy for ${pause.verifyMinutes} minutes). That was the last step.`, null, { runId: run.id, part: run.part });
    return true;
  }
  const claimed = await prisma.deployReleaseRun.updateMany({ where: { id: run.id, status: "verifying", part: run.part }, data: { status: "running", part: next, decisions: decisions as object } });
  if (claimed.count !== 1) return false;
  // The next part goes through every gate again, as the person who started the run.
  const { executionId } = await governedPart(run.organizationId, run.startedByUserId, release, run.environmentId, next, parts[next]!.pipeline, `verify:${run.id}:${next}`);
  if (!executionId) {
    await prisma.deployReleaseRun.updateMany({ where: { id: run.id, status: "running", part: next }, data: { status: "waiting", part: run.part, reason: "verified_next_part_held" } });
    await audit(run.organizationId, "deploy_release.verification_asked", subject, `Release ${release.version} was verified at "${pause.name}", but the next part didn't start (an approval, freeze or gate); a person continues it.`, null, { runId: run.id, part: run.part });
    return true;
  }
  await prisma.deployReleaseRun.update({ where: { id: run.id }, data: { executionIds: [...run.executionIds, executionId] } });
  await audit(run.organizationId, "deploy_release.verified", subject, `Release ${release.version} verified by V19 Watch at "${pause.name}" (healthy for ${pause.verifyMinutes} minutes). Part ${next + 1} started.`, null, { runId: run.id, part: run.part, executionId });
  return true;
}

/** Pauses waiting for a person, for the bell and Needs you. Unreadable is null, never zero. */
export async function waitingPauses(organizationId: string): Promise<Array<{ runId: string; release: string; process: string; environmentId: string; pause: string; since: Date }> | null> {
  try {
    const runs = await prisma.deployReleaseRun.findMany({ where: { organizationId, status: "waiting" }, orderBy: { updatedAt: "asc" }, take: 50 });
    if (!runs.length) return [];
    const releases = await prisma.deployRelease.findMany({ where: { id: { in: runs.map((r) => r.releaseId) } }, select: { id: true, version: true, processId: true } });
    const processes = await prisma.deployProcess.findMany({ where: { id: { in: releases.map((r) => r.processId) } }, select: { id: true, slug: true } });
    return runs.map((r) => {
      const rel = releases.find((x) => x.id === r.releaseId);
      return { runId: r.id, release: rel?.version ?? "", process: processes.find((p) => p.id === rel?.processId)?.slug ?? "", environmentId: r.environmentId, pause: (r.parts as unknown as StoredPart[])[r.part]?.pauseAfter?.name ?? "Manual intervention", since: r.updatedAt };
    });
  } catch {
    return null;
  }
}
