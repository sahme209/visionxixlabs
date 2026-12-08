/**
 * Kubernetes change review: before anyone approves a release, read the Kubernetes manifests it changes and
 * say, object by object, what the change does to the cluster and which of it a careful platform engineer
 * would stop and look at. It compares the manifests at the live commit with those at the commit under review
 * and reports only what the change introduces: a pod that was already privileged is not news, one that
 * becomes privileged is.
 *
 * The built-in policy pack (KUBE_RULES) can be tuned per environment with tags:
 *   k8s-block:<rule>   the rule says stop
 *   k8s-warn:<rule>    the rule asks the approver to look
 *   k8s-off:<rule>     the rule is not checked here
 *   k8s-registry:<host> (one or more) images must come from these registries
 *
 * Honesty rules: it reads YAML, never applies or renders it, and never says a change is safe. Helm templates
 * (text with `{{`), files it could not fetch and files that do not parse are "not checked", never counted as
 * harmless. Secret values are never read into the report: only the names of the keys that changed.
 * Pure: no I/O and no clock.
 */
import { parseAllDocuments } from "yaml";

export type KubeSeverity = "critical" | "high" | "medium" | "low";
export type KubeAction = "block" | "warn" | "off";
export type KubeChange = "added" | "removed" | "changed";
export type KubeVerdict = "stop" | "look" | "routine" | "not_checked";

export const KUBE_RULES = {
  "data-delete": { severity: "critical", action: "block", label: "Deletes stored data", fix: "Keep the object out of this release, or remove it in its own change after a backup, with the data owner approving." },
  "object-removed": { severity: "medium", action: "warn", label: "Removes an object", fix: "Check nothing still sends traffic to it or depends on it." },
  "scale-to-zero": { severity: "high", action: "warn", label: "Scales to zero", fix: "If the service should stop, say so in the change reason; otherwise keep at least one replica." },
  "pdb-weakened": { severity: "high", action: "warn", label: "Weakens a disruption budget", fix: "Keep the PodDisruptionBudget so node drains and upgrades cannot take every replica down at once." },
  "probe-removed": { severity: "medium", action: "warn", label: "Removes a health probe", fix: "Keep a readiness probe so traffic only reaches pods that are ready, and a rollout can tell when it failed." },
  "limits-removed": { severity: "medium", action: "warn", label: "Removes resource limits", fix: "Keep CPU and memory limits so one container cannot starve the others on its node." },
  "rbac-wildcard": { severity: "critical", action: "block", label: "Grants every permission", fix: "List the exact verbs and resources the workload needs instead of *." },
  "rbac-escalation": { severity: "critical", action: "block", label: "Grants a way to escalate", fix: "escalate, bind and impersonate let a holder give itself more power; grant them only to cluster operators." },
  "cluster-admin": { severity: "critical", action: "block", label: "Binds cluster-admin", fix: "Bind a narrow Role in one namespace instead of cluster-admin." },
  "privileged": { severity: "critical", action: "block", label: "Runs privileged", fix: "Remove privileged and allowPrivilegeEscalation; a privileged container controls its node." },
  "host-access": { severity: "high", action: "block", label: "Reaches into the node", fix: "Avoid hostNetwork, hostPID, hostIPC and hostPath; use a volume or a Service instead." },
  "capabilities-added": { severity: "high", action: "warn", label: "Adds Linux capabilities", fix: "Drop ALL capabilities and add back only the one the program needs, with the reason." },
  "runs-as-root": { severity: "medium", action: "warn", label: "Runs as root", fix: "Set runAsNonRoot: true and a non-zero runAsUser." },
  "image-latest": { severity: "high", action: "warn", label: "Image has no fixed version", fix: "Use a version tag, or better a digest (@sha256:…), so the same release always runs the same bytes." },
  "image-not-pinned": { severity: "medium", action: "warn", label: "Image not pinned by digest", fix: "Reference the image by digest (@sha256:…) so a re-pushed tag cannot change what runs." },
  "image-registry": { severity: "high", action: "block", label: "Image from an unlisted registry", fix: "Pull from a registry listed on the environment (k8s-registry: tags), or add the registry there." },
  "exposed-service": { severity: "high", action: "warn", label: "Opens a service outside the cluster", fix: "Check this service should be reachable from outside, and that its port is protected." },
  "ingress-host": { severity: "medium", action: "warn", label: "Adds a public address", fix: "Check DNS, TLS and who may reach the new host." },
  "secret-in-repo": { severity: "high", action: "warn", label: "Secret values in the repository", fix: "Keep secret values out of Git: use V19 Secrets, an external secrets operator or a sealed secret." },
  "crd-changed": { severity: "high", action: "warn", label: "Changes a custom resource type", fix: "A CRD change applies to every object of that type in the cluster; roll it out on its own, first." },
  "system-namespace": { severity: "high", action: "warn", label: "Changes a system namespace", fix: "Changes to kube-system and other system namespaces affect the whole cluster; ask the platform team." },
} as const satisfies Record<string, { severity: KubeSeverity; action: Exclude<KubeAction, "off">; label: string; fix: string }>;
export type KubeRule = keyof typeof KUBE_RULES;
export const KUBE_RULE_IDS = Object.keys(KUBE_RULES) as KubeRule[];

