// V19 Kubernetes agent. Runs inside the cluster with read-only permissions and sends V19 what is running,
// every 30 seconds, over outbound HTTPS. V19 never connects to the cluster and never holds a kubeconfig.
// It never reads Secrets (it has no permission to), and it replaces plain env values and ConfigMap values with
// SHA-256 fingerprints before anything leaves the cluster. No dependencies: Node 22 only.
import { readFileSync } from "node:fs";
import { request, createServer } from "node:https";
import { createHash } from "node:crypto";
import { decideAdmission } from "./admission.mjs";

const VERSION = "0.2.0";
const SA = "/var/run/secrets/kubernetes.io/serviceaccount";
const V19_URL = (process.env.V19_URL || "https://visionxixlabs.com").replace(/\/$/, "");
const API_KEY = process.env.V19_API_KEY || "";
const CLUSTER = process.env.V19_CLUSTER || "";
const ENVIRONMENT = process.env.V19_ENVIRONMENT || "";
const NAMESPACES = (process.env.V19_NAMESPACES || "").split(",").map((s) => s.trim()).filter(Boolean);
const SKIP_NAMESPACES = new Set(["kube-system", "kube-public", "kube-node-lease"]);
const MAX_OBJECTS = 1500;
const EVENT_WINDOW_MS = 60 * 60_000;
// Admission guard (gap 2): off unless the chart turns it on. Rules live in admission.mjs, which V19's tests also run.
const ADMISSION_MODE = ["warn", "enforce"].includes(process.env.V19_ADMISSION) ? process.env.V19_ADMISSION : "off";
const ADMISSION_SETTINGS = {
  mode: ADMISSION_MODE,
  whenUnknown: process.env.V19_ADMISSION_WHEN_UNKNOWN === "deny" ? "deny" : "allow",
  exemptUsers: (process.env.V19_ADMISSION_EXEMPT || "").split(",").map((s) => s.trim()).filter(Boolean),
  maxPolicyAgeMs: 15 * 60_000,
};
let admissionPolicy = null;
const admissionRecords = [];

const KINDS = [
  { kind: "Deployment", group: "apps", version: "v1", plural: "deployments" },
  { kind: "StatefulSet", group: "apps", version: "v1", plural: "statefulsets" },
  { kind: "DaemonSet", group: "apps", version: "v1", plural: "daemonsets" },
  { kind: "Job", group: "batch", version: "v1", plural: "jobs" },
  { kind: "CronJob", group: "batch", version: "v1", plural: "cronjobs" },
  { kind: "Service", group: "", version: "v1", plural: "services" },
  { kind: "Ingress", group: "networking.k8s.io", version: "v1", plural: "ingresses" },
  { kind: "ConfigMap", group: "", version: "v1", plural: "configmaps" },
  { kind: "PersistentVolumeClaim", group: "", version: "v1", plural: "persistentvolumeclaims" },
  { kind: "HorizontalPodAutoscaler", group: "autoscaling", version: "v2", plural: "horizontalpodautoscalers" },
  { kind: "PodDisruptionBudget", group: "policy", version: "v1", plural: "poddisruptionbudgets" },
  { kind: "Rollout", group: "argoproj.io", version: "v1alpha1", plural: "rollouts" },
  { kind: "Application", group: "argoproj.io", version: "v1alpha1", plural: "applications" },
  { kind: "Kustomization", group: "kustomize.toolkit.fluxcd.io", version: "v1", plural: "kustomizations" },
  { kind: "HelmRelease", group: "helm.toolkit.fluxcd.io", version: "v2", plural: "helmreleases" },
];

if (!API_KEY || !CLUSTER) { console.error("v19-agent: V19_API_KEY and V19_CLUSTER are required"); process.exit(1); }

const ca = readFileSync(`${SA}/ca.crt`);
const host = process.env.KUBERNETES_SERVICE_HOST;
const port = process.env.KUBERNETES_SERVICE_PORT || "443";

function kube(path) {
  const token = readFileSync(`${SA}/token`, "utf8"); // re-read: projected tokens rotate
  return new Promise((resolve) => {
    const req = request({ host, port, path, method: "GET", ca, headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, timeout: 15_000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        let body = null;
        try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* not JSON */ }
        resolve({ status: res.statusCode ?? 0, body });
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => resolve({ status: 0, body: null }));
    req.end();
  });
}

