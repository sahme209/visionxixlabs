import "server-only";
/**
 * IO boundary for Kubernetes live status (kernel: ./kubeLiveKernel.ts). Saves what the V19 Kubernetes agent
 * reports and reads it back with health, drift against the manifests V19 approved and, for Argo CD and Flux,
 * whether the revision they run is one a V19 Kubernetes gate let through.
 *
 * "What V19 approved" for a cluster: per repository, the newest commit a Kubernetes gate on that cluster let
 * through (round 2); when no gate has answered, the last successful V19 deploy to the environment the agent
 * names. Manifests at those commits are read from GitHub and kept in memory for 10 minutes.
 */
import { prisma } from "@/lib/db";
import { decryptScopedCredential } from "@/lib/security/credentialVault";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { readManifestsAt } from "@/lib/kubeReview/kubeReviewRead";
import { readRenders } from "@/lib/kubeReview/kubeRenderStore";
import { gateVaultContext } from "@/lib/externalGates/externalGateService";
import {
  KUBE_AGENT_INTERVAL_SECONDS, approvedShape, clusterSentence, freshness, matchApproved, missingObjects, objectDrift, objectHealth, objectKey, revisionState,
  type ApprovedObject, type ApprovedRead, type KubeAgentReport, type KubeDrift, type KubeHealth, type KubeLiveObject, type KubeWarning, type RevisionState,
} from "./kubeLiveKernel";
import { admissionSentence, buildAdmissionPolicy, type AdmissionPolicy } from "./admissionPolicy";

type Caller = { organizationId: string; apiKeyId: string };

async function audit(organizationId: string, kind: string, subjectId: string, summary: string) {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "kube_cluster", subjectId, summary, actorUserId: null }); } catch { /* best-effort */ }
}

/** Saves one report: the cluster's objects become exactly what the agent saw. */
export async function saveAgentReport(caller: Caller, report: KubeAgentReport, now = new Date()): Promise<{ clusterId: string; objects: number; intervalSeconds: number }> {
  const existing = await prisma.kubeCluster.findUnique({ where: { organizationId_name: { organizationId: caller.organizationId, name: report.cluster } }, select: { id: true } });
  const data = { environment: report.environment, apiKeyId: caller.apiKeyId, agentVersion: report.agentVersion, namespaces: report.namespaces, unreadable: report.unreadable, truncated: report.truncated, lastReportAt: now };
  const cluster = existing
    ? await prisma.kubeCluster.update({ where: { id: existing.id }, data, select: { id: true } })
    : await prisma.kubeCluster.create({ data: { organizationId: caller.organizationId, name: report.cluster, ...data }, select: { id: true } });
  const before = await prisma.kubeLiveObject.findMany({ where: { clusterId: cluster.id }, select: { kind: true, namespace: true, name: true, firstSeenAt: true } });
  const firstSeen = new Map(before.map((b) => [`${b.kind}/${b.namespace}/${b.name}`, b.firstSeenAt]));
  const rows = report.objects.map((o) => {
    const h = objectHealth(o);
    return {
      organizationId: caller.organizationId, clusterId: cluster.id, apiVersion: o.apiVersion, kind: o.kind, namespace: o.namespace ?? "", name: o.name,
      generation: o.generation, labels: o.labels, spec: o.spec ?? undefined, status: o.status as object, revision: o.revision, warnings: o.warnings as unknown as object,
      health: h.health, healthReason: h.reason.slice(0, 500), firstSeenAt: firstSeen.get(objectKey(o)) ?? now, observedAt: now,
    };
  });
  await prisma.$transaction([
    prisma.kubeLiveObject.deleteMany({ where: { clusterId: cluster.id } }),
    // JSON columns: labels, spec, status and warnings are plain JSON the kernel already bounded.
    prisma.kubeLiveObject.createMany({ data: rows as never }),
  ]);
  for (const r of report.admissions) await audit(caller.organizationId, `kubernetes_admission.${r.decision}`, cluster.id, admissionSentence(report.cluster, r));
  if (!existing) await audit(caller.organizationId, "kubernetes_agent.connected", cluster.id, `The V19 Kubernetes agent in ${report.cluster} reported for the first time (${rows.length} objects, version ${report.agentVersion}).`);
  return { clusterId: cluster.id, objects: rows.length, intervalSeconds: KUBE_AGENT_INTERVAL_SECONDS };
}

