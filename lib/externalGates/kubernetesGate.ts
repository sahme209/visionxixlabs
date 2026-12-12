/**
 * Pure kernel for V19 gating Kubernetes rollouts from inside the cluster.
 *
 * Kubernetes tools wait by asking, not by being told. So V19 answers questions:
 * - Argo CD: a PreSync hook Job asks V19 and exits 0 (sync goes on) or 1 (sync fails), waiting while undecided.
 * - Argo Rollouts: the same Job as a `job` analysis metric (prePromotionAnalysis or an analysis step).
 * - Flagger: a confirm-rollout or confirm-promotion webhook. Flagger asks again every analysis interval
 *   and moves on only on HTTP 200.
 * - Anything else that can run a Job (Flux, Helm hooks, a plain kubectl pipeline): the same Job.
 *
 * Each question names one workload at one revision. The first question opens one ordinary Agent gateway
 * request (same rules, approvers, freezes, production guard and deploy lanes as every other deploy); later
 * questions read its answer. A new revision is a new question: one approval never covers the next rollout.
 * No I/O here.
 */

export const KUBERNETES_SOURCES = ["argocd", "argo-rollouts", "flagger", "job"] as const;
export type KubernetesSource = (typeof KUBERNETES_SOURCES)[number];

export const KUBERNETES_SOURCE_LABEL: Record<KubernetesSource, string> = {
  argocd: "Argo CD",
  "argo-rollouts": "Argo Rollouts",
  flagger: "Flagger",
  job: "Kubernetes Job",
};

export interface KubernetesWaiting {
  source: KubernetesSource;
  /** The cluster's name as the team calls it (not checked against anything). */
  cluster: string;
  namespace: string;
  /** Argo CD Application, Rollout or Canary name, or the workload. */
  name: string;
  /** What is being rolled out: a commit, image digest, chart version or Flagger checksum. */
  revision: string;
  /** Full or short commit, when known; lets V19 read the change. */
  commit: string | null;
  /** owner/name on GitHub, when known. */
  repository: string | null;
  environment: string | null;
  /** Flagger: "promotion" asks separately before the canary is promoted. Otherwise "rollout". */
  step: "rollout" | "promotion";
}

const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const DNS_SUBDOMAIN = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;
const CLUSTER = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,62})$/;
const REVISION = /^[A-Za-z0-9][A-Za-z0-9._:@/+-]{0,127}$/;
const COMMIT = /^[0-9a-f]{7,64}$/i;
const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const short = (v: unknown, max: number) => { const s = str(v); return s && s.length <= max ? s : null; };

type Parsed = { ok: true; value: KubernetesWaiting } | { ok: false; error: string };

function build(raw: Record<string, unknown>, source: KubernetesSource): Parsed {
  const cluster = str(raw.cluster);
  if (!CLUSTER.test(cluster)) return { ok: false, error: "invalid_cluster" };
  const namespace = str(raw.namespace);
  if (!DNS_LABEL.test(namespace)) return { ok: false, error: "invalid_namespace" };
  const name = str(raw.name);
  if (!DNS_SUBDOMAIN.test(name)) return { ok: false, error: "invalid_name" };
  const commitRaw = str(raw.commit);
  if (commitRaw && !COMMIT.test(commitRaw)) return { ok: false, error: "invalid_commit" };
  const commit = commitRaw ? commitRaw.toLowerCase() : null;
  // Without a revision one approval would cover every later rollout; refuse instead of guessing.
  const revision = str(raw.revision) || commit || "";
  if (!revision) return { ok: false, error: "revision_required" };
  if (!REVISION.test(revision)) return { ok: false, error: "invalid_revision" };
  const repositoryRaw = str(raw.repository).replace(/^github:/, "");
  if (repositoryRaw && !REPOSITORY.test(repositoryRaw)) return { ok: false, error: "invalid_repository" };
  const stepRaw = str(raw.step);
  if (stepRaw && stepRaw !== "rollout" && stepRaw !== "promotion") return { ok: false, error: "invalid_step" };
  return { ok: true, value: {
    source, cluster, namespace, name, revision, commit,
    repository: repositoryRaw || null,
    environment: short(raw.environment, 80),
    step: stepRaw === "promotion" ? "promotion" : "rollout",
  } };
}

/** Body the V19 gate Job sends: {source, cluster, namespace, name, revision?, commit?, repository?, environment?, step?}. */
export function parseKubernetesWaiting(raw: unknown): Parsed {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_body" };
  const b = raw as Record<string, unknown>;
  const source = str(b.source) || "job";
  if (!(KUBERNETES_SOURCES as readonly string[]).includes(source)) return { ok: false, error: "invalid_source" };
  return build(b, source as KubernetesSource);
}