const seal = (v) => (typeof v === "string" && !/^sha256:[0-9a-f]{64}$/.test(v) ? `sha256:${createHash("sha256").update(v).digest("hex")}` : v);

function sealEnv(node) {
  if (Array.isArray(node)) { node.forEach(sealEnv); return; }
  if (!node || typeof node !== "object") return;
  for (const [k, v] of Object.entries(node)) {
    if ((k === "containers" || k === "initContainers" || k === "ephemeralContainers") && Array.isArray(v)) {
      for (const c of v) for (const e of c?.env ?? []) if (e && typeof e.value === "string") e.value = seal(e.value);
    }
    sealEnv(v);
  }
}

function trimStatus(kind, status) {
  if (!status || typeof status !== "object") return {};
  if (kind === "Application") return { sync: { status: status.sync?.status, revision: status.sync?.revision }, health: { status: status.health?.status }, operationState: { phase: status.operationState?.phase } };
  if (kind === "Kustomization" || kind === "HelmRelease") return { conditions: status.conditions, lastAppliedRevision: status.lastAppliedRevision, lastAttemptedRevision: status.lastAttemptedRevision };
  if (kind === "Rollout") return { phase: status.phase, message: status.message, observedGeneration: status.observedGeneration };
  return status;
}

function revisionOf(kind, status) {
  if (kind === "Application") return status?.sync?.revision ?? null;
  if (kind === "Kustomization") { const r = status?.lastAppliedRevision; return typeof r === "string" ? (r.split("sha1:")[1] ?? r) : null; }
  if (kind === "HelmRelease") return status?.lastAppliedRevision ?? status?.lastAttemptedRevision ?? null;
  return null;
}

function toObject(k, item) {
  const meta = item.metadata ?? {};
  let spec = k.kind === "ConfigMap" ? { data: item.data ?? {}, binaryData: item.binaryData ?? {} } : item.spec ?? null;
  if (spec) {
    spec = JSON.parse(JSON.stringify(spec));
    if (k.kind === "ConfigMap") { for (const f of ["data", "binaryData"]) for (const key of Object.keys(spec[f])) spec[f][key] = seal(spec[f][key]); if (!Object.keys(spec.binaryData).length) delete spec.binaryData; }
    else sealEnv(spec);
  }
  return {
    apiVersion: k.group ? `${k.group}/${k.version}` : k.version, kind: k.kind, namespace: meta.namespace ?? null, name: meta.name,
    generation: typeof meta.generation === "number" ? meta.generation : null, labels: meta.labels ?? {}, spec, status: trimStatus(k.kind, item.status),
    revision: revisionOf(k.kind, item.status), warnings: [],
  };
}

const base = (k) => (k.group ? `/apis/${k.group}/${k.version}` : `/api/${k.version}`);

async function collect() {
  const objects = []; const unreadable = []; let truncated = false;
  const scopes = NAMESPACES.length ? NAMESPACES : [null];
  for (const k of KINDS) {
    for (const ns of scopes) {
      const res = await kube(`${base(k)}${ns ? `/namespaces/${encodeURIComponent(ns)}` : ""}/${k.plural}?limit=500`);
      if (res.status === 404) break; // the resource type is not installed (Argo, Flux): nothing to read
      if (res.status !== 200) { if (!unreadable.includes(k.kind)) unreadable.push(k.kind); continue; }
      for (const item of res.body?.items ?? []) {
        const ns2 = item?.metadata?.namespace;
        if (!NAMESPACES.length && SKIP_NAMESPACES.has(ns2)) continue;
        if (k.kind === "ConfigMap" && item?.metadata?.name === "kube-root-ca.crt") continue;
        if (objects.length >= MAX_OBJECTS) { truncated = true; break; }
        objects.push(toObject(k, item));
      }
      if (res.body?.metadata?.continue) truncated = true;
    }
  }
  // Recent warning events, attached to the object they are about.
  const since = Date.now() - EVENT_WINDOW_MS; const byKey = new Map(objects.map((o) => [`${o.kind}/${o.namespace ?? ""}/${o.name}`, o]));
  for (const ns of scopes) {
    const res = await kube(`/api/v1${ns ? `/namespaces/${encodeURIComponent(ns)}` : ""}/events?fieldSelector=type%3DWarning&limit=500`);
    if (res.status !== 200) continue;
    for (const e of res.body?.items ?? []) {
      const seen = Date.parse(e.lastTimestamp ?? e.eventTime ?? "") || 0;
      if (seen < since) continue;
      let o = byKey.get(`${e.involvedObject?.kind}/${e.involvedObject?.namespace ?? ""}/${e.involvedObject?.name}`);
      // Pod events belong to the workload that owns the pod: match by name prefix within the namespace.
      if (!o && e.involvedObject?.kind === "Pod") o = objects.find((x) => ["Deployment", "StatefulSet", "DaemonSet", "Job", "Rollout"].includes(x.kind) && x.namespace === e.involvedObject.namespace && e.involvedObject.name.startsWith(`${x.name}-`));
      if (!o || o.warnings.length >= 5) continue;
      o.warnings.push({ reason: String(e.reason ?? "Warning").slice(0, 120), message: String(e.message ?? "").slice(0, 600) || "No message.", count: e.count ?? 1, lastSeen: new Date(seen).toISOString() });
    }
  }
  return { objects, unreadable, truncated };
}

