import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { recordOutcome, submitChange } from "@/lib/changes/changeIntake";
import {
  canonicalJson, changeImpact, diffProcess, environmentsToApprove, hasErrors, readDefinition, validateProcess,
  type EnvironmentFacts, type EnvironmentImpact, type Issue, type ProcessDefinition, type StepChange,
} from "./processKernel";
import { looksLikeSecretValue } from "@/lib/releaseops/scopedVariables";
import { BUILT_IN_TEMPLATES, validateTemplate, type StepTemplate } from "./stepTemplates";

/**
 * Deploy processes (IO boundary). Versions are immutable. Saving a version applies at once unless it
 * changes what runs in a production environment: then it waits for that environment's approval, through
 * the shared change intake (kind deploy_process), so freezes, change windows, change tickets and the
 * environment's own approver group all apply. Docs: docs/product/deploy-processes.md.
 */

export const PROCESS_SUBMITTER = "v19-deploy-processes";
const MAX_PROCESSES = 200;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const definitionDigest = (def: ProcessDefinition) => sha256(canonicalJson(def));

async function audit(organizationId: string, kind: string, subjectId: string, summary: string, actorUserId: string | null, detailJson: Record<string, unknown>, outcome: "ok" | "rejected" = "ok") {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "deploy_process", subjectId, outcome, summary, ...(actorUserId ? { actorUserId } : {}), detailJson }); } catch { /* best-effort */ }
}

export async function environmentFacts(organizationId: string): Promise<EnvironmentFacts[]> {
  const rows = await prisma.environment.findMany({ where: { organizationId }, select: { id: true, slug: true, name: true, tier: true, tags: true }, orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }], take: 200 });
  return rows.map((r) => ({ id: r.id, slug: r.slug, name: r.name, tier: String(r.tier), tags: r.tags ?? [] }));
}

export async function workspaceTemplates(organizationId: string): Promise<StepTemplate[]> {
  const rows = await prisma.deployStepTemplate.findMany({ where: { organizationId }, orderBy: [{ templateId: "asc" }, { version: "desc" }], take: 500 });
  return rows.map((r) => ({ ...(r.definition as unknown as StepTemplate), id: r.templateId, version: r.version, builtIn: false }));
}

export async function templateLibrary(organizationId: string): Promise<StepTemplate[]> {
  return [...BUILT_IN_TEMPLATES, ...(await workspaceTemplates(organizationId))];
}

// ---------- reading ----------

export async function listProcesses(organizationId: string) {
  const [rows, open] = await Promise.all([
    prisma.deployProcess.findMany({ where: { organizationId, archivedAt: null }, orderBy: { name: "asc" }, take: MAX_PROCESSES }),
    prisma.deployProcessChange.findMany({ where: { organizationId, status: "awaiting_approval" }, select: { processId: true } }),
  ]);
  const waiting = new Set(open.map((o) => o.processId));
  const versions = rows.length ? await prisma.deployProcessVersion.findMany({ where: { organizationId, OR: rows.map((r) => ({ processId: r.id, version: r.currentVersion })) }, select: { processId: true, definition: true, createdAt: true } }) : [];
  const byProcess = new Map(versions.map((v) => [v.processId, v]));
  return rows.map((r) => {
    const def = readDefinition(byProcess.get(r.id)?.definition);
    return { slug: r.slug, name: r.name, description: r.description, repositoryFullName: r.repositoryFullName, version: r.currentVersion, steps: def.steps.length, manualSteps: def.steps.filter((s) => s.kind === "manual_intervention").length, savedAt: byProcess.get(r.id)?.createdAt ?? null, waitingForApproval: waiting.has(r.id) };
  });
}