/**
 * Flagger's webhook body: {name, namespace, phase, checksum?, metadata: {...}}. Flagger sends only what the
 * Canary's webhook `metadata` holds, so cluster, environment, commit and repository come from there.
 * The revision is metadata.revision, else metadata.commit, else Flagger's own checksum of the canary spec.
 */
export function parseFlaggerWebhook(raw: unknown): Parsed {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_body" };
  const b = raw as Record<string, unknown>;
  const meta = (b.metadata && typeof b.metadata === "object" && !Array.isArray(b.metadata) ? b.metadata : {}) as Record<string, unknown>;
  return build({
    cluster: meta.cluster, namespace: b.namespace, name: b.name,
    revision: str(meta.revision) || str(meta.commit) || str(b.checksum),
    commit: meta.commit, repository: meta.repository, environment: meta.environment, step: meta.step,
  }, "flagger");
}

/** Everything before the revision: the same workload in the same cluster. */
export const kubernetesWorkloadKey = (w: Pick<KubernetesWaiting, "cluster" | "namespace" | "name">) => `${w.cluster}/${w.namespace}/${w.name}`;

/** One question per workload, revision and step. The source is left out: Argo CD and Rollouts asking about the same revision share it. */
export const kubernetesExternalKey = (w: KubernetesWaiting) => `${kubernetesWorkloadKey(w)}@${w.revision}#${w.step}`;

export function kubernetesTarget(w: KubernetesWaiting): string {
  const where = `${w.cluster}/${w.namespace}/${w.name}`;
  const what = w.repository ? `${w.repository}@${(w.commit ?? w.revision).slice(0, 12)}` : w.revision.slice(0, 40);
  return `Kubernetes ${where} → ${what}`.slice(0, 300);
}

export function kubernetesSummary(w: KubernetesWaiting, environment: string): string {
  const who = KUBERNETES_SOURCE_LABEL[w.source];
  const step = w.step === "promotion" ? "promotion of the canary" : "rollout";
  return `${who} ${step} of ${w.namespace}/${w.name} in cluster ${w.cluster} to ${environment}, revision ${w.revision}${w.commit && w.commit !== w.revision ? ` (commit ${w.commit.slice(0, 12)})` : ""}. It waits inside the cluster until V19 decides.`;
}

export type KubernetesDecision = "waiting" | "approved" | "refused";

export interface KubernetesAnswer {
  decision: KubernetesDecision;
  /** Machine reason, e.g. awaiting_approval, rejected, kubernetes_review_stop, production_guard_holds. */
  reason: string;
  /** Plain sentence the Job prints and Flagger logs. */
  message: string;
  /** How long the asker should wait before asking again, when waiting. */
  retryAfterSeconds: number | null;
}

const WAIT_MESSAGE: Record<string, string> = {
  awaiting_approval: "Waiting for approval in V19.",
  deployment_freeze_active: "Approved, but the environment is frozen. It goes ahead when the freeze ends.",
  production_guard_holds: "Approved, but the production guard holds it until production is healthy.",
  deploy_slot_holds: "Approved, but this environment takes deploys only in a booked slot. It goes ahead when a slot that covers it opens.",
  lane_busy: "Approved, waiting for its turn: another deploy is running in this environment.",
};

/** What V19 tells the cluster, from the gate row and (while it waits) why. */
export function kubernetesAnswer(gate: { state: string; result: string | null; lastError: string | null }, waitReason: string | null, refusal: string | null = null): KubernetesAnswer {
  if (gate.state === "reported" && gate.result === "succeeded") return { decision: "approved", reason: "approved", message: "Approved in V19. Go ahead.", retryAfterSeconds: null };
  if (gate.state === "reported" || gate.state === "gave_up") {
    const reason = refusal ?? gate.lastError ?? "not_approved";
    return { decision: "refused", reason, message: `Not approved in V19 (${reason.replace(/_/g, " ")}). Stop this rollout.`, retryAfterSeconds: null };
  }
  const reason = waitReason ?? "awaiting_approval";
  return { decision: "waiting", reason, message: WAIT_MESSAGE[reason] ?? "Waiting for V19.", retryAfterSeconds: 15 };
}

/** Flagger moves on only on 200; anything else holds the canary (and counts as a failed check). */
export const flaggerStatus = (a: KubernetesAnswer) => (a.decision === "approved" ? 200 : a.decision === "waiting" ? 423 : 403);

/** V19 keeps a Kubernetes question open as long as other approval gates. */
export const KUBERNETES_GATE_LIFETIME_MS = 72 * 60 * 60 * 1000;