async function report() {
  const { objects, unreadable, truncated } = await collect();
  const admissions = admissionRecords.splice(0, 50);
  const body = JSON.stringify({ cluster: CLUSTER, environment: ENVIRONMENT || null, agentVersion: VERSION, namespaces: NAMESPACES, objects, truncated, unreadable, admission: ADMISSION_MODE !== "off", admissions });
  const res = await fetch(`${V19_URL}/api/v1/kubernetes/agent/report`, { method: "POST", headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json", "User-Agent": `v19-kubernetes-agent/${VERSION}` }, body, signal: AbortSignal.timeout(30_000) });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) { admissionRecords.unshift(...admissions); admissionRecords.splice(200); throw new Error(`V19 answered ${res.status} ${answer.error ?? ""}`.trim()); }
  // A report without a policy leaves the last one in place; it goes stale after 15 minutes and is then "not known".
  if (answer.admission && typeof answer.admission === "object") admissionPolicy = answer.admission;
  return answer;
}

// The API server calls this for workloads in guarded namespaces (ValidatingWebhookConfiguration in the chart).
if (ADMISSION_MODE !== "off") {
  const tls = { cert: readFileSync("/v19-tls/tls.crt"), key: readFileSync("/v19-tls/tls.key") };
  createServer(tls, (req, res) => {
    let raw = ""; let size = 0;
    req.on("data", (c) => { size += c.length; if (size <= 3_000_000) raw += c; });
    req.on("end", () => {
      let review = null;
      try { review = JSON.parse(raw); } catch { /* answered below */ }
      const uid = review?.request?.uid ?? "";
      let out;
      try { out = review?.request ? decideAdmission(review.request, admissionPolicy, ADMISSION_SETTINGS, Date.now()) : { allowed: true, message: null, warnings: [], record: null }; }
      catch { out = { allowed: ADMISSION_SETTINGS.whenUnknown !== "deny", message: "V19 admission guard could not read this request.", warnings: [], record: null }; }
      if (out.record) { admissionRecords.push(out.record); admissionRecords.splice(0, Math.max(0, admissionRecords.length - 200)); }
      const response = { uid, allowed: out.allowed, ...(out.warnings.length ? { warnings: out.warnings } : {}), ...(out.allowed ? {} : { status: { code: 403, message: out.message } }) };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ apiVersion: "admission.k8s.io/v1", kind: "AdmissionReview", response }));
    });
  }).listen(8443, () => console.log(`v19-agent: admission guard listening (${ADMISSION_MODE})`));
}

let delay = 30_000; let failures = 0;
for (;;) {
  try {
    const answer = await report();
    failures = 0;
    delay = Math.max(10, Math.min(300, answer.intervalSeconds ?? 30)) * 1000;
    console.log(`v19-agent: reported ${answer.objects ?? 0} objects`);
  } catch (err) {
    failures += 1;
    delay = Math.min(300_000, 30_000 * 2 ** Math.min(failures, 4));
    console.error(`v19-agent: report failed (${err instanceof Error ? err.message : "error"}); next try in ${delay / 1000}s`);
  }
  await new Promise((r) => setTimeout(r, delay));
}