export interface KubeObjectRef { kind: string; namespace: string | null; name: string }
export interface KubeObjectChange extends KubeObjectRef { change: KubeChange; file: string }

export interface KubeFinding {
  rule: KubeRule;
  severity: KubeSeverity;
  action: Exclude<KubeAction, "off">;
  object: KubeObjectRef;
  file: string;
  /** Plain words: what this change does. */
  why: string;
  fix: string;
}

export interface KubeFile {
  path: string;
  state: "read" | "not_checked";
  note: string | null;
  objects: number;
}

export interface KubeReviewReport {
  verdict: KubeVerdict;
  files: KubeFile[];
  objects: KubeObjectChange[];
  /** Most serious first; only what the change introduces. */
  findings: KubeFinding[];
  counts: { added: number; removed: number; changed: number; block: number; warn: number };
  /** Rules switched off or changed by environment tags, for the record. */
  policy: { off: KubeRule[]; changed: Array<{ rule: KubeRule; action: Exclude<KubeAction, "off"> }>; registries: string[] };
  sentence: string;
}

export interface KubeInputFile {
  path: string;
  /** Text at the live commit; null when the file did not exist there. */
  before: string | null;
  /** Text at the commit under review; null when the change removes the file. */
  after: string | null;
  /** Why the text could not be fetched; the file is then "not checked". */
  unreadable?: string | null;
}

export const KUBE_MAX_FILES = 12;
export const KUBE_MAX_BYTES = 200_000;
const SEVERITY_ORDER: KubeSeverity[] = ["critical", "high", "medium", "low"];
const DATA_KINDS = new Set(["PersistentVolumeClaim", "PersistentVolume", "Namespace", "CustomResourceDefinition", "StatefulSet"]);
const WORKLOADS = new Set(["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job", "Rollout"]);
const SYSTEM_NAMESPACES = new Set(["kube-system", "kube-public", "kube-node-lease"]);
const ESCALATION_VERBS = new Set(["escalate", "bind", "impersonate"]);
const NOT_MANIFEST = /(^|\/)(\.github|\.gitlab|\.circleci|\.buildkite)\/|(^|\/)(docker-compose[^/]*|\.gitlab-ci|azure-pipelines|bitbucket-pipelines|mkdocs|openapi[^/]*|swagger[^/]*|pnpm-lock|\.pre-commit-config|codecov|dependabot|renovate)\.ya?ml$/i;
const KUBE_DIR = /(^|\/)(k8s|kube|kubernetes|manifests?|deploy|deployments?|charts?|helm|kustomize|overlays|base|gitops|clusters?|argocd|flux)\//i;