export async function readProcess(organizationId: string, slug: string) {
  const process = await prisma.deployProcess.findFirst({ where: { organizationId, slug, archivedAt: null } });
  if (!process) return null;
  const [versions, changes, environments, library] = await Promise.all([
    prisma.deployProcessVersion.findMany({ where: { processId: process.id }, orderBy: { version: "desc" }, take: 50 }),
    prisma.deployProcessChange.findMany({ where: { processId: process.id }, orderBy: { createdAt: "desc" }, take: 10 }),
    environmentFacts(organizationId),
    templateLibrary(organizationId),
  ]);
  const current = versions.find((v) => v.version === process.currentVersion);
  const definition = readDefinition(current?.definition ?? { steps: [] });
  return {
    process: { slug: process.slug, name: process.name, description: process.description, repositoryFullName: process.repositoryFullName, version: process.currentVersion },
    definition,
    issues: validateProcess(definition, environments),
    environments,
    versions: versions.map((v, i) => ({ version: v.version, digest: v.digest, note: v.note, createdByUserId: v.createdByUserId, createdAt: v.createdAt, approved: !!v.changeRequestId, changes: diffProcess(readDefinition(versions[i + 1]?.definition ?? { steps: [] }), readDefinition(v.definition)) })),
    changes: changes.map((c) => ({ id: c.id, status: c.status, baseVersion: c.baseVersion, note: c.note, requestedBy: c.requestedBy, createdAt: c.createdAt, completedAt: c.completedAt, blockedReason: c.blockedReason, blockedDetail: c.blockedDetail, concerns: c.concerns, environmentIds: c.environmentIds, approvalRequestIds: c.approvalRequestIds, changes: diffProcess(definition, readDefinition(c.definition)), definition: c.status === "awaiting_approval" ? readDefinition(c.definition) : undefined })),
    templates: library,
  };
}

// ---------- writing ----------

export type CreateResult = { ok: true; slug: string } | { ok: false; status: 409 | 422; error: string };

export async function createProcess(input: { organizationId: string; userId: string; slug: string; name: string; description: string | null; repositoryFullName: string | null }): Promise<CreateResult> {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(input.slug)) return { ok: false, status: 422, error: "slug_invalid" };
  if (!input.name.trim() || input.name.length > 80) return { ok: false, status: 422, error: "name_invalid" };
  if (input.repositoryFullName && !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(input.repositoryFullName)) return { ok: false, status: 422, error: "repository_invalid" };
  const count = await prisma.deployProcess.count({ where: { organizationId: input.organizationId, archivedAt: null } });
  if (count >= MAX_PROCESSES) return { ok: false, status: 409, error: "too_many_processes" };
  try {
    await prisma.deployProcess.create({ data: { organizationId: input.organizationId, slug: input.slug, name: input.name.trim(), description: input.description?.trim() || null, repositoryFullName: input.repositoryFullName, createdByUserId: input.userId } });
  } catch { return { ok: false, status: 409, error: "process_exists" }; }
  await audit(input.organizationId, "deploy_process.created", input.slug, `Deploy process ${input.name.trim()} created`, input.userId, { slug: input.slug });
  return { ok: true, slug: input.slug };
}

export type SaveResult =
  | { ok: true; outcome: "saved"; version: number; impact: EnvironmentImpact[] }
  | { ok: true; outcome: "awaiting_approval"; changeId: string; environments: string[]; impact: EnvironmentImpact[] }
  | { ok: true; outcome: "unchanged"; version: number }
  | { ok: false; status: 404 | 409 | 422 | 503; error: string; issues?: Issue[]; detail?: string };

/** Save a new version. expectedVersion is the version the editor started from; a newer one in between refuses. */
/** A process variable whose value looks like a credential is refused, by name only: credentials live in V19 Secrets. */
export function credentialIssues(def: ProcessDefinition): Issue[] {
  return (def.variables ?? []).filter((v) => typeof v.value === "string" && looksLikeSecretValue(v.value)).map((v) => ({ level: "error" as const, stepSlug: null, code: "variable_looks_secret", message: `${v.name} looks like a credential. Keep it in V19 Secrets and read it with #{secret.<name>}.` }));
}

