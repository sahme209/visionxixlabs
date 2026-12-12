// V19 admission guard: decides one Kubernetes admission request against what V19 approved for the cluster.
// Pure and import-free: the agent (agent.mjs) answers the API server with it, and V19's own tests run the same file
// (lib/kubeLive/__tests__/admissionGuard.test.ts), so the cluster and V19 never decide by different rules.
//
// Rules, in order:
//   only CREATE and UPDATE of workloads (Deployment, StatefulSet, DaemonSet, ReplicaSet, Job, CronJob, Rollout, and a
//   Pod no controller owns) are looked at; anything else is allowed untouched.
//   people and service accounts the chart exempts are allowed untouched.
//   an UPDATE that brings no new container image (scaling, labels, a restart) is allowed.
//   an image is approved when it is in a manifest V19 approved for the namespace, or already runs there.
//   V19's answer missing, older than the limit, or not complete is "not known": allowed with a warning unless the
//   chart says whenUnknown: deny. Not known is never shown as approved.
//   mode warn allows unapproved images with a warning; mode enforce refuses them with the reason.

export const ADMISSION_KINDS = ["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job", "CronJob", "Rollout", "Pod"];

function podSpecOf(kind, obj) {
  const spec = obj && typeof obj === "object" ? obj.spec : null;
  if (!spec || typeof spec !== "object") return null;
  if (kind === "Pod") return spec;
  if (kind === "CronJob") return spec.jobTemplate?.spec?.template?.spec ?? null;
  return spec.template?.spec ?? null;
}

/** Every container image (init, regular and ephemeral) the object would run, in order, without repeats. */
export function imagesOf(kind, obj) {
  const pod = podSpecOf(kind, obj);
  if (!pod) return [];
  const out = [];
  for (const list of [pod.initContainers, pod.containers, pod.ephemeralContainers]) {
    if (!Array.isArray(list)) continue;
    for (const c of list) if (c && typeof c.image === "string" && c.image.trim() && !out.includes(c.image.trim())) out.push(c.image.trim());
  }
  return out;
}

/** An image reference split into repository (registry defaults spelled out), tag and digest. */
export function parseImage(ref) {
  let rest = String(ref).trim().toLowerCase();
  let digest = null;
  const at = rest.indexOf("@");
  if (at >= 0) { digest = rest.slice(at + 1); rest = rest.slice(0, at); }
  let tag = null;
  const colon = rest.lastIndexOf(":");
  if (colon > rest.lastIndexOf("/")) { tag = rest.slice(colon + 1); rest = rest.slice(0, colon); }
  const parts = rest.split("/");
  const hasRegistry = parts.length > 1 && (parts[0].includes(".") || parts[0].includes(":") || parts[0] === "localhost");
  let registry = hasRegistry ? parts.shift() : "docker.io";
  if (registry === "index.docker.io") registry = "docker.io";
  if (registry === "docker.io" && parts.length === 1) parts.unshift("library");
  return { repository: `${registry}/${parts.join("/")}`, tag: tag ?? (digest ? null : "latest"), digest };
}

/**
 * Whether a requested image is the approved one. Digests decide when the approved image names one: the request must
 * carry the same digest. A tag-only approval matches the same repository and tag (a tag can move; the guard says so).
 */
export function sameImage(requested, approved) {
  const r = parseImage(requested); const a = parseImage(approved);
  if (r.repository !== a.repository) return false;
  if (a.digest) return r.digest === a.digest;
  if (r.digest) return false;
  return r.tag === a.tag;
}

function exempt(user, exemptUsers) {
  const name = typeof user?.username === "string" ? user.username : "";
  return (exemptUsers ?? []).some((p) => (p.endsWith("*") ? name.startsWith(p.slice(0, -1)) : name === p));
}

/**
 * Decides one AdmissionReview request.
 * policy: { issuedAt, known, reason, images: { [namespace]: string[] } } as V19 answers the agent's report.
 * settings: { mode: "warn" | "enforce", whenUnknown: "allow" | "deny", exemptUsers: string[], maxPolicyAgeMs }.
 * Returns { allowed, message, warnings[], record } — record (null when nothing was decided) goes back to V19.
 */
export function decideAdmission(request, policy, settings, nowMs) {
  const allow = { allowed: true, message: null, warnings: [], record: null };
  const op = request?.operation;
  const kind = request?.kind?.kind;
  if (op !== "CREATE" && op !== "UPDATE") return allow;
  if (!ADMISSION_KINDS.includes(kind)) return allow;
  const obj = request.object ?? {};
  if (kind === "Pod" && Array.isArray(obj.metadata?.ownerReferences) && obj.metadata.ownerReferences.some((o) => o?.controller)) return allow;
  if (exempt(request.userInfo, settings.exemptUsers)) return allow;
  const before = op === "UPDATE" ? imagesOf(kind, request.oldObject) : [];
  const fresh = imagesOf(kind, obj).filter((i) => !before.includes(i));
  if (!fresh.length) return allow;
  const namespace = request.namespace || obj.metadata?.namespace || "";
  const name = obj.metadata?.name || obj.metadata?.generateName || request.name || "";
  const base = { at: new Date(nowMs).toISOString(), namespace, kind, name: String(name).slice(0, 253), user: String(request.userInfo?.username ?? "").slice(0, 200), images: fresh.slice(0, 10) };
  const issued = Date.parse(policy?.issuedAt ?? "");
  const stale = !policy || !Number.isFinite(issued) || nowMs - issued > settings.maxPolicyAgeMs;
  if (stale || !policy.known) {
    const why = !policy ? "V19 has not answered the agent yet" : stale ? "V19's last answer is too old" : policy.reason || "V19 could not read everything it approved";
    if (settings.whenUnknown === "deny") return { allowed: false, message: `V19 admission guard: not known whether ${fresh.join(", ")} was approved (${why}), and this cluster refuses what it can't check.`, warnings: [], record: { ...base, decision: "unknown_denied", reason: why } };
    return { allowed: true, message: null, warnings: [`V19 admission guard: not known whether ${fresh.join(", ")} was approved (${why}); allowed.`], record: { ...base, decision: "unknown_allowed", reason: why } };
  }
  const approved = Array.isArray(policy.images?.[namespace]) ? policy.images[namespace] : [];
  const unapproved = fresh.filter((i) => !approved.some((a) => sameImage(i, a)));
  if (!unapproved.length) return allow;
  const reason = `${unapproved.join(", ")} ${unapproved.length === 1 ? "is" : "are"} not in a manifest V19 approved for ${namespace || "this namespace"} and not already running there`;
  const record = { ...base, images: unapproved.slice(0, 10), reason };
  if (settings.mode === "enforce") return { allowed: false, message: `V19 admission guard: ${reason}. Ship it through V19's approval, or ask an owner for an exemption.`, warnings: [], record: { ...record, decision: "denied" } };
  return { allowed: true, message: null, warnings: [`V19 admission guard (warn only): ${reason}.`], record: { ...record, decision: "warned" } };
}