/* ---------- What V19 approved for a cluster ---------- */

interface Source { repository: string; commit: string; how: "gate" | "deploy" }

/** Approved revisions per workload (cluster/namespace/name), newest first, and the approved commits per repository. */
async function gateApprovals(organizationId: string, cluster: string): Promise<{ revisions: Map<string, string[]>; sources: Source[] }> {
  const revisions = new Map<string, string[]>(); const sources = new Map<string, Source>();
  const rows = await prisma.externalDeployGate.findMany({
    where: { organizationId, provider: "kubernetes", state: "reported", result: "succeeded", externalKey: { startsWith: `${cluster}/` } },
    orderBy: { reportedAt: "desc" }, take: 300, select: { externalKey: true, callbackEncrypted: true },
  });
  for (const r of rows) {
    const m = /^([^@]+)@(.+)#(rollout|promotion)$/.exec(r.externalKey);
    if (!m) continue;
    const list = revisions.get(m[1]) ?? [];
    if (!list.includes(m[2])) list.push(m[2]);
    revisions.set(m[1], list);
    try {
      const asked = JSON.parse(decryptScopedCredential(r.callbackEncrypted, gateVaultContext(organizationId, r.externalKey, "kubernetes"))) as { repository?: unknown; commit?: unknown };
      if (typeof asked.repository === "string" && typeof asked.commit === "string" && asked.commit && !sources.has(asked.repository)) sources.set(asked.repository, { repository: asked.repository, commit: asked.commit, how: "gate" });
    } catch { /* that gate's question can't be read; others may */ }
  }
  return { revisions, sources: [...sources.values()] };
}

async function deploySources(organizationId: string, environment: string | null): Promise<Source[]> {
  if (!environment) return [];
  const env = await prisma.environment.findFirst({ where: { organizationId, OR: [{ name: environment }, { slug: environment }] }, select: { id: true } });
  if (!env) return [];
  const rows = await prisma.deploymentExecution.findMany({
    where: { organizationId, environmentId: env.id, status: "completed", conclusion: "success", sourceCommitSha: { not: null } },
    orderBy: { createdAt: "desc" }, take: 30, select: { repositoryFullName: true, sourceCommitSha: true },
  });
  const out = new Map<string, Source>();
  for (const r of rows) {
    const repo = (r.repositoryFullName ?? "").replace(/^github:/, "");
    if (!repo || out.has(repo) || !r.sourceCommitSha) continue;
    out.set(repo, { repository: repo, commit: r.sourceCommitSha.toLowerCase(), how: "deploy" });
    if (out.size >= 3) break;
  }
  return [...out.values()];
}

const manifestCache = new Map<string, { at: number; value: { objects: ApprovedObject[]; complete: boolean } | null }>();
const CACHE_MS = 10 * 60_000;
/** A failed read is retried sooner, so one GitHub hiccup doesn't hide drift for ten minutes. */
const FAILED_CACHE_MS = 60_000;

