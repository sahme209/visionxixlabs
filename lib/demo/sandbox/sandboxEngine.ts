/**
 * Public demo sandbox engine (pure). A seeded, fake workspace that lives only in the
 * visitor's browser: deploy to staging, promote to production with a second person's
 * approval, watch a failed health check roll back automatically, roll back by hand,
 * and freeze production.
 *
 * Rules mirror the real product's gates in simplified form:
 *   - production only takes a version that succeeded in staging;
 *   - production waits for an approver who is not the requester (self-approval is refused);
 *   - a production freeze refuses new production deploys;
 *   - a failed health check puts the previous version back and records why.
 *
 * Pure: no I/O, no clock. Every action that records time carries `at` (ms).
 * Workspace-kind rule: this is sandbox-only data and never touches a real workspace.
 */

export type SandboxEnv = "staging" | "production";
export type ActorId = "alex" | "priya";
export type RunStatus = "waiting_approval" | "running" | "succeeded" | "rolled_back" | "rejected";
export type StepName = "checks" | "deploy" | "health";
export type StepState = "pending" | "running" | "passed" | "failed";
export type RefusalCode = "self_approval" | "production_frozen" | "not_in_staging" | "already_deployed" | "run_in_progress" | "nothing_to_roll_back" | "not_waiting";

export const ACTORS: Readonly<Record<ActorId, { name: string; role: string }>> = {
  alex: { name: "Alex Rivera", role: "Engineer" },
  priya: { name: "Priya Shah", role: "Release manager" },
};

export const STEP_LABEL: Readonly<Record<StepName, string>> = { checks: "Pre-deploy checks", deploy: "Deploy", health: "Health check" };
const STEP_ORDER: readonly StepName[] = ["checks", "deploy", "health"];

export const REFUSAL_TEXT: Readonly<Record<RefusalCode, string>> = {
  self_approval: "You requested this deploy, so you can't approve it. Switch to another person to approve.",
  production_frozen: "Production is frozen. Lift the freeze before deploying to production.",
  not_in_staging: "This version hasn't succeeded in staging yet. Deploy it to staging first.",
  already_deployed: "That version is already running there.",
  run_in_progress: "A deploy for this service and environment is already waiting or running.",
  nothing_to_roll_back: "There is no earlier good version to roll back to.",
  not_waiting: "This deploy is no longer waiting for approval.",
};

export interface Deployed { version: string; previous: string | null; healthy: boolean }
export interface SandboxService { id: string; name: string; versions: readonly string[]; deployed: Record<SandboxEnv, Deployed> }
export interface SandboxRun {
  id: string;
  serviceId: string;
  version: string;
  env: SandboxEnv;
  kind: "deploy" | "rollback";
  status: RunStatus;
  requestedBy: ActorId;
  approvedBy: ActorId | null;
  steps: Record<StepName, StepState>;
  note: string | null;
  at: number;
}
export type AuditKind = "deploy_requested" | "deploy_succeeded" | "approved" | "rejected" | "refused" | "auto_rollback" | "manual_rollback" | "freeze_on" | "freeze_off" | "failure_armed" | "failure_disarmed" | "actor_switched";
export interface AuditEntry { seq: number; at: number; actor: ActorId; kind: AuditKind; text: string; code?: RefusalCode }

export interface SandboxState {
  actingAs: ActorId;
  services: readonly SandboxService[];
  runs: readonly SandboxRun[];
  audit: readonly AuditEntry[];
  productionFrozen: boolean;
  /** When true, the next health check that runs fails. Disarms itself after use. */
  breakNextHealthCheck: boolean;
  nextId: number;
  /** Last refusal, shown to the visitor until their next action. */
  lastRefusal: RefusalCode | null;
}

export type SandboxAction =
  | { type: "deploy"; serviceId: string; version: string; env: SandboxEnv; at: number }
  | { type: "approve"; runId: string; at: number }
  | { type: "reject"; runId: string; at: number }
  | { type: "rollback"; serviceId: string; env: SandboxEnv; at: number }
  | { type: "tick"; at: number }
  | { type: "switch_actor"; actor: ActorId; at: number }
  | { type: "set_freeze"; on: boolean; at: number }
  | { type: "set_break_health"; on: boolean; at: number }
  | { type: "reset" };