export async function saveProcessVersion(input: { organizationId: string; userId: string; slug: string; expectedVersion: number; definition: ProcessDefinition; note: string | null; now?: Date }): Promise<SaveResult> {
  const now = input.now ?? new Date();
  const process = await prisma.deployProcess.findFirst({ where: { organizationId: input.organizationId, slug: input.slug, archivedAt: null } });
  if (!process) return { ok: false, status: 404, error: "process_not_found" };
  if (process.currentVersion !== input.expectedVersion) return { ok: false, status: 409, error: "version_moved", detail: `Version ${process.currentVersion} was saved after you opened it.` };
  const open = await prisma.deployProcessChange.findFirst({ where: { processId: process.id, status: "awaiting_approval" }, select: { id: true } });
  if (open) return { ok: false, status: 409, error: "change_waiting", detail: "A change to this process is waiting for approval. Withdraw it or wait for the decision." };
  const environments = await environmentFacts(input.organizationId);
  const issues = [...validateProcess(input.definition, environments), ...credentialIssues(input.definition)];
  if (hasErrors(issues)) return { ok: false, status: 422, error: "process_invalid", issues };
  const note = input.note?.trim().slice(0, 500) || null;
  const current = process.currentVersion ? await prisma.deployProcessVersion.findFirst({ where: { processId: process.id, version: process.currentVersion } }) : null;
  const before = readDefinition(current?.definition ?? { steps: [] });
  const digest = definitionDigest(input.definition);
  if (current && current.digest === digest) return { ok: true, outcome: "unchanged", version: process.currentVersion };
  const impact = changeImpact(before, input.definition, environments);
  const approve = environmentsToApprove(impact);
  // The first version of a new process runs nowhere yet, but a first version with production steps is still
  // what production will run, so it is governed like any other.
  if (!approve.length) {
    const version = await writeVersion({ organizationId: input.organizationId, processId: process.id, baseVersion: process.currentVersion, definition: input.definition, digest, note, userId: input.userId, changeRequestId: null, now });
    if (!version) return { ok: false, status: 409, error: "version_moved" };
    await audit(input.organizationId, "deploy_process.version_saved", process.slug, `Deploy process ${process.name} version ${version} saved (${describeChanges(diffProcess(before, input.definition))}); no production environment's plan changes`, input.userId, { slug: process.slug, version, digest, environmentsChanged: impact.filter((i) => i.changed).map((i) => i.environment.slug) });
    return { ok: true, outcome: "saved", version, impact };
  }
  const change = await prisma.deployProcessChange.create({ data: {
    organizationId: input.organizationId, processId: process.id, baseVersion: process.currentVersion, definition: input.definition as object, digest, note, requestedBy: input.userId,
    environmentIds: approve.map((a) => a.environment.id), changeIds: approve.map(() => ""), approvalRequestIds: approve.map(() => ""),
    concerns: approve.map((a) => ({ environmentSlug: a.environment.slug, concerns: a.concerns })),
  } });
  await audit(input.organizationId, "deploy_process.change_requested", process.slug, `Deploy process ${process.name}: a new version changes what runs in ${approve.map((a) => a.environment.name).join(", ")}, so it waits for approval there`, input.userId, { slug: process.slug, changeId: change.id, digest, environments: approve.map((a) => a.environment.slug), concerns: approve.flatMap((a) => a.concerns) });
  await advanceProcessChange(change.id, now).catch(() => undefined);
  return { ok: true, outcome: "awaiting_approval", changeId: change.id, environments: approve.map((a) => a.environment.slug), impact };
}

async function writeVersion(input: { organizationId: string; processId: string; baseVersion: number; definition: ProcessDefinition; digest: string; note: string | null; userId: string; changeRequestId: string | null; now: Date }): Promise<number | null> {
  const next = input.baseVersion + 1;
  try {
    await prisma.$transaction(async (tx) => {
      const moved = await tx.deployProcess.updateMany({ where: { id: input.processId, currentVersion: input.baseVersion }, data: { currentVersion: next } });
      if (moved.count !== 1) throw new Error("version_moved");
      await tx.deployProcessVersion.create({ data: { organizationId: input.organizationId, processId: input.processId, version: next, definition: input.definition as object, digest: input.digest, note: input.note, createdByUserId: input.userId, changeRequestId: input.changeRequestId, createdAt: input.now } });
    });
    return next;
  } catch { return null; }
}

export function describeChanges(changes: readonly StepChange[]): string {
  if (!changes.length) return "no step changes";
  const count = (k: StepChange["change"]) => changes.filter((c) => c.change === k).length;
  return (["added", "changed", "removed", "moved"] as const).filter((k) => count(k)).map((k) => `${count(k)} ${k}`).join(", ");
}

/** The text the approvers' change is about: the whole new process, canonical. */
export function processChangeContent(slug: string, def: ProcessDefinition): string {
  return canonicalJson({ process: slug, definition: def });
}

/**
 * Submit and settle the change in each production environment. Safe to call repeatedly; a lease on
 * updatedAt keeps two callers apart. Applies the version once every environment allowed it.
 */
