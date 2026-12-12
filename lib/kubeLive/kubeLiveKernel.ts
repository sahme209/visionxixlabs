/**
 * Kubernetes live status: the V19 Kubernetes agent runs inside the cluster with read-only permissions and
 * sends V19 what is running, every 30 seconds, over an outbound HTTPS call. V19 never holds a kubeconfig and
 * the cluster needs no inbound firewall rule.
 *
 * This kernel (pure: no I/O, no clock, no database) decides three things per object:
 * - health, in plain words (Healthy, Progressing, Degraded, Unknown), from the object's own status and the
 *   recent warning events the agent saw for it;
 * - drift against what V19 approved: the manifest at the commit V19 last let through, compared field by field
 *   for the fields that manifest sets (values the cluster fills in itself, like defaults, are ignored);
 * - for Argo CD Applications and Flux Kustomizations/HelmReleases: whether the revision they run is one V19
 *   approved through a Kubernetes gate.
 *
 * Honesty rules: Secrets are never read (the agent has no permission and the kernel refuses the kind). Plain
 * env values and ConfigMap values are sealed to a SHA-256 before they are stored, so V19 compares them without
 * keeping them. Anything V19 could not compare is "not checked", never "in sync". A quiet agent makes the
 * status "as of" its last report, never current.
 */
import { createHash } from "node:crypto";

export const KUBE_AGENT_INTERVAL_SECONDS = 30;
/** After this long without a report the cluster's status is shown as of the last report. */
export const KUBE_AGENT_QUIET_MS = 3 * 60_000;
export const KUBE_MAX_OBJECTS = 1500;
export const KUBE_MAX_OBJECT_BYTES = 64_000;
export const KUBE_MAX_WARNINGS = 5;
export const KUBE_MAX_DRIFT_PATHS = 20;

/** The kinds the agent reads. Secrets are deliberately absent. */
export const KUBE_LIVE_KINDS = [
  "Deployment", "StatefulSet", "DaemonSet", "Job", "CronJob", "Service", "Ingress", "ConfigMap",
  "PersistentVolumeClaim", "HorizontalPodAutoscaler", "PodDisruptionBudget",
  "Rollout", "Application", "Kustomization", "HelmRelease",
] as const;
export type KubeLiveKind = (typeof KUBE_LIVE_KINDS)[number];
const GITOPS_KINDS = new Set<string>(["Application", "Kustomization", "HelmRelease"]);
const SYSTEM_NAMESPACES = new Set(["kube-system", "kube-public", "kube-node-lease"]);

import { KUBE_DRIFT_LABEL, KUBE_HEALTH_LABEL, REVISION_LABEL, type KubeDrift, type KubeHealth, type RevisionState } from "./kubeLiveLabels";
export { KUBE_DRIFT_LABEL, KUBE_HEALTH_LABEL, REVISION_LABEL };
export type { KubeDrift, KubeHealth, RevisionState };

import { parseAdmissionRecords, type AdmissionRecord } from "./admissionPolicy";
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const at = (o: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((cur, k) => (isObj(cur) ? cur[k] : undefined), o);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);

export interface KubeWarning { reason: string; message: string; count: number; lastSeen: string | null }

export interface KubeLiveObject {
  apiVersion: string;
  kind: KubeLiveKind;
  namespace: string | null;
  name: string;
  generation: number | null;
  labels: Record<string, string>;
  /** spec (or data for ConfigMaps), sealed; null when too large to keep. */
  spec: Obj | null;
  status: Obj;
  /** Argo CD / Flux: the revision they run. */
  revision: string | null;
  warnings: KubeWarning[];
}

export interface KubeAgentReport {
  cluster: string;
  environment: string | null;
  agentVersion: string;
  namespaces: string[];
  objects: KubeLiveObject[];
  /** The agent left objects out (more than it may send). */
  truncated: boolean;
  /** Objects the agent could not read (permissions), by kind. */
  unreadable: string[];
  /** The agent runs the admission guard and asks for its policy (gap 2). */
  wantsAdmission: boolean;
  /** What the admission guard decided since the last report. */
  admissions: AdmissionRecord[];
}

const CLUSTER = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,62})$/;
const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const DNS_SUBDOMAIN = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;