export function seedState(): SandboxState {
  return {
    actingAs: "alex",
    services: [
      { id: "payments-api", name: "payments-api", versions: ["v2.3.0", "v2.4.0"], deployed: { staging: { version: "v2.3.0", previous: "v2.2.1", healthy: true }, production: { version: "v2.3.0", previous: "v2.2.1", healthy: true } } },
      { id: "checkout-web", name: "checkout-web", versions: ["v1.8.2", "v1.9.0"], deployed: { staging: { version: "v1.8.2", previous: "v1.8.1", healthy: true }, production: { version: "v1.8.2", previous: "v1.8.1", healthy: true } } },
      { id: "ledger-worker", name: "ledger-worker", versions: ["v0.12.0", "v0.13.0"], deployed: { staging: { version: "v0.12.0", previous: null, healthy: true }, production: { version: "v0.12.0", previous: null, healthy: true } } },
    ],
    runs: [],
    audit: [],
    productionFrozen: false,
    breakNextHealthCheck: false,
    nextId: 1,
    lastRefusal: null,
  };
}

const pendingSteps = (): Record<StepName, StepState> => ({ checks: "pending", deploy: "pending", health: "pending" });
const findService = (s: SandboxState, id: string) => s.services.find((x) => x.id === id);
const busy = (s: SandboxState, serviceId: string, env: SandboxEnv) =>
  s.runs.some((r) => r.serviceId === serviceId && r.env === env && (r.status === "waiting_approval" || r.status === "running"));
const envLabel = (env: SandboxEnv) => (env === "production" ? "production" : "staging");

function log(s: SandboxState, at: number, kind: AuditKind, text: string, code?: RefusalCode): SandboxState {
  const seq = (s.audit[0]?.seq ?? 0) + 1;
  return { ...s, audit: [{ seq, at, actor: s.actingAs, kind, text, ...(code ? { code } : {}) }, ...s.audit].slice(0, 60) };
}

function refuse(s: SandboxState, at: number, code: RefusalCode, what: string): SandboxState {
  return { ...log(s, at, "refused", `${what} refused: ${REFUSAL_TEXT[code]}`, code), lastRefusal: code };
}

/** Versions that finished successfully in staging (what production may take). */
export function stagingProven(s: SandboxState, serviceId: string): Set<string> {
  const svc = findService(s, serviceId);
  const proven = new Set<string>();
  if (svc?.deployed.staging.healthy) proven.add(svc.deployed.staging.version);
  for (const r of s.runs) if (r.serviceId === serviceId && r.env === "staging" && r.status === "succeeded") proven.add(r.version);
  return proven;
}

function updateService(s: SandboxState, id: string, fn: (svc: SandboxService) => SandboxService): SandboxState {
  return { ...s, services: s.services.map((x) => (x.id === id ? fn(x) : x)) };
}
function updateRun(s: SandboxState, id: string, fn: (r: SandboxRun) => SandboxRun): SandboxState {
  return { ...s, runs: s.runs.map((r) => (r.id === id ? fn(r) : r)) };
}