export async function advanceProcessChange(changeRequestId: string, now = new Date()): Promise<void> {
  const req = await prisma.deployProcessChange.findFirst({ where: { id: changeRequestId } });
  if (!req || req.status !== "awaiting_approval") return;
  const lease = await prisma.deployProcessChange.updateMany({ where: { id: req.id, updatedAt: req.updatedAt }, data: { blockedDetail: null } });
  if (lease.count !== 1) return;
  const process = await prisma.deployProcess.findFirst({ where: { id: req.processId } });
  if (!process || process.archivedAt) { await close(req.id, "withdrawn", now, "process_archived", "The process was archived."); return; }
  if (process.currentVersion !== req.baseVersion) { await close(req.id, "superseded", now, "version_moved", `Version ${process.currentVersion} was saved first.`); return; }
  const definition = readDefinition(req.definition);
  const content = processChangeContent(process.slug, definition);
  const concerns = (Array.isArray(req.concerns) ? req.concerns : []) as Array<{ environmentSlug: string; concerns: string[] }>;
  const envs = await prisma.environment.findMany({ where: { organizationId: req.organizationId, id: { in: req.environmentIds } }, select: { id: true, slug: true, name: true } });
  const changeIds = [...req.changeIds];
  const approvalIds = [...req.approvalRequestIds];
  let allApplied = true;
  for (let i = 0; i < req.environmentIds.length; i++) {
    const env = envs.find((e) => e.id === req.environmentIds[i]);
    if (!env) { await close(req.id, "blocked", now, "environment_not_found", "A production environment this change needed was removed."); return; }
    if (!changeIds[i]) {
      const theirs = concerns.find((c) => c.environmentSlug === env.slug)?.concerns ?? [];
      const submitted = await submitChange({
        organizationId: req.organizationId, apiKeyId: PROCESS_SUBMITTER, actorUserId: req.requestedBy, environmentSlug: env.slug, kind: "deploy_process", target: `deploy-process:${process.slug}`,
        summary: `Deploy process ${process.name}: new version for ${env.name}${theirs.length ? `. ${theirs.join(". ")}.` : "."}${req.note ? ` Note: ${req.note}` : ""}`,
        contentHash: sha256(content), content, blastRadiusPercent: 100, destructive: false,
        rollbackPlan: `Version ${req.baseVersion} stays stored; saving it again is one governed change. Deploys already running keep the version they started with.`,
        ...(theirs.length ? { declaredRisk: "high" as const } : {}),
        executorIdentity: null, changeTicket: null, agentId: null, emergency: false, emergencyReason: null, now,
      });
      if (!submitted.ok) {
        if (submitted.status === 503) return;
        await close(req.id, "blocked", now, submitted.error, submitted.detail ?? submitted.error);
        return;
      }
      if (submitted.change.decision === "blocked") { await close(req.id, "blocked", now, submitted.change.reason ?? "blocked", submitted.change.detail ?? submitted.change.reason ?? "Refused at a gate."); return; }
      changeIds[i] = submitted.change.id;
      approvalIds[i] = submitted.change.approvalRequestId ?? "";
      await prisma.deployProcessChange.update({ where: { id: req.id }, data: { changeIds, approvalRequestIds: approvalIds } });
    }
  }
  for (let i = 0; i < changeIds.length; i++) {
    const applied = await recordOutcome({ organizationId: req.organizationId, changeId: changeIds[i]!, outcome: "applied", now });
    if (applied.ok) continue;
    allApplied = false;
    if (applied.status === 503) return;
    if (applied.error === "deploy_approval_required") {
      const reqId = (applied.extra?.approvalRequestId as string | null | undefined) ?? (approvalIds[i] || null);
      const approval = reqId ? await prisma.deployApprovalRequest.findFirst({ where: { id: reqId }, select: { status: true, expiresAt: true } }) : null;
      if (approval && (approval.status === "rejected" || approval.status === "expired" || approval.expiresAt <= now)) {
        await close(req.id, "blocked", now, approval.status === "rejected" ? "approval_rejected" : "approval_expired", approval.status === "rejected" ? "An approver rejected it." : "Nobody approved it in time.");
        return;
      }
      continue;
    }
    await prisma.deployProcessChange.update({ where: { id: req.id }, data: { blockedDetail: `Waiting: ${applied.error.replace(/_/g, " ")}` } });
  }
  if (!allApplied) return;
  const version = await writeVersion({ organizationId: req.organizationId, processId: process.id, baseVersion: req.baseVersion, definition, digest: req.digest, note: req.note, userId: req.requestedBy, changeRequestId: req.id, now });
  if (!version) { await close(req.id, "superseded", now, "version_moved", "Another version was saved first."); return; }
  await prisma.deployProcessChange.update({ where: { id: req.id }, data: { status: "applied", completedAt: now } });
  await audit(req.organizationId, "deploy_process.version_saved", process.slug, `Deploy process ${process.name} version ${version} saved after approval in ${envs.map((e) => e.name).join(", ")}`, req.requestedBy, { slug: process.slug, version, digest: req.digest, changeRequestId: req.id, changeIds });
}