async function manifestsAt(organizationId: string, s: Source, nowMs: number): Promise<{ objects: ApprovedObject[]; complete: boolean } | null> {
  const key = `${organizationId}:${s.repository}@${s.commit}`;
  const hit = manifestCache.get(key);
  if (hit && nowMs - hit.at < (hit.value ? CACHE_MS : FAILED_CACHE_MS)) return hit.value;
  let value: { objects: ApprovedObject[]; complete: boolean } | null = null;
  try {
    const ref = parseRepositoryFullName(s.repository);
    const token = ref ? await resolveTenantScopedToken(organizationId, ref).catch(() => ({ ok: false as const })) : { ok: false as const };
    if (ref && token.ok) {
      const read = await readManifestsAt({ token: token.token, owner: ref.owner, repo: ref.repo, commit: s.commit, renders: await readRenders(organizationId, s.repository, s.commit) });
      if ("objects" in read) value = { complete: read.complete, objects: read.objects.map((o) => ({ kind: o.kind, namespace: o.namespace, name: o.name, ...approvedShape(o.kind, o.body), repository: s.repository, commit: s.commit, file: o.file })) };
    }
  } catch { value = null; }
  manifestCache.set(key, { at: nowMs, value });
  if (manifestCache.size > 200) manifestCache.delete(manifestCache.keys().next().value as string);
  return value;
}

/* ---------- Read for the cockpit ---------- */

export interface LiveObjectView {
  kind: string; namespace: string | null; name: string;
  health: KubeHealth; healthReason: string; warnings: KubeWarning[];
  drift: KubeDrift; driftPaths: string[]; driftSentence: string; approvedCommit: string | null; repository: string | null;
  revision: { state: RevisionState; sentence: string } | null;
  firstSeenAt: string;
}

export interface ClusterView {
  id: string; name: string; environment: string | null; agentVersion: string; namespaces: string[]; unreadable: string[]; truncated: boolean;
  lastReportAt: string; live: boolean; freshness: string; sentence: string;
  approved: { read: ApprovedRead; sources: Array<{ repository: string; commit: string; how: "gate" | "deploy" }> };
  objects: LiveObjectView[];
  missing: Array<{ kind: string; namespace: string | null; name: string; file: string; commit: string }>;
}

const HEALTH_ORDER: KubeHealth[] = ["degraded", "progressing", "unknown", "healthy"];
const DRIFT_ORDER: KubeDrift[] = ["drifted", "missing", "not_approved", "not_checked", "in_sync"];