/** Values V19 keeps only as a fingerprint: plain env values and ConfigMap data. */
export function sealValue(value: string): string {
  return value.startsWith("sha256:") && /^sha256:[0-9a-f]{64}$/.test(value) ? value : `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

/** Seals plain env values in every container and every ConfigMap value. Pure and idempotent. */
export function sealObject(kind: string, body: Obj): Obj {
  const copy = JSON.parse(JSON.stringify(body)) as Obj;
  if (kind === "ConfigMap") {
    for (const field of ["data", "binaryData"]) {
      const d = copy[field];
      if (isObj(d)) for (const k of Object.keys(d)) d[k] = typeof d[k] === "string" ? sealValue(d[k] as string) : d[k];
    }
    return copy;
  }
  const visit = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!isObj(node)) return;
    for (const [k, v] of Object.entries(node)) {
      if ((k === "containers" || k === "initContainers" || k === "ephemeralContainers") && Array.isArray(v)) {
        for (const c of v) for (const e of arr(at(c, "env"))) if (isObj(e) && typeof e.value === "string") e.value = sealValue(e.value);
      }
      visit(v);
    }
  };
  visit(copy);
  return copy;
}

type Parsed = { ok: true; value: KubeAgentReport } | { ok: false; error: string };

function parseWarning(raw: unknown): KubeWarning | null {
  if (!isObj(raw)) return null;
  const reason = text(raw.reason, 120); const message = text(raw.message, 600);
  if (!reason || !message) return null;
  return { reason, message, count: Math.max(1, Math.min(1_000_000, Math.floor(num(raw.count) ?? 1))), lastSeen: text(raw.lastSeen, 40) };
}

function parseObject(raw: unknown): KubeLiveObject | null {
  if (!isObj(raw)) return null;
  const kind = raw.kind;
  if (typeof kind !== "string" || !(KUBE_LIVE_KINDS as readonly string[]).includes(kind)) return null;
  const apiVersion = text(raw.apiVersion, 120); const name = text(raw.name, 253);
  if (!apiVersion || !name || !DNS_SUBDOMAIN.test(name)) return null;
  const nsRaw = raw.namespace;
  const namespace = typeof nsRaw === "string" && nsRaw ? nsRaw : null;
  if (namespace !== null && !DNS_LABEL.test(namespace)) return null;
  const labels: Record<string, string> = {};
  if (isObj(raw.labels)) for (const [k, v] of Object.entries(raw.labels).slice(0, 50)) if (typeof v === "string" && k.length <= 317 && v.length <= 63) labels[k] = v;
  let spec: Obj | null = isObj(raw.spec) ? sealObject(kind, raw.spec) : null;
  if (spec && JSON.stringify(spec).length > KUBE_MAX_OBJECT_BYTES) spec = null;
  let status: Obj = isObj(raw.status) ? raw.status : {};
  if (JSON.stringify(status).length > KUBE_MAX_OBJECT_BYTES) status = {};
  return {
    apiVersion, kind: kind as KubeLiveKind, namespace, name,
    generation: num(raw.generation), labels, spec, status,
    revision: text(raw.revision, 128),
    warnings: arr(raw.warnings).map(parseWarning).filter((w): w is KubeWarning => w !== null).slice(0, KUBE_MAX_WARNINGS),
  };
}

/** Reads one agent report. Refuses a Secret outright: the agent never has permission to read them. */
export function parseAgentReport(raw: unknown): Parsed {
  if (!isObj(raw)) return { ok: false, error: "invalid_report" };
  const cluster = typeof raw.cluster === "string" ? raw.cluster.trim() : "";
  if (!CLUSTER.test(cluster)) return { ok: false, error: "invalid_cluster" };
  const agentVersion = typeof raw.agentVersion === "string" && VERSION.test(raw.agentVersion) ? raw.agentVersion : null;
  if (!agentVersion) return { ok: false, error: "invalid_agent_version" };
  const objectsRaw = arr(raw.objects);
  if (objectsRaw.some((o) => isObj(o) && o.kind === "Secret")) return { ok: false, error: "secrets_not_accepted" };
  if (objectsRaw.length > KUBE_MAX_OBJECTS) return { ok: false, error: "too_many_objects" };
  const namespaces = [...new Set(arr(raw.namespaces).filter((n): n is string => typeof n === "string" && DNS_LABEL.test(n)))].slice(0, 100).sort();
  const seen = new Set<string>(); const objects: KubeLiveObject[] = [];
  for (const o of objectsRaw.map(parseObject)) {
    if (!o) continue;
    const key = objectKey(o);
    if (seen.has(key)) continue;
    seen.add(key); objects.push(o);
  }
  return { ok: true, value: {
    cluster, agentVersion, namespaces, objects,
    environment: text(raw.environment, 80),
    truncated: raw.truncated === true,
    unreadable: arr(raw.unreadable).filter((k): k is string => typeof k === "string" && k.length <= 60).slice(0, 30),
    wantsAdmission: raw.admission === true,
    admissions: parseAdmissionRecords(raw.admissions),
  } };
}

export const objectKey = (o: { kind: string; namespace: string | null; name: string }) => `${o.kind}/${o.namespace ?? ""}/${o.name}`;
export const objectLabel = (o: { kind: string; namespace: string | null; name: string }) => `${o.kind} ${o.namespace ? `${o.namespace}/` : ""}${o.name}`;

const BAD_REASONS = new Set(["BackOff", "CrashLoopBackOff", "ImagePullBackOff", "ErrImagePull", "OOMKilling", "OOMKilled", "FailedCreate", "FailedMount", "FailedAttachVolume"]);

function condition(status: Obj, type: string): Obj | null {
  const c = arr(status.conditions).find((x) => isObj(x) && x.type === type);
  return isObj(c) ? c : null;
}

/** Health of one object in plain words, with the reason a person needs. */
export function objectHealth(o: Pick<KubeLiveObject, "kind" | "generation" | "status" | "spec" | "warnings">): { health: KubeHealth; reason: string } {
  const s = o.status; const spec = o.spec ?? {};
  const bad = o.warnings.find((w) => BAD_REASONS.has(w.reason));
  const progressing = (reason: string) => (bad ? { health: "degraded" as const, reason: `${reason} ${bad.reason}: ${bad.message}`.slice(0, 300) } : { health: "progressing" as const, reason });
  const observed = num(s.observedGeneration);
  const behind = o.generation !== null && observed !== null && observed < o.generation;
  switch (o.kind) {
    case "Deployment": {
      const want = num(spec.replicas) ?? 1;
      const deadline = condition(s, "Progressing");
      if (deadline?.reason === "ProgressDeadlineExceeded") return { health: "degraded", reason: `The rollout stopped making progress${bad ? ` (${bad.reason})` : ""}.` };
      if (behind) return progressing("Kubernetes has not picked up the latest change yet.");
      if (want === 0) return { health: "healthy", reason: "Scaled to zero." };
      const updated = num(s.updatedReplicas) ?? 0; const available = num(s.availableReplicas) ?? 0;
      if (updated < want) return progressing(`${updated} of ${want} replicas run the latest version.`);
      if (available < want) return progressing(`${available} of ${want} replicas are available.`);
      return { health: "healthy", reason: `${available} of ${want} replicas available.` };
    }
    case "StatefulSet": {
      const want = num(spec.replicas) ?? 1;
      if (behind) return progressing("Kubernetes has not picked up the latest change yet.");
      if (want === 0) return { health: "healthy", reason: "Scaled to zero." };
      const ready = num(s.readyReplicas) ?? 0; const updated = num(s.updatedReplicas) ?? 0;
      if (typeof s.updateRevision === "string" && s.currentRevision !== s.updateRevision && updated < want) return progressing(`${updated} of ${want} replicas run the latest version.`);
      if (ready < want) return progressing(`${ready} of ${want} replicas are ready.`);
      return { health: "healthy", reason: `${ready} of ${want} replicas ready.` };
    }
    case "DaemonSet": {
      const want = num(s.desiredNumberScheduled) ?? 0; const ready = num(s.numberReady) ?? 0; const updated = num(s.updatedNumberScheduled) ?? 0;
      if (behind) return progressing("Kubernetes has not picked up the latest change yet.");
      if (updated < want) return progressing(`${updated} of ${want} nodes run the latest version.`);
      if (ready < want) return progressing(`${ready} of ${want} nodes are ready.`);
      return { health: "healthy", reason: `Ready on ${ready} of ${want} nodes.` };
    }
    case "Job": {
      if (condition(s, "Failed")?.status === "True") return { health: "degraded", reason: `The job failed${typeof condition(s, "Failed")?.reason === "string" ? ` (${condition(s, "Failed")!.reason})` : ""}.` };
      if (condition(s, "Complete")?.status === "True") return { health: "healthy", reason: "The job finished." };
      return progressing(`${num(s.active) ?? 0} pods running.`);
    }
    case "CronJob":
      return { health: "healthy", reason: spec.suspend === true ? "Suspended." : typeof s.lastScheduleTime === "string" ? `Last started ${s.lastScheduleTime}.` : "Has not started yet." };
    case "PersistentVolumeClaim":
      return s.phase === "Bound" ? { health: "healthy", reason: "Bound to a volume." } : s.phase === "Lost" ? { health: "degraded", reason: "Its volume is lost." } : progressing("Waiting for a volume.");
    case "Service": {
      if (spec.type !== "LoadBalancer") return { health: "healthy", reason: "Exists." };
      return arr(at(s, "loadBalancer", "ingress")).length ? { health: "healthy", reason: "Has an address." } : progressing("Waiting for a load balancer address.");
    }
    case "Rollout": {
      const phase = typeof s.phase === "string" ? s.phase : null;
      if (phase === "Degraded") return { health: "degraded", reason: typeof s.message === "string" && s.message ? s.message.slice(0, 300) : "Argo Rollouts reports it degraded." };
      if (phase === "Healthy") return { health: "healthy", reason: "Argo Rollouts reports it healthy." };
      if (phase === "Paused") return { health: "progressing", reason: "Paused (waiting for a step or an analysis)." };
      if (phase === "Progressing") return progressing("Rolling out.");
      return { health: "unknown", reason: "Argo Rollouts has not reported a phase." };
    }
    case "Application": {
      const h = at(s, "health", "status");
      if (h === "Healthy") return { health: "healthy", reason: "Argo CD reports it healthy." };
      if (h === "Degraded" || h === "Missing") return { health: "degraded", reason: `Argo CD reports it ${String(h).toLowerCase()}.` };
      if (h === "Progressing" || h === "Suspended") return { health: "progressing", reason: `Argo CD reports it ${String(h).toLowerCase()}.` };
      return { health: "unknown", reason: "Argo CD has not reported its health." };
    }
    case "Kustomization":
    case "HelmRelease": {
      const ready = condition(s, "Ready");
      const why = typeof ready?.message === "string" && ready.message ? ` ${ready.message.slice(0, 240)}` : "";
      if (ready?.status === "True") return { health: "healthy", reason: "Flux reports it ready." };
      if (ready?.status === "False") return { health: "degraded", reason: `Flux reports it not ready.${why}` };
      return { health: "progressing", reason: `Flux is still reconciling it.${why}` };
    }
    case "HorizontalPodAutoscaler":
      return condition(s, "AbleToScale")?.status === "False" ? { health: "degraded", reason: "It cannot scale." } : { health: "healthy", reason: `${num(s.currentReplicas) ?? 0} replicas now.` };
    default:
      return { health: "healthy", reason: "Exists." };
  }
}

/* ---------- Drift: compare the fields the approved manifest sets ---------- */

/** "500m" and "0.5" are the same CPU; "1Gi" and "1024Mi" the same memory. Null when not a quantity. */
export function quantity(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (typeof v !== "string") return null;
  const m = /^([0-9]+(?:\.[0-9]+)?)(m|k|M|G|T|P|E|Ki|Mi|Gi|Ti|Pi|Ei)?$/.exec(v.trim());
  if (!m) return null;
  const factor: Record<string, number> = { m: 1e-3, k: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18, Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40, Pi: 2 ** 50, Ei: 2 ** 60 };
  return Number(m[1]) * (m[2] ? factor[m[2]] : 1);
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if ((typeof a === "number" || typeof a === "string") && (typeof b === "number" || typeof b === "string")) {
    if (String(a) === String(b)) return true;
    const qa = quantity(a); const qb = quantity(b);
    return qa !== null && qb !== null && Math.abs(qa - qb) <= Math.max(Math.abs(qa), Math.abs(qb)) * 1e-9;
  }
  return false;
}

/** Paths where the live object differs from a field the approved manifest sets. */
export function declaredDifferences(approved: unknown, live: unknown, path = "", out: string[] = []): string[] {
  if (out.length >= KUBE_MAX_DRIFT_PATHS) return out;
  if (approved === null || approved === undefined) return out;
  if (isObj(approved)) {
    if (!isObj(live)) { out.push(path || "."); return out; }
    for (const [k, v] of Object.entries(approved)) declaredDifferences(v, live[k], path ? `${path}.${k}` : k, out);
    return out;
  }
  if (Array.isArray(approved)) {
    if (!Array.isArray(live)) { out.push(path); return out; }
    const named = approved.every((x) => isObj(x) && typeof x.name === "string");
    if (named) {
      for (const a of approved as Obj[]) {
        const l = live.find((x) => isObj(x) && x.name === a.name);
        if (l === undefined) { out.push(`${path}[${String(a.name)}]`); continue; }
        declaredDifferences(a, l, `${path}[${String(a.name)}]`, out);
      }
      // Extra live entries (a sidecar a mutating webhook injected) are the cluster's own additions, not drift.
      return out;
    }
    if (approved.length !== live.length) { out.push(path); return out; }
    approved.forEach((a, i) => declaredDifferences(a, live[i], `${path}[${i}]`, out));
    return out;
  }
  if (!same(approved, live)) out.push(path);
  return out.slice(0, KUBE_MAX_DRIFT_PATHS);
}

/** What a manifest declares for drift: the spec (data for ConfigMaps) and its labels. */
export function approvedShape(kind: string, manifest: Obj): { spec: Obj | null; labels: Record<string, string> } {
  const labels: Record<string, string> = {};
  const l = at(manifest, "metadata", "labels");
  if (isObj(l)) for (const [k, v] of Object.entries(l)) if (typeof v === "string") labels[k] = v;
  if (kind === "ConfigMap") {
    const data: Obj = {};
    if (isObj(manifest.data)) data.data = manifest.data;
    if (isObj(manifest.binaryData)) data.binaryData = manifest.binaryData;
    return { spec: sealObject(kind, data), labels };
  }
  return { spec: isObj(manifest.spec) ? sealObject(kind, manifest.spec) : null, labels };
}

export interface ApprovedObject { kind: string; namespace: string | null; name: string; spec: Obj | null; labels: Record<string, string>; repository: string; commit: string; file: string }

export interface DriftResult { drift: KubeDrift; paths: string[]; sentence: string; approvedCommit: string | null; repository: string | null }

/** What V19 could read of what it approved for a cluster. */
export type ApprovedRead = "complete" | "partial" | "unreadable" | "none";

/**
 * Drift of one live object. `approved` is the manifest for it at the commit V19 approved (null: none found).
 * Only a complete read of what V19 approved lets "no manifest" mean "not approved"; anything less is "not checked".
 */
export function objectDrift(live: Pick<KubeLiveObject, "kind" | "namespace" | "name" | "spec" | "labels">, approved: ApprovedObject | null, read: ApprovedRead): DriftResult {
  const none = { approvedCommit: null, repository: null };
  if (GITOPS_KINDS.has(live.kind)) return { drift: "not_checked", paths: [], sentence: "Compared by the revision it runs.", ...none };
  if (!approved) {
    if (read === "complete") return { drift: "not_approved", paths: [], sentence: "V19 has no approved manifest for this object: it was made by hand, by another tool, or from a repository V19 has not approved.", ...none };
    if (read === "partial") return { drift: "not_checked", paths: [], sentence: "V19 could not read every manifest it approved (Helm templates or files it could not fetch), so it did not compare this one.", ...none };
    if (read === "unreadable") return { drift: "not_checked", paths: [], sentence: "V19 could not read what it approved for this cluster, so it did not compare.", ...none };
    return { drift: "not_checked", paths: [], sentence: "V19 has approved nothing for this cluster yet, so there is nothing to compare with.", ...none };
  }
  const base = { approvedCommit: approved.commit, repository: approved.repository };
  if (!live.spec) return { drift: "not_checked", paths: [], sentence: "The object is too large for V19 to compare.", ...base };
  if (!approved.spec) return { drift: "not_checked", paths: [], sentence: "The approved manifest sets nothing V19 compares.", ...base };
  const paths = [...declaredDifferences(approved.spec, live.spec, "spec"), ...declaredDifferences(approved.labels, live.labels, "metadata.labels")].slice(0, KUBE_MAX_DRIFT_PATHS);
  if (live.kind === "ConfigMap") for (let i = 0; i < paths.length; i++) paths[i] = paths[i].replace(/^spec\./, "");
  if (!paths.length) return { drift: "in_sync", paths, sentence: `Matches ${approved.file} at ${approved.commit.slice(0, 7)} for every field that manifest sets.`, ...base };
  return { drift: "drifted", paths, sentence: `Differs from ${approved.file} at ${approved.commit.slice(0, 7)}: ${paths.slice(0, 3).join(", ")}${paths.length > 3 ? ` and ${paths.length - 3} more` : ""}. It was changed in the cluster, or something other than that approved version was applied.`, ...base };
}


/** Argo CD / Flux: is the revision they run one a V19 gate let through? `approvedRevisions` newest first. */
export function revisionState(revision: string | null, approvedRevisions: readonly string[]): { state: RevisionState; sentence: string } {
  if (!revision) return { state: "not_known", sentence: "The tool has not reported which revision it runs." };
  if (!approvedRevisions.length) return { state: "no_gate", sentence: `Runs ${revision.slice(0, 12)}. No V19 gate has answered for it, so V19 cannot say it approved this.` };
  const match = (a: string) => a === revision || (a.length >= 7 && revision.startsWith(a)) || (revision.length >= 7 && a.startsWith(revision));
  if (approvedRevisions.some(match)) return { state: "approved", sentence: `Runs ${revision.slice(0, 12)}, which V19 approved.` };
  return { state: "other_revision", sentence: `Runs ${revision.slice(0, 12)}, but V19 last approved ${approvedRevisions[0].slice(0, 12)}. It went out without V19.` };
}

/** Approved objects that should be in a watched namespace but are not. */
/** `watched` "all": the agent watches every namespace except the system ones. */
export function missingObjects(approved: readonly ApprovedObject[], live: readonly Pick<KubeLiveObject, "kind" | "namespace" | "name">[], watched: readonly string[] | "all", defaultNamespace: string | null): ApprovedObject[] {
  const liveKeys = new Set(live.map(objectKey));
  return approved.filter((a) => {
    if (!(KUBE_LIVE_KINDS as readonly string[]).includes(a.kind)) return false;
    const ns = a.namespace ?? defaultNamespace;
    if (!ns || (watched === "all" ? SYSTEM_NAMESPACES.has(ns) : !watched.includes(ns))) return false;
    return !liveKeys.has(objectKey({ kind: a.kind, namespace: ns, name: a.name }));
  });
}

/** Finds the approved manifest for a live object; a manifest without a namespace matches by kind and name. */
export function matchApproved(live: Pick<KubeLiveObject, "kind" | "namespace" | "name">, approved: readonly ApprovedObject[]): ApprovedObject | null {
  return approved.find((a) => a.kind === live.kind && a.name === live.name && a.namespace === live.namespace)
    ?? approved.find((a) => a.kind === live.kind && a.name === live.name && a.namespace === null)
    ?? null;
}

export function freshness(lastReportAt: Date | null, now: Date): { live: boolean; sentence: string } {
  if (!lastReportAt) return { live: false, sentence: "The agent has not reported yet." };
  const ago = now.getTime() - lastReportAt.getTime();
  if (ago <= KUBE_AGENT_QUIET_MS) return { live: true, sentence: "Live: the agent reported in the last few minutes." };
  const minutes = Math.round(ago / 60_000);
  return { live: false, sentence: `The agent has been quiet for ${minutes < 120 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`}; this is the cluster as it last reported, not now.` };
}

export interface ClusterCounts { objects: number; degraded: number; progressing: number; drifted: number; notApproved: number; missing: number; otherRevision: number }

/** One sentence for a cluster, worst first. */
export function clusterSentence(c: ClusterCounts, live: boolean): string {
  const parts: string[] = [];
  if (c.otherRevision) parts.push(`${c.otherRevision} running a revision V19 did not approve`);
  if (c.drifted) parts.push(`${c.drifted} changed in the cluster since V19 approved ${c.drifted === 1 ? "it" : "them"}`);
  if (c.missing) parts.push(`${c.missing} approved but missing`);
  if (c.degraded) parts.push(`${c.degraded} degraded`);
  if (c.progressing) parts.push(`${c.progressing} rolling out`);
  const lead = `${c.objects} object${c.objects === 1 ? "" : "s"}`;
  const tail = parts.length ? `: ${parts.join(", ")}.` : c.notApproved ? `, all healthy; ${c.notApproved} without an approved manifest.` : ", all healthy and matching what V19 approved.";
  return `${lead}${tail}${live ? "" : " (as of the last report)"}`;
}