async function close(id: string, status: "blocked" | "superseded" | "withdrawn", now: Date, reason: string, detail: string) {
  const row = await prisma.deployProcessChange.update({ where: { id }, data: { status, completedAt: now, blockedReason: reason, blockedDetail: detail } });
  await audit(row.organizationId, `deploy_process.change_${status}`, row.processId, `A deploy process change was ${status}: ${detail}`, row.requestedBy, { changeRequestId: id, reason }, "rejected");
}

export async function withdrawProcessChange(input: { organizationId: string; userId: string; isAdmin: boolean; changeRequestId: string; now?: Date }): Promise<{ ok: true } | { ok: false; status: 403 | 404 | 409; error: string }> {
  const row = await prisma.deployProcessChange.findFirst({ where: { id: input.changeRequestId, organizationId: input.organizationId } });
  if (!row) return { ok: false, status: 404, error: "change_not_found" };
  if (row.status !== "awaiting_approval") return { ok: false, status: 409, error: "change_not_waiting" };
  if (row.requestedBy !== input.userId && !input.isAdmin) return { ok: false, status: 403, error: "not_your_change" };
  await close(row.id, "withdrawn", input.now ?? new Date(), "withdrawn", "Withdrawn before a decision.");
  return { ok: true };
}

/** Restore an earlier version: saved as a new version through the same rules. */
export async function restoreVersion(input: { organizationId: string; userId: string; slug: string; expectedVersion: number; version: number }): Promise<SaveResult> {
  const process = await prisma.deployProcess.findFirst({ where: { organizationId: input.organizationId, slug: input.slug, archivedAt: null }, select: { id: true } });
  if (!process) return { ok: false, status: 404, error: "process_not_found" };
  const row = await prisma.deployProcessVersion.findFirst({ where: { processId: process.id, version: input.version } });
  if (!row) return { ok: false, status: 404, error: "version_not_found" };
  return saveProcessVersion({ organizationId: input.organizationId, userId: input.userId, slug: input.slug, expectedVersion: input.expectedVersion, definition: readDefinition(row.definition), note: `Restore version ${input.version}` });
}

export async function saveWorkspaceTemplate(input: { organizationId: string; userId: string; template: StepTemplate }): Promise<{ ok: true; version: number } | { ok: false; status: 409 | 422; error: string; issues?: string[] }> {
  const t = input.template;
  if (!t.id.startsWith("ws/")) return { ok: false, status: 422, error: "template_id_invalid", issues: ["Workspace templates are named ws/<short-name>."] };
  const issues = validateTemplate({ ...t, builtIn: false });
  if (issues.length) return { ok: false, status: 422, error: "template_invalid", issues };
  const latest = await prisma.deployStepTemplate.findFirst({ where: { organizationId: input.organizationId, templateId: t.id }, orderBy: { version: "desc" }, select: { version: true } });
  const version = (latest?.version ?? 0) + 1;
  const { id: _id, version: _v, builtIn: _b, ...definition } = t;
  try {
    await prisma.deployStepTemplate.create({ data: { organizationId: input.organizationId, templateId: t.id, version, definition: definition as object, createdByUserId: input.userId } });
  } catch { return { ok: false, status: 409, error: "template_version_taken" }; }
  await audit(input.organizationId, "deploy_process.template_saved", t.id, `Step template ${t.name} version ${version} saved`, input.userId, { templateId: t.id, version });
  return { ok: true, version };
}

/** The 5-minute run: move every waiting change forward. */
export async function tickProcessChanges(now = new Date(), deadline?: AbortSignal): Promise<{ advanced: number; failed: number }> {
  const open = await prisma.deployProcessChange.findMany({ where: { status: "awaiting_approval" }, orderBy: { updatedAt: "asc" }, take: 200, select: { id: true } });
  let advanced = 0, failed = 0;
  for (const r of open) {
    if (deadline?.aborted) break;
    try { await advanceProcessChange(r.id, now); advanced++; } catch { failed++; }
  }
  return { advanced, failed };
}

export const newStepRandom = () => randomBytes(9).toString("base64url");