/** Advance one running run by one step. */
function advance(s: SandboxState, run: SandboxRun, at: number): SandboxState {
  const current = STEP_ORDER.find((n) => run.steps[n] === "running");
  if (!current) {
    const first = STEP_ORDER.find((n) => run.steps[n] === "pending");
    return first ? updateRun(s, run.id, (r) => ({ ...r, steps: { ...r.steps, [first]: "running" } })) : s;
  }
  if (current !== "health") {
    const nextStep = STEP_ORDER[STEP_ORDER.indexOf(current) + 1]!;
    return updateRun(s, run.id, (r) => ({ ...r, steps: { ...r.steps, [current]: "passed", [nextStep]: "running" } }));
  }
  const svc = findService(s, run.serviceId)!;
  const target = `${svc.name} ${run.version} in ${envLabel(run.env)}`;
  if (s.breakNextHealthCheck && run.kind === "deploy") {
    const back = svc.deployed[run.env].version;
    let next = updateRun(s, run.id, (r) => ({ ...r, status: "rolled_back", steps: { ...r.steps, health: "failed" }, note: `Health check failed: error rate 7.9% against a 1% limit. ${back} was put back.` }));
    next = { ...next, breakNextHealthCheck: false };
    return log(next, at, "auto_rollback", `Health check failed for ${target} (error rate 7.9%, limit 1%). Rolled back automatically to ${back}.`);
  }
  let next = updateRun(s, run.id, (r) => ({ ...r, status: "succeeded", steps: { ...r.steps, health: "passed" } }));
  next = updateService(next, run.serviceId, (x) => {
    // After a rollback there is no further known-good version to step back to.
    const previous = run.kind === "rollback" ? null : x.deployed[run.env].version;
    return { ...x, deployed: { ...x.deployed, [run.env]: { version: run.version, previous, healthy: true } } };
  });
  return log(next, at, run.kind === "rollback" ? "manual_rollback" : "deploy_succeeded", run.kind === "rollback" ? `Rolled back ${svc.name} in ${envLabel(run.env)} to ${run.version}.` : `Deployed ${target}. Health check passed.`);
}

export function sandboxReducer(state: SandboxState, action: SandboxAction): SandboxState {
  if (action.type === "reset") return seedState();
  if (action.type === "tick") {
    let s = state;
    for (const r of state.runs) if (r.status === "running") s = advance(s, s.runs.find((x) => x.id === r.id)!, action.at);
    return s;
  }
  const s: SandboxState = { ...state, lastRefusal: null };
  switch (action.type) {
    case "switch_actor":
      if (action.actor === s.actingAs) return s;
      return log({ ...s, actingAs: action.actor }, action.at, "actor_switched", `Now acting as ${ACTORS[action.actor].name} (${ACTORS[action.actor].role}).`);
    case "set_freeze":
      if (action.on === s.productionFrozen) return s;
      return log({ ...s, productionFrozen: action.on }, action.at, action.on ? "freeze_on" : "freeze_off", action.on ? "Froze production. New production deploys are refused." : "Lifted the production freeze.");
    case "set_break_health":
      if (action.on === s.breakNextHealthCheck) return s;
      return log({ ...s, breakNextHealthCheck: action.on }, action.at, action.on ? "failure_armed" : "failure_disarmed", action.on ? "Set the next health check to fail (sandbox only)." : "The next health check will pass again.");
    case "deploy": {
      const svc = findService(s, action.serviceId);
      if (!svc || !svc.versions.includes(action.version)) return s;
      const what = `Deploy of ${svc.name} ${action.version} to ${envLabel(action.env)}`;
      if (svc.deployed[action.env].version === action.version) return refuse(s, action.at, "already_deployed", what);
      if (busy(s, svc.id, action.env)) return refuse(s, action.at, "run_in_progress", what);
      if (action.env === "production") {
        if (s.productionFrozen) return refuse(s, action.at, "production_frozen", what);
        if (!stagingProven(s, svc.id).has(action.version)) return refuse(s, action.at, "not_in_staging", what);
      }
      const run: SandboxRun = {
        id: `run-${s.nextId}`, serviceId: svc.id, version: action.version, env: action.env, kind: "deploy",
        status: action.env === "production" ? "waiting_approval" : "running", requestedBy: s.actingAs, approvedBy: null,
        steps: pendingSteps(), note: action.env === "production" ? "Waiting for a second person to approve." : null, at: action.at,
      };
      return log({ ...s, runs: [run, ...s.runs].slice(0, 30), nextId: s.nextId + 1 }, action.at, "deploy_requested", `Requested ${svc.name} ${action.version} to ${envLabel(action.env)}${action.env === "production" ? "; waiting for approval" : ""}.`);
    }
    case "approve":
    case "reject": {
      const run = s.runs.find((r) => r.id === action.runId);
      if (!run) return s;
      const svc = findService(s, run.serviceId)!;
      const what = `${action.type === "approve" ? "Approval" : "Rejection"} of ${svc.name} ${run.version}`;
      if (run.status !== "waiting_approval") return refuse(s, action.at, "not_waiting", what);
      if (action.type === "approve" && run.requestedBy === s.actingAs) return refuse(s, action.at, "self_approval", what);
      if (action.type === "approve" && s.productionFrozen && run.env === "production") return refuse(s, action.at, "production_frozen", what);
      const next = updateRun(s, run.id, (r) => action.type === "approve"
        ? { ...r, status: "running", approvedBy: s.actingAs, note: `Approved by ${ACTORS[s.actingAs].name}.` }
        : { ...r, status: "rejected", note: `Rejected by ${ACTORS[s.actingAs].name}.` });
      return log(next, action.at, action.type === "approve" ? "approved" : "rejected", `${action.type === "approve" ? "Approved" : "Rejected"} ${svc.name} ${run.version} to ${envLabel(run.env)} (requested by ${ACTORS[run.requestedBy].name}).`);
    }
    case "rollback": {
      const svc = findService(s, action.serviceId);
      if (!svc) return s;
      const cur = svc.deployed[action.env];
      const what = `Rollback of ${svc.name} in ${envLabel(action.env)}`;
      if (!cur.previous) return refuse(s, action.at, "nothing_to_roll_back", what);
      if (busy(s, svc.id, action.env)) return refuse(s, action.at, "run_in_progress", what);
      // Rolling back to the last known-good version is allowed during a freeze and without approval.
      const run: SandboxRun = {
        id: `run-${s.nextId}`, serviceId: svc.id, version: cur.previous, env: action.env, kind: "rollback", status: "running",
        requestedBy: s.actingAs, approvedBy: null, steps: { checks: "passed", deploy: "pending", health: "pending" },
        note: `Rolling back from ${cur.version} to the last good version.`, at: action.at,
      };
      return log({ ...s, runs: [run, ...s.runs].slice(0, 30), nextId: s.nextId + 1 }, action.at, "deploy_requested", `Started a rollback of ${svc.name} in ${envLabel(action.env)} from ${cur.version} to ${cur.previous}.`);
    }
  }
}