export async function readKubernetesLive(organizationId: string, now = new Date()): Promise<{ clusters: ClusterView[] }> {
  const clusters = await prisma.kubeCluster.findMany({ where: { organizationId }, orderBy: { name: "asc" }, take: 20 });
  const views: ClusterView[] = [];
  for (const c of clusters) {
    const rows = await prisma.kubeLiveObject.findMany({ where: { organizationId, clusterId: c.id }, take: 2000 });
    const objects: KubeLiveObject[] = rows.map((r) => ({
      apiVersion: r.apiVersion, kind: r.kind as KubeLiveObject["kind"], namespace: r.namespace || null, name: r.name, generation: r.generation,
      labels: (r.labels ?? {}) as Record<string, string>, spec: (r.spec ?? null) as Record<string, unknown> | null, status: (r.status ?? {}) as Record<string, unknown>,
      revision: r.revision, warnings: (Array.isArray(r.warnings) ? r.warnings : []) as unknown as KubeWarning[],
    }));
    const gates = await gateApprovals(organizationId, c.name).catch(() => null);
    const sources = gates?.sources.length ? gates.sources : await deploySources(organizationId, c.environment).catch(() => []);
    const reads = await Promise.all(sources.map((s) => manifestsAt(organizationId, s, now.getTime())));
    const approvedObjects = reads.flatMap((r) => r?.objects ?? []);
    const read: ApprovedRead = gates === null ? "unreadable" : !sources.length ? "none" : reads.every((r) => r === null) ? "unreadable" : reads.every((r) => r?.complete) ? "complete" : "partial";
    const views0: LiveObjectView[] = objects.map((o, i) => {
      const d = objectDrift(o, matchApproved(o, approvedObjects), read);
      const gitops = o.kind === "Application" || o.kind === "Kustomization" || o.kind === "HelmRelease";
      return {
        kind: o.kind, namespace: o.namespace, name: o.name, health: rows[i].health as KubeHealth, healthReason: rows[i].healthReason, warnings: o.warnings,
        drift: d.drift, driftPaths: d.paths, driftSentence: d.sentence, approvedCommit: d.approvedCommit, repository: d.repository,
        revision: gitops ? revisionState(o.revision, gates?.revisions.get(`${c.name}/${o.namespace ?? ""}/${o.name}`) ?? []) : null,
        firstSeenAt: rows[i].firstSeenAt.toISOString(),
      };
    });
    const missing = read === "complete" ? missingObjects(approvedObjects, objects, c.namespaces.length ? c.namespaces : "all", null).slice(0, 50).map((m) => ({ kind: m.kind, namespace: m.namespace, name: m.name, file: m.file, commit: m.commit })) : [];
    views0.sort((a, b) => DRIFT_ORDER.indexOf(a.drift) - DRIFT_ORDER.indexOf(b.drift) || HEALTH_ORDER.indexOf(a.health) - HEALTH_ORDER.indexOf(b.health) || `${a.namespace}/${a.kind}/${a.name}`.localeCompare(`${b.namespace}/${b.kind}/${b.name}`));
    const fresh = freshness(c.lastReportAt, now);
    const counts = {
      objects: views0.length, degraded: views0.filter((v) => v.health === "degraded").length, progressing: views0.filter((v) => v.health === "progressing").length,
      drifted: views0.filter((v) => v.drift === "drifted").length, notApproved: views0.filter((v) => v.drift === "not_approved").length, missing: missing.length,
      otherRevision: views0.filter((v) => v.revision?.state === "other_revision").length,
    };
    views.push({
      id: c.id, name: c.name, environment: c.environment, agentVersion: c.agentVersion, namespaces: c.namespaces, unreadable: c.unreadable, truncated: c.truncated,
      lastReportAt: c.lastReportAt.toISOString(), live: fresh.live, freshness: fresh.sentence, sentence: clusterSentence(counts, fresh.live),
      approved: { read, sources: sources.map((s) => ({ repository: s.repository, commit: s.commit, how: s.how })) },
      objects: views0, missing,
    });
  }
  return { clusters: views };
}

/** Removes a cluster and what it last reported. An agent still running there adds it back on its next report. */
export async function forgetCluster(organizationId: string, clusterId: string, userId: string): Promise<boolean> {
  const c = await prisma.kubeCluster.findFirst({ where: { id: clusterId, organizationId }, select: { id: true, name: true } });
  if (!c) return false;
  await prisma.$transaction([prisma.kubeLiveObject.deleteMany({ where: { clusterId: c.id } }), prisma.kubeCluster.delete({ where: { id: c.id } })]);
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "kubernetes_agent.cluster_forgotten", subjectKind: "kube_cluster", subjectId: c.id, summary: `Removed cluster ${c.name} from Kubernetes live status.`, actorUserId: userId }); } catch { /* best-effort */ }
  return true;
}

/* ---------- Admission guard policy (gap 2) ---------- */

/**
 * What the cluster's admission guard may let in: images in manifests V19 approved for the cluster (same sources as
 * live status) plus what already runs. Anything V19 could not read fully makes the policy "not known".
 */
export async function admissionPolicyFor(organizationId: string, report: Pick<KubeAgentReport, "cluster" | "environment" | "objects">, now = new Date()): Promise<AdmissionPolicy> {
  const gates = await gateApprovals(organizationId, report.cluster).catch(() => null);
  const sources = gates?.sources.length ? gates.sources : await deploySources(organizationId, report.environment).catch(() => []);
  const reads = await Promise.all(sources.map((s) => manifestsAt(organizationId, s, now.getTime())));
  const read: ApprovedRead = gates === null ? "unreadable" : !sources.length ? "none" : reads.every((r) => r === null) ? "unreadable" : reads.every((r) => r?.complete) ? "complete" : "partial";
  return buildAdmissionPolicy(reads.flatMap((r) => r?.objects ?? []), report.objects, read, now);
}