/** Files worth fetching for the review: YAML that is not CI, compose or API description. Kubernetes folders first. */
export function kubeCandidates<T extends { path: string }>(files: readonly T[]): T[] {
  return files
    .filter((f) => /\.ya?ml$/i.test(f.path) && !NOT_MANIFEST.test(f.path) && !/(^|\/)(__tests__|tests?|fixtures?|testdata)\//i.test(f.path))
    .sort((a, b) => Number(KUBE_DIR.test(b.path)) - Number(KUBE_DIR.test(a.path)));
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 253 ? v : null);
const at = (o: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((cur, k) => (isObj(cur) ? cur[k] : undefined), o);

interface Parsed { ref: KubeObjectRef; key: string; body: Obj; file: string }

function parseFile(path: string, text: string): { objects: Parsed[] } | { note: string } {
  if (text.length > KUBE_MAX_BYTES) return { note: "The file is too large for V19 to read here." };
  if (/\{\{[\s\S]*?\}\}/.test(text)) return { note: "A Helm template. V19 reads plain manifests, not templates; render it with helm template to review the result." };
  let docs;
  try { docs = parseAllDocuments(text, { prettyErrors: false }); } catch { return { note: "The YAML could not be read." }; }
  const list = Array.isArray(docs) ? docs : [docs];
  if (list.some((d) => d.errors.length > 0)) return { note: "The YAML has errors, so V19 could not read it." };
  const objects: Parsed[] = [];
  const add = (value: unknown) => {
    if (!isObj(value)) return;
    if (value.kind === "List" && Array.isArray(value.items)) { value.items.forEach(add); return; }
    const kind = str(value.kind); const apiVersion = str(value.apiVersion); const name = str(at(value, "metadata", "name"));
    if (!kind || !apiVersion || !name) return;
    const namespace = str(at(value, "metadata", "namespace"));
    objects.push({ ref: { kind, namespace, name }, key: `${kind}/${namespace ?? ""}/${name}`, body: value, file: path });
  };
  for (const d of list) { try { add(d.toJS({ maxAliasCount: 50 })); } catch { return { note: "The YAML could not be read." }; } }
  return { objects };
}

/** The pod spec inside a workload, or null. */
function podSpec(o: Parsed): Obj | null {
  const b = o.body;
  if (o.ref.kind === "Pod") return isObj(b.spec) ? b.spec : null;
  if (o.ref.kind === "CronJob") { const s = at(b, "spec", "jobTemplate", "spec", "template", "spec"); return isObj(s) ? s : null; }
  if (WORKLOADS.has(o.ref.kind)) { const s = at(b, "spec", "template", "spec"); return isObj(s) ? s : null; }
  return null;
}

interface Container { name: string; body: Obj }
function containers(spec: Obj | null): Container[] {
  if (!spec) return [];
  return [...arr(spec.initContainers), ...arr(spec.containers)].flatMap((c) => (isObj(c) && str(c.name) ? [{ name: c.name as string, body: c }] : []));
}

function imageRegistry(image: string): string {
  const first = image.split("/")[0];
  return image.includes("/") && (first.includes(".") || first.includes(":") || first === "localhost") ? first.toLowerCase() : "docker.io";
}

const label = (r: KubeObjectRef) => `${r.kind} ${r.namespace ? `${r.namespace}/` : ""}${r.name}`;

interface StateFinding { rule: KubeRule; key: string; why: string }

/** Properties of one object that are risky to have; reported only when the change introduces them. */
function stateFindings(o: Parsed, registries: readonly string[]): StateFinding[] {
  const out: StateFinding[] = []; const b = o.body; const name = label(o.ref);
  const push = (rule: KubeRule, detail: string, why: string) => out.push({ rule, key: `${rule}|${detail}`, why });
  const spec = podSpec(o);
  if (spec) {
    if (spec.hostNetwork === true) push("host-access", "hostNetwork", `${name} shares the node's network (hostNetwork).`);
    if (spec.hostPID === true) push("host-access", "hostPID", `${name} can see every process on the node (hostPID).`);
    if (spec.hostIPC === true) push("host-access", "hostIPC", `${name} shares the node's IPC namespace (hostIPC).`);
    for (const v of arr(spec.volumes)) if (isObj(v) && isObj(v.hostPath)) push("host-access", `hostPath:${String(v.name)}`, `${name} mounts ${str(v.hostPath.path) ?? "a folder"} from the node (hostPath).`);
    const podUser = at(spec, "securityContext", "runAsUser"); const podNonRoot = at(spec, "securityContext", "runAsNonRoot");
    for (const c of containers(spec)) {
      const sc = isObj(c.body.securityContext) ? c.body.securityContext : {};
      if (sc.privileged === true) push("privileged", `${c.name}:privileged`, `Container ${c.name} in ${name} runs privileged.`);
      if (sc.allowPrivilegeEscalation === true) push("privileged", `${c.name}:escalation`, `Container ${c.name} in ${name} may gain more privileges than its parent (allowPrivilegeEscalation).`);
      const caps = arr(at(sc, "capabilities", "add")).filter((x): x is string => typeof x === "string");
      if (caps.length) push("capabilities-added", `${c.name}:${[...caps].sort().join(",")}`, `Container ${c.name} in ${name} adds ${caps.join(", ")}.`);
      const user = sc.runAsUser ?? podUser; const nonRoot = sc.runAsNonRoot ?? podNonRoot;
      if (user === 0 || nonRoot === false) push("runs-as-root", `${c.name}:root`, `Container ${c.name} in ${name} runs as root.`);
      const image = str(c.body.image);
      if (image) {
        const lastPart = image.split("/").pop() ?? image;
        const digest = image.includes("@sha256:");
        if (!digest && (!lastPart.includes(":") || lastPart.endsWith(":latest"))) push("image-latest", `${c.name}:${image}`, `Container ${c.name} in ${name} runs ${image}, which has no fixed version.`);
        else if (!digest) push("image-not-pinned", `${c.name}:${image}`, `Container ${c.name} in ${name} runs ${image} by tag, not by digest.`);
        if (registries.length && !registries.includes(imageRegistry(image))) push("image-registry", `${c.name}:${imageRegistry(image)}`, `Container ${c.name} in ${name} pulls from ${imageRegistry(image)}, which is not listed for this environment.`);
      }
    }
  }
  if (o.ref.kind === "Role" || o.ref.kind === "ClusterRole") {
    arr(b.rules).forEach((r, i) => {
      if (!isObj(r)) return;
      const verbs = arr(r.verbs).map(String); const resources = arr(r.resources).map(String); const groups = arr(r.apiGroups).map(String);
      if (verbs.includes("*") || resources.includes("*") || groups.includes("*")) push("rbac-wildcard", `${i}:${verbs.join(",")}:${resources.join(",")}`, `${name} grants ${verbs.includes("*") ? "every verb" : verbs.join(", ")} on ${resources.includes("*") ? "every resource" : resources.join(", ")}${groups.includes("*") ? " in every API group" : ""}.`);
      const esc = verbs.filter((v) => ESCALATION_VERBS.has(v));
      if (esc.length) push("rbac-escalation", `${i}:${esc.join(",")}`, `${name} grants ${esc.join(", ")}, which lets the holder raise its own permissions.`);
    });
  }
  if ((o.ref.kind === "ClusterRoleBinding" || o.ref.kind === "RoleBinding") && at(b, "roleRef", "name") === "cluster-admin") {
    const who = arr(b.subjects).flatMap((s) => (isObj(s) && str(s.name) ? [`${String(s.kind ?? "subject")} ${s.name}`] : [])).join(", ") || "its subjects";
    push("cluster-admin", `${who}`, `${name} gives ${who} cluster-admin.`);
  }
  if (o.ref.kind === "Service") {
    const type = str(at(b, "spec", "type"));
    if (type === "LoadBalancer" || type === "NodePort") push("exposed-service", type, `Service ${o.ref.name} is a ${type}, reachable from outside the cluster.`);
  }
  if (o.ref.kind === "Ingress") for (const r of arr(at(b, "spec", "rules"))) { const host = isObj(r) ? str(r.host) : null; if (host) push("ingress-host", host, `Ingress ${o.ref.name} serves ${host}.`); }
  if (o.ref.kind === "Secret" && (Object.keys(isObj(b.data) ? b.data : {}).length || Object.keys(isObj(b.stringData) ? b.stringData : {}).length)) push("secret-in-repo", "values", `Secret ${o.ref.name} keeps its values in the repository.`);
  if (o.ref.namespace && SYSTEM_NAMESPACES.has(o.ref.namespace)) push("system-namespace", "ns", `${name} is in the system namespace ${o.ref.namespace}.`);
  return out;
}

const replicas = (o: Parsed): number | null => (typeof at(o.body, "spec", "replicas") === "number" ? (at(o.body, "spec", "replicas") as number) : null);
const json = (v: unknown) => JSON.stringify(v ?? null);

/** Findings that only make sense as a change from before to after. */
function transitionFindings(before: Parsed, after: Parsed): StateFinding[] {
  const out: StateFinding[] = []; const name = label(after.ref);
  if (WORKLOADS.has(after.ref.kind) && after.ref.kind !== "Job" && replicas(after) === 0 && replicas(before) !== 0) out.push({ rule: "scale-to-zero", key: "scale", why: `${name} goes from ${replicas(before) ?? "its default"} replicas to 0.` });
  if (after.ref.kind === "PodDisruptionBudget") {
    const minB = at(before.body, "spec", "minAvailable"), minA = at(after.body, "spec", "minAvailable");
    const maxB = at(before.body, "spec", "maxUnavailable"), maxA = at(after.body, "spec", "maxUnavailable");
    const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && /^\d+%$/.test(v) ? Number(v.slice(0, -1)) : null);
    if ((num(minB) !== null && num(minA) !== null && num(minA)! < num(minB)!) || (num(minB) !== null && minA === undefined) || (num(maxB) !== null && num(maxA) !== null && num(maxA)! > num(maxB)!))
      out.push({ rule: "pdb-weakened", key: "pdb", why: `${name} allows more pods down at once (minAvailable ${json(minB)} → ${json(minA)}, maxUnavailable ${json(maxB)} → ${json(maxA)}).` });
  }
  const cb = new Map(containers(podSpec(before)).map((c) => [c.name, c.body]));
  for (const c of containers(podSpec(after))) {
    const prev = cb.get(c.name); if (!prev) continue;
    for (const probe of ["readinessProbe", "livenessProbe", "startupProbe"]) if (prev[probe] !== undefined && c.body[probe] === undefined) out.push({ rule: "probe-removed", key: `${c.name}:${probe}`, why: `Container ${c.name} in ${name} loses its ${probe.replace("Probe", "")} probe.` });
    if (at(prev, "resources", "limits") !== undefined && at(c.body, "resources", "limits") === undefined) out.push({ rule: "limits-removed", key: `${c.name}:limits`, why: `Container ${c.name} in ${name} loses its resource limits.` });
  }
  if (after.ref.kind === "CustomResourceDefinition" && json(before.body.spec) !== json(after.body.spec)) out.push({ rule: "crd-changed", key: "crd", why: `The ${after.ref.name} resource type changes for every object of that type in the cluster.` });
  if (after.ref.kind === "Secret") {
    const keys = (o: Parsed) => new Set([...Object.keys(isObj(o.body.data) ? o.body.data : {}), ...Object.keys(isObj(o.body.stringData) ? o.body.stringData : {})]);
    const kb = keys(before), ka = keys(after);
    const changed = [...ka].filter((k) => !kb.has(k) || json(at(before.body, "data", k) ?? at(before.body, "stringData", k)) !== json(at(after.body, "data", k) ?? at(after.body, "stringData", k)));
    if (changed.length) out.push({ rule: "secret-in-repo", key: `changed:${changed.sort().join(",")}`, why: `Secret ${after.ref.name} changes ${changed.slice(0, 5).join(", ")}${changed.length > 5 ? " and more" : ""} in the repository (V19 did not read the values).` });
  }
  return out;
}

/** Reads environment tags into the policy: per-rule overrides and the registry list. */
export function kubePolicyFromTags(tags: readonly string[]): { actions: Record<KubeRule, KubeAction>; changed: Array<{ rule: KubeRule; action: Exclude<KubeAction, "off"> }>; off: KubeRule[]; registries: string[] } {
  const actions = Object.fromEntries(KUBE_RULE_IDS.map((r) => [r, KUBE_RULES[r].action])) as Record<KubeRule, KubeAction>;
  const changed: Array<{ rule: KubeRule; action: Exclude<KubeAction, "off"> }> = []; const off: KubeRule[] = []; const registries: string[] = [];
  for (const t of tags) {
    const m = /^k8s-(block|warn|off):([a-z-]+)$/.exec(t);
    if (m && (KUBE_RULE_IDS as string[]).includes(m[2])) {
      const rule = m[2] as KubeRule; const action = m[1] as KubeAction; actions[rule] = action;
      if (action === "off") off.push(rule); else if (action !== KUBE_RULES[rule].action) changed.push({ rule, action });
    }
    const r = /^k8s-registry:([a-z0-9._-]+)$/.exec(t);
    if (r) registries.push(r[1]);
  }
  return { actions, changed, off, registries: [...new Set(registries)].sort() };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function reviewKubernetes(input: { files: readonly KubeInputFile[]; tags?: readonly string[] }): KubeReviewReport | null {
  const policy = kubePolicyFromTags(input.tags ?? []);
  const files: KubeFile[] = []; const before = new Map<string, Parsed>(); const after = new Map<string, Parsed>();
  for (const f of input.files.slice(0, KUBE_MAX_FILES)) {
    if (f.unreadable) { files.push({ path: f.path, state: "not_checked", note: f.unreadable, objects: 0 }); continue; }
    // Parse both sides first: if either cannot be read, use neither, or its objects would look added or removed.
    let note: string | null = null; let looksKube = false;
    const parsedSides: Array<[Parsed[], Map<string, Parsed>]> = [];
    for (const [text, into] of [[f.before, before], [f.after, after]] as Array<[string | null, Map<string, Parsed>]>) {
      if (text === null) continue;
      const looks = /^\s*apiVersion\s*:/m.test(text) && /^\s*kind\s*:/m.test(text);
      looksKube ||= looks;
      const parsed = parseFile(f.path, text);
      if ("note" in parsed) { if (looks) note = parsed.note; continue; }
      parsedSides.push([parsed.objects, into]);
    }
    if (note) { files.push({ path: f.path, state: "not_checked", note, objects: 0 }); continue; }
    for (const [objs, into] of parsedSides) for (const o of objs) into.set(o.key, o);
    const read = parsedSides.reduce((n, [objs]) => Math.max(n, objs.length), 0);
    if (looksKube && read > 0) files.push({ path: f.path, state: "read", note: null, objects: read });
  }
  for (const f of input.files.slice(KUBE_MAX_FILES)) files.push({ path: f.path, state: "not_checked", note: `V19 reads the first ${KUBE_MAX_FILES} manifest files of a change; this one was left out.`, objects: 0 });
  if (!files.length) return null;

  const objects: KubeObjectChange[] = []; const raw: Array<{ rule: KubeRule; o: Parsed; why: string }> = [];
  // Removals first: deleted data matters more than anything added beside it.
  for (const [key, b] of before) {
    if (after.has(key)) continue;
    objects.push({ ...b.ref, change: "removed", file: b.file });
    if (DATA_KINDS.has(b.ref.kind)) raw.push({ rule: "data-delete", o: b, why: `Deletes ${label(b.ref)}${b.ref.kind === "PersistentVolumeClaim" || b.ref.kind === "PersistentVolume" ? " and, with the default reclaim policy, the data on it" : b.ref.kind === "Namespace" ? " and everything in it" : b.ref.kind === "CustomResourceDefinition" ? " and every object of that type" : at(b.body, "spec", "persistentVolumeClaimRetentionPolicy", "whenDeleted") === "Delete" ? " and, because its retention policy says Delete, its volume claims too" : "; its volume claims stay, but nothing serves that data any more"}.` });
    else raw.push({ rule: "object-removed", o: b, why: `Removes ${label(b.ref)}.` });
    if (b.ref.kind === "PodDisruptionBudget") raw.push({ rule: "pdb-weakened", o: b, why: `Removes ${label(b.ref)}, so nothing limits how many pods can be down at once.` });
  }

  for (const [key, a] of after) {
    const b = before.get(key);
    if (!b) objects.push({ ...a.ref, change: "added", file: a.file });
    else if (json(b.body) !== json(a.body)) objects.push({ ...a.ref, change: "changed", file: a.file });
    else continue;
    const was = new Set(b ? stateFindings(b, policy.registries).map((s) => s.key) : []);
    for (const s of stateFindings(a, policy.registries)) if (!was.has(s.key)) raw.push({ rule: s.rule, o: a, why: s.why });
    if (b) for (const s of transitionFindings(b, a)) raw.push({ rule: s.rule, o: a, why: s.why });
  }
  const findings: KubeFinding[] = raw.flatMap(({ rule, o, why }) => {
    const action = policy.actions[rule];
    return action === "off" ? [] : [{ rule, severity: KUBE_RULES[rule].severity, action, object: o.ref, file: o.file, why, fix: KUBE_RULES[rule].fix }];
  }).sort((x, y) => Number(y.action === "block") - Number(x.action === "block") || SEVERITY_ORDER.indexOf(x.severity) - SEVERITY_ORDER.indexOf(y.severity));
  objects.sort((x, y) => ["removed", "added", "changed"].indexOf(x.change) - ["removed", "added", "changed"].indexOf(y.change));

  const counts = {
    added: objects.filter((o) => o.change === "added").length, removed: objects.filter((o) => o.change === "removed").length, changed: objects.filter((o) => o.change === "changed").length,
    block: findings.filter((f) => f.action === "block").length, warn: findings.filter((f) => f.action === "warn").length,
  };
  const unread = files.filter((f) => f.state === "not_checked").length;
  const what = objects.length ? `Changes ${plural(objects.length, "Kubernetes object")} (${[counts.added && `${counts.added} added`, counts.changed && `${counts.changed} changed`, counts.removed && `${counts.removed} removed`].filter(Boolean).join(", ")})` : "Changes no Kubernetes object V19 could read";
  const top = (list: KubeFinding[]) => list.slice(0, 2).map((f) => lower(f.why.replace(/\.$/, ""))).join("; ");
  let verdict: KubeVerdict; let sentence: string;
  if (counts.block) { verdict = "stop"; sentence = `${what}. The policy says stop: ${top(findings.filter((f) => f.action === "block"))}${counts.block > 2 ? `, and ${plural(counts.block - 2, "more")}` : ""}.`; }
  else if (counts.warn) { verdict = "look"; sentence = `${what}. Worth a look: ${top(findings)}${counts.warn > 2 ? `, and ${plural(counts.warn - 2, "more")}` : ""}.`; }
  else if (objects.length) { verdict = "routine"; sentence = `${what}. None of the review rules found anything new. V19 read the manifests; it did not apply them.`; }
  else { verdict = "not_checked"; sentence = `V19 could not read the Kubernetes files in this change; check ${unread === 1 ? "it" : "them"} by hand.`; }
  if (unread && verdict !== "not_checked") sentence += ` ${plural(unread, "file")} could not be read; check by hand.`;
  return { verdict, files, objects, findings, counts, policy: { off: policy.off, changed: policy.changed, registries: policy.registries }, sentence };
}

/** "Deletes …" reads as "deletes …" mid-sentence; object names (Deployment, Container …) keep their capital. */
function lower(text: string): string {
  return /^(Deletes|Removes)\b/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
}

export const KUBE_VERDICT_LABEL: Record<KubeVerdict, string> = {
  stop: "Kubernetes: policy says stop",
  look: "Kubernetes: worth a look",
  routine: "Kubernetes: nothing new found",
  not_checked: "Kubernetes: not checked",
};