/** True while any run still needs the clock to move. */
export function hasActiveRuns(s: SandboxState): boolean {
  return s.runs.some((r) => r.status === "running");
}

/** Guided "try this" checklist, derived only from what happened. */
export const TRY_THIS = [
  { id: "staging", text: "Deploy a new version to staging" },
  { id: "self_approval", text: "Request production, then try to approve it yourself" },
  { id: "approved", text: "Switch to Priya and approve it" },
  { id: "auto_rollback", text: "Arm a failing health check and watch the automatic rollback" },
  { id: "manual_rollback", text: "Roll a service back by hand" },
  { id: "frozen", text: "Freeze production and try to deploy" },
] as const;
export type TryThisId = (typeof TRY_THIS)[number]["id"];

export function progress(s: SandboxState): Record<TryThisId, boolean> {
  const has = (k: AuditKind, code?: RefusalCode) => s.audit.some((a) => a.kind === k && (!code || a.code === code));
  return {
    staging: s.runs.some((r) => r.env === "staging" && r.kind === "deploy" && r.status === "succeeded"),
    self_approval: has("refused", "self_approval"),
    approved: has("approved"),
    auto_rollback: has("auto_rollback"),
    manual_rollback: has("manual_rollback"),
    frozen: has("refused", "production_frozen"),
  };
}

/** Parse a stored state; anything unexpected starts fresh, so a bad value can never break the page. */
export function restoreState(raw: string | null): SandboxState {
  if (!raw) return seedState();
  try {
    const v = JSON.parse(raw) as Partial<SandboxState>;
    const seed = seedState();
    if (!v || (v.actingAs !== "alex" && v.actingAs !== "priya") || !Array.isArray(v.services) || v.services.length !== seed.services.length || !Array.isArray(v.runs) || !Array.isArray(v.audit) || typeof v.nextId !== "number") return seed;
    if (!v.services.every((svc, i) => svc && svc.id === seed.services[i]!.id && svc.deployed?.staging && svc.deployed?.production)) return seed;
    return { ...seed, ...v, lastRefusal: null } as SandboxState;
  } catch {
    return seedState();
  }
}
