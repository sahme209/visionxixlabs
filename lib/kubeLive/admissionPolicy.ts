/**
 * Kubernetes admission guard (gap 2), V19's side. Pure, no imports.
 *
 * The agent asks for the policy with its report; V19 answers with every container image it approved for each
 * namespace (from the manifests at the commits it approved, the same read as live status) plus the images already
 * running there, so a restart never breaks. The cluster decides each request with
 * deploy/kubernetes/v19-agent/files/admission.mjs, which V19's tests run against this policy.
 * Admission records the agent sends back are checked here before they become audit entries.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

export type ApprovedReadState = "complete" | "partial" | "unreadable" | "none";

export interface AdmissionPolicy {
  issuedAt: string;
  /** Only a complete read of what V19 approved lets the cluster refuse anything. */
  known: boolean;
  reason: string | null;
  images: Record<string, string[]>;
}

const MAX_IMAGES_PER_NAMESPACE = 500;

function podSpec(kind: string, spec: Obj | null): Obj | null {
  if (!spec) return null;
  if (kind === "Pod") return spec;
  if (kind === "CronJob") { const j = (spec.jobTemplate as Obj | undefined)?.spec as Obj | undefined; const t = j?.template as Obj | undefined; return isObj(t?.spec) ? (t!.spec as Obj) : null; }
  const t = spec.template;
  return isObj(t) && isObj(t.spec) ? t.spec : null;
}

/** Container images in a workload's spec (the spec itself, not the whole manifest). */
export function specImages(kind: string, spec: Obj | null): string[] {
  const pod = podSpec(kind, spec);
  if (!pod) return [];
  const out: string[] = [];
  for (const key of ["initContainers", "containers", "ephemeralContainers"]) {
    const list = pod[key];
    if (!Array.isArray(list)) continue;
    for (const c of list) if (isObj(c) && typeof c.image === "string" && c.image.trim() && !out.includes(c.image.trim())) out.push(c.image.trim());
  }
  return out;
}

const READ_REASON: Record<Exclude<ApprovedReadState, "complete">, string> = {
  partial: "V19 could read only part of what it approved for this cluster",
  unreadable: "V19 could not read what it approved for this cluster",
  none: "V19 has approved nothing for this cluster yet",
};

/** The policy for one cluster. Live images are allowed so restarts and scaling never break. */
export function buildAdmissionPolicy(
  approved: Array<{ kind: string; namespace: string | null; spec: Obj | null }>,
  live: Array<{ kind: string; namespace: string | null; spec: Obj | null }>,
  read: ApprovedReadState,
  now: Date,
): AdmissionPolicy {
  const images: Record<string, string[]> = {};
  for (const o of [...approved, ...live]) {
    const ns = o.namespace ?? "";
    for (const i of specImages(o.kind, o.spec)) {
      const list = (images[ns] ??= []);
      if (!list.includes(i) && list.length < MAX_IMAGES_PER_NAMESPACE) list.push(i);
    }
  }
  for (const list of Object.values(images)) list.sort();
  return { issuedAt: now.toISOString(), known: read === "complete", reason: read === "complete" ? null : READ_REASON[read], images };
}

export const ADMISSION_DECISIONS = ["denied", "warned", "unknown_denied", "unknown_allowed"] as const;
export type AdmissionDecision = (typeof ADMISSION_DECISIONS)[number];

export interface AdmissionRecord { at: string; decision: AdmissionDecision; namespace: string; kind: string; name: string; user: string; images: string[]; reason: string }

const MAX_RECORDS = 50;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** Admission records from a report, bounded; anything malformed is dropped, never guessed. */
export function parseAdmissionRecords(raw: unknown): AdmissionRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: AdmissionRecord[] = [];
  for (const r of raw.slice(0, MAX_RECORDS)) {
    if (!isObj(r) || !ADMISSION_DECISIONS.includes(r.decision as AdmissionDecision)) continue;
    if (!Number.isFinite(Date.parse(str(r.at, 40)))) continue;
    const images = Array.isArray(r.images) ? r.images.filter((i): i is string => typeof i === "string" && i.length <= 300).slice(0, 10) : [];
    if (!images.length) continue;
    out.push({ at: str(r.at, 40), decision: r.decision as AdmissionDecision, namespace: str(r.namespace, 63), kind: str(r.kind, 40), name: str(r.name, 253), user: str(r.user, 200), images, reason: str(r.reason, 500) });
  }
  return out;
}

const VERB: Record<AdmissionDecision, string> = {
  denied: "refused", warned: "let through with a warning", unknown_denied: "refused (not known)", unknown_allowed: "let through (not known)",
};

export function admissionSentence(cluster: string, r: AdmissionRecord): string {
  return `The V19 admission guard in ${cluster} ${VERB[r.decision]} ${r.kind} ${r.namespace}/${r.name} by ${r.user || "an unknown user"}: ${r.reason}.`.slice(0, 900);
}
