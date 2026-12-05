/**
 * Guided "first deploy" with sample data (pure). Three short scenarios, each driven by the public
 * sandbox engine so the rules are exactly the ones the website sandbox shows:
 *
 *   two_person     Approved release: staging, request production, your own approval is refused,
 *                  a second person approves, checks and health check pass, receipt.
 *   bad_release    Bad release caught: an approved release fails its production health check and
 *                  V19 puts the previous version back on its own, receipt.
 *   change_freeze  Change freeze: the release manager freezes production, a request is refused
 *                  during the freeze, the freeze is lifted, approved release, receipt.
 *
 * The current step is worked out from the sandbox state only, so a page reload or an extra click
 * can never put the guide out of step with what actually happened.
 *
 * Workspace-kind rule: everything here is sample data that lives in the browser tab or the desktop
 * window. Nothing is deployed and no workspace record is created by this file.
 */

import { ACTORS, type SandboxAction, type SandboxRun, type SandboxState } from "../demo/sandbox/sandboxEngine";

export const TOUR_SERVICE = "payments-api";
export const TOUR_VERSION = "v2.4.0";
export const TOUR_PREVIOUS = "v2.3.0";

export type ScenarioId = "two_person" | "bad_release" | "change_freeze";

export interface Scenario {
  id: ScenarioId;
  title: string;
  /** One sentence: the risk this scenario shows V19 handling. */
  tagline: string;
  /** Number of steps the person walks through. */
  total: number;
  /** What production looks like at the end. */
  outcome: "deployed" | "rolled_back";
}

export const SCENARIOS: readonly Scenario[] = [
  { id: "two_person", title: "Approved release", tagline: "Production waits for a second person. Your own approval is refused.", total: 6, outcome: "deployed" },
  { id: "bad_release", title: "Bad release, caught", tagline: "A release fails its health check in production and the last good version comes back on its own.", total: 6, outcome: "rolled_back" },
  { id: "change_freeze", title: "Change freeze", tagline: "Quarter-end freeze: production refuses new releases until the release manager lifts it.", total: 7, outcome: "deployed" },
];

export const scenarioById = (id: ScenarioId): Scenario => SCENARIOS.find((x) => x.id === id)!;
export const isScenarioId = (v: unknown): v is ScenarioId => typeof v === "string" && SCENARIOS.some((x) => x.id === v);

export type TourStepId =
  | "freeze" | "staging" | "request" | "self_approve" | "second_person" | "arm_failure"
  | "blocked" | "lift_freeze" | "deploying" | "done" | "off_path";

export interface TourStep {
  id: TourStepId;
  /** 1-based position shown to the person. */
  number: number;
  /** Steps in this scenario. */
  total: number;
  title: string;
  detail: string;
  /** Label of the one button that moves the guide on; null while the sample is running or done. */
  action: string | null;
  /** True while a run is moving through checks, deploy and health. */
  running: boolean;
  /** Who presses the button: the guide switches to this person first. */
  actor: "alex" | "priya" | null;
}

/** Steps in the approved-release scenario (kept for callers that predate the other scenarios). */
export const TOUR_TOTAL = 6;

const ours = (r: SandboxRun) => r.serviceId === TOUR_SERVICE && r.version === TOUR_VERSION && r.kind === "deploy";
const stagingRun = (s: SandboxState) => s.runs.find((r) => ours(r) && r.env === "staging");
const productionRun = (s: SandboxState) => s.runs.find((r) => ours(r) && r.env === "production");
const happened = (s: SandboxState, kind: string, code?: string) => s.audit.some((a) => a.kind === kind && (code === undefined || a.code === code));

const PRIYA = ACTORS.priya.name;
const ALEX = ACTORS.alex.name;
const OFF_PATH = "Start the scenario again to walk the guided path.";

type Builder = (id: TourStepId, number: number, title: string, detail: string, action: string | null, actor?: "alex" | "priya" | null, running?: boolean) => TourStep;
const builder = (total: number): Builder => (id, number, title, detail, action, actor = null, running = false) => ({ id, number, total, title, detail, action, actor: action ? actor : null, running });

/** Staging step shared by every scenario. */
function stagingStep(s: SandboxState, step: Builder, number: number): TourStep | null {
  const staging = stagingRun(s);
  if (staging?.status === "running") return step("staging", number, "Deploying to staging", "Pre-deploy checks, deploy, health check. Staging is where a release proves itself before production.", null, null, true);
  if (staging && staging.status !== "succeeded") return step("off_path", number, "The sample left the guided path", OFF_PATH, null);
  if (!staging) return step("staging", number, `Deploy ${TOUR_VERSION} to staging`, `Sample service ${TOUR_SERVICE} runs ${TOUR_PREVIOUS} everywhere. Ship the new version to staging first; production only takes versions that passed there.`, `Deploy ${TOUR_VERSION} to staging`, "alex");
  return null;
}

function twoPerson(s: SandboxState): TourStep {
  const step = builder(6);
  const production = productionRun(s);
  if (production?.status === "succeeded") return step("done", 6, "Deployed, approved and recorded", `${TOUR_SERVICE} ${TOUR_VERSION} is in production. ${ALEX} asked, ${PRIYA} approved, and every step is in the receipt below.`, null);
  if (production && production.status !== "waiting_approval" && production.status !== "running") return step("off_path", 5, "The sample left the guided path", OFF_PATH, null);
  if (production?.status === "running") return step("deploying", 5, "Checks, deploy, health check", "The approved version runs its pre-deploy checks, deploys and passes a health check. A failed health check would put the previous version back automatically.", null, null, true);
  if (production?.status === "waiting_approval") {
    if (!happened(s, "refused", "self_approval")) return step("self_approve", 3, "Try to approve it yourself", `You are ${ALEX}, the engineer who asked. Production needs someone else's approval, so V19 refuses your own.`, "Approve my own request", "alex");
    return step("second_person", 4, `Approve as ${PRIYA}`, `Refused, as it should be. Now act as ${PRIYA}, the release manager, and approve the request.`, `Approve as ${PRIYA}`, "priya");
  }
  const staged = stagingStep(s, step, 1);
  if (staged) return staged;
  return step("request", 2, "Request production", `${TOUR_VERSION} passed in staging, so it may go to production. Production waits for a second person.`, "Request production", "alex");
}

function badRelease(s: SandboxState): TourStep {
  const step = builder(6);
  const production = productionRun(s);
  if (production?.status === "rolled_back") return step("done", 6, "Caught and rolled back", `The health check saw a 7.9% error rate against a 1% limit, so V19 put ${TOUR_PREVIOUS} back without anyone pressing a button. Production never stayed on the bad version.`, null);
  if (production?.status === "succeeded" || production?.status === "rejected") return step("off_path", 5, "The sample left the guided path", OFF_PATH, null);
  if (production?.status === "running") return step("deploying", 5, "The health check is watching", "Pre-deploy checks pass and the release goes out. Then the health check compares the error rate with its limit.", null, null, true);
  if (production?.status === "waiting_approval") {
    if (!s.breakNextHealthCheck && !happened(s, "failure_armed")) return step("arm_failure", 3, "Slip a bug past staging", "Real bugs often only show under production traffic. In this sample, make the next health check see a 7.9% error rate.", "Inject the failure", "alex");
    return step("second_person", 4, `Approve as ${PRIYA}`, `${PRIYA} approves; nothing looks wrong yet. Watch what happens when the release reaches production.`, `Approve as ${PRIYA}`, "priya");
  }
  const staged = stagingStep(s, step, 1);
  if (staged) return staged;
  return step("request", 2, "Request production", `${TOUR_VERSION} passed in staging. Ask for production; it waits for ${PRIYA}.`, "Request production", "alex");
}

function changeFreeze(s: SandboxState): TourStep {
  const step = builder(7);
  const production = productionRun(s);
  if (production?.status === "succeeded") return step("done", 7, "Shipped after the freeze, on the record", `The freeze held: production refused ${TOUR_VERSION} while it was on. Once ${PRIYA} lifted it, the release went out with her approval, and the receipt shows both.`, null);
  if (production && production.status !== "waiting_approval" && production.status !== "running") return step("off_path", 6, "The sample left the guided path", OFF_PATH, null);
  if (production?.status === "running") return step("deploying", 6, "Checks, deploy, health check", "The freeze is lifted and the release is approved, so it goes out.", null, null, true);
  if (production?.status === "waiting_approval") return step("second_person", 6, `Approve as ${PRIYA}`, `The freeze is over. ${PRIYA} approves the release.`, `Approve as ${PRIYA}`, "priya");
  if (!happened(s, "freeze_on")) return step("freeze", 1, "Freeze production for the quarter close", `It's the last week of the quarter. ${PRIYA}, the release manager, freezes production so nothing new ships during the close.`, `Freeze production as ${PRIYA}`, "priya");
  const staged = stagingStep(s, step, 2);
  if (staged) return staged;
  if (s.productionFrozen && !happened(s, "refused", "production_frozen")) return step("blocked", 3, "Try production during the freeze", `${TOUR_VERSION} passed staging, and staging stays open during a freeze. Ask for production and see what happens.`, "Request production", "alex");
  if (s.productionFrozen) return step("lift_freeze", 4, "Lift the freeze", `Refused and recorded. The close is done, so ${PRIYA} lifts the freeze.`, `Lift the freeze as ${PRIYA}`, "priya");
  return step("request", 5, "Request production again", "Production is open again. Ask for it; it still waits for a second person.", "Request production", "alex");
}

/** Where the guide is in a scenario, from what happened. */
export function tourStep(s: SandboxState, scenario: ScenarioId = "two_person"): TourStep {
  return scenario === "bad_release" ? badRelease(s) : scenario === "change_freeze" ? changeFreeze(s) : twoPerson(s);
}

/** The sandbox actions behind the step's one button (empty when there is nothing to press). */
export function tourActions(s: SandboxState, at: number, scenario: ScenarioId = "two_person"): SandboxAction[] {
  const step = tourStep(s, scenario);
  if (!step.action || !step.actor) return [];
  const as: SandboxAction[] = s.actingAs === step.actor ? [] : [{ type: "switch_actor", actor: step.actor, at }];
  const production = productionRun(s);
  switch (step.id) {
    case "staging": return [...as, { type: "deploy", serviceId: TOUR_SERVICE, version: TOUR_VERSION, env: "staging", at }];
    case "request":
    case "blocked": return [...as, { type: "deploy", serviceId: TOUR_SERVICE, version: TOUR_VERSION, env: "production", at }];
    case "self_approve":
    case "second_person": return production ? [...as, { type: "approve", runId: production.id, at }] : [];
    case "arm_failure": return [...as, { type: "set_break_health", on: true, at }];
    case "freeze": return [...as, { type: "set_freeze", on: true, at }];
    case "lift_freeze": return [...as, { type: "set_freeze", on: false, at }];
    default: return [];
  }
}

/** Seconds from the scenario's first recorded event to its last (done) or to now. */
export function elapsedSeconds(s: SandboxState, now: number, done: boolean): number {
  if (s.audit.length === 0) return 0;
  const times = s.audit.map((a) => a.at);
  const start = Math.min(...times);
  return Math.max(0, Math.floor(((done ? Math.max(...times) : now) - start) / 1000));
}

export const formatElapsed = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/* ──────────────────────────────────────────────────────────────────
   Receipt: the sample's audit trail as a hash chain.
   ────────────────────────────────────────────────────────────── */

export type Sha256Hex = (text: string) => Promise<string>;

export interface SampleReceiptEvent { seq: number; at: string; actor: string; kind: string; text: string; prevHash: string; hash: string }
export interface SampleReceipt {
  kind: "v19.sample_deploy_receipt";
  version: 2;
  sample: true;
  notice: string;
  scenario: ScenarioId;
  service: string;
  release: string;
  environment: "production";
  /** deployed: the release is running; rolled_back: it failed its health check and the previous version came back. */
  outcome: "deployed" | "rolled_back";
  runningVersion: string;
  requestedBy: string;
  approvedBy: string | null;
  events: SampleReceiptEvent[];
  headHash: string;
}

export const SAMPLE_NOTICE = "Sample data. Nothing was deployed and no system was changed. Real receipts are kept the same way for every governed deploy.";
const GENESIS = "0".repeat(64);

/** Canonical text that each event's hash covers (field order fixed). */
function canonical(e: Omit<SampleReceiptEvent, "hash">): string {
  return JSON.stringify([e.seq, e.at, e.actor, e.kind, e.text, e.prevHash]);
}

/** Builds the receipt once the scenario has finished; null before that. */
export async function buildSampleReceipt(s: SandboxState, sha256: Sha256Hex, scenario: ScenarioId = "two_person"): Promise<SampleReceipt | null> {
  if (tourStep(s, scenario).id !== "done") return null;
  const production = productionRun(s)!;
  const ordered = [...s.audit].sort((a, b) => a.seq - b.seq);
  const events: SampleReceiptEvent[] = [];
  let prevHash = GENESIS;
  for (const a of ordered) {
    const base = { seq: a.seq, at: new Date(a.at).toISOString(), actor: ACTORS[a.actor].name, kind: a.kind, text: a.text, prevHash };
    const hash = await sha256(canonical(base));
    events.push({ ...base, hash });
    prevHash = hash;
  }
  const outcome = production.status === "rolled_back" ? "rolled_back" : "deployed";
  return {
    kind: "v19.sample_deploy_receipt", version: 2, sample: true, notice: SAMPLE_NOTICE, scenario,
    service: TOUR_SERVICE, release: TOUR_VERSION, environment: "production", outcome,
    runningVersion: s.services.find((x) => x.id === TOUR_SERVICE)!.deployed.production.version,
    requestedBy: ACTORS[production.requestedBy].name, approvedBy: production.approvedBy ? ACTORS[production.approvedBy].name : null,
    events, headHash: prevHash,
  };
}

export type ReceiptCheck =
  | { ok: true; events: number }
  | { ok: false; reason: "empty" | "edited" | "broken_link" | "head_mismatch"; seq: number | null };

/** Recomputes the chain and says where it breaks. Any edited, removed or reordered event breaks it. */
export async function checkSampleReceipt(r: SampleReceipt, sha256: Sha256Hex): Promise<ReceiptCheck> {
  if (r.events.length === 0) return { ok: false, reason: "empty", seq: null };
  let prevHash = GENESIS;
  for (const e of r.events) {
    if (e.prevHash !== prevHash) return { ok: false, reason: "broken_link", seq: e.seq };
    if ((await sha256(canonical({ seq: e.seq, at: e.at, actor: e.actor, kind: e.kind, text: e.text, prevHash: e.prevHash }))) !== e.hash) return { ok: false, reason: "edited", seq: e.seq };
    prevHash = e.hash;
  }
  return prevHash === r.headHash ? { ok: true, events: r.events.length } : { ok: false, reason: "head_mismatch", seq: null };
}

export async function verifySampleReceipt(r: SampleReceipt, sha256: Sha256Hex): Promise<boolean> {
  return (await checkSampleReceipt(r, sha256)).ok;
}

/**
 * A copy of the receipt with one event quietly rewritten, the way someone covering their tracks
 * would: the approval is made to look like the engineer approved his own release (or, with no
 * approval, the first event's text changes). Only the event text and actor change; the stored
 * hashes stay, so verification must catch it.
 */
export function tamperedReceipt(r: SampleReceipt): { receipt: SampleReceipt; seq: number; change: string } {
  const target = r.events.find((e) => e.kind === "approved") ?? r.events[0]!;
  const forged = target.kind === "approved"
    ? { ...target, actor: ALEX, text: target.text.replace("Approved", "Approved (by the requester)") }
    : { ...target, text: `${target.text} (edited)` };
  const change = target.kind === "approved" ? `Event #${target.seq} now says ${ALEX} approved his own release.` : `Event #${target.seq} was reworded.`;
  return { receipt: { ...r, events: r.events.map((e) => (e.seq === target.seq ? forged : e)) }, seq: target.seq, change };
}

/* ──────────────────────────────────────────────────────────────────
   Evidence: what an auditor can check in the receipt.
   ────────────────────────────────────────────────────────────── */

export interface EvidenceRow {
  id: "separation_of_duties" | "approval" | "staging_first" | "freeze" | "rollback" | "tamper_evident";
  control: string;
  shown: boolean;
  /** Where it is in the receipt, by event number; or why this run does not show it. */
  evidence: string;
}

export const EVIDENCE_NOTE = "Change-management audits (SOX, SOC 2, ISO 27001 and similar) ask for evidence like this. It is sample evidence that shows how V19 records a change, not a certification.";

const nums = (events: SampleReceiptEvent[]) => events.map((e) => `#${e.seq}`).join(", ");

/** Pure: maps receipt events to the change-management controls they evidence. */
export function sampleEvidence(r: SampleReceipt): EvidenceRow[] {
  const by = (kind: string, includes?: string) => r.events.filter((e) => e.kind === kind && (includes === undefined || e.text.includes(includes)));
  const requested = by("deploy_requested", "production");
  const approved = by("approved");
  const selfRefused = r.events.filter((e) => e.kind === "refused" && e.text.includes("you can't approve it"));
  const stagingOk = by("deploy_succeeded", "in staging");
  const freezeOn = by("freeze_on");
  const freezeRefused = r.events.filter((e) => e.kind === "refused" && e.text.includes("frozen"));
  const rolled = by("auto_rollback");
  const sod = Boolean(r.approvedBy && r.approvedBy !== r.requestedBy);
  return [
    { id: "separation_of_duties", control: "Separation of duties", shown: sod, evidence: sod ? `Requested by ${r.requestedBy} (${nums(requested)}), approved by ${r.approvedBy} (${nums(approved)})${selfRefused.length ? `; the requester's own approval was refused (${nums(selfRefused)})` : ""}.` : "No second-person approval in this run." },
    { id: "approval", control: "Approval before production", shown: approved.length > 0 && requested.length > 0, evidence: approved.length ? `Production waited for approval (${nums(requested)}) and ran only after it (${nums(approved)}).` : "No approval in this run." },
    { id: "staging_first", control: "Tested before production", shown: stagingOk.length > 0, evidence: stagingOk.length ? `${r.release} passed checks and a health check in staging first (${nums(stagingOk)}).` : "No staging run in this receipt." },
    { id: "freeze", control: "Change freeze enforced", shown: freezeOn.length > 0 && freezeRefused.length > 0, evidence: freezeOn.length ? `Production was frozen (${nums(freezeOn)}) and a release was refused during it (${nums(freezeRefused)}).` : "Not part of this scenario. Try Change freeze." },
    { id: "rollback", control: "Automatic rollback", shown: rolled.length > 0, evidence: rolled.length ? `The failed health check put ${r.runningVersion} back with no one pressing a button (${nums(rolled)}).` : "Not part of this scenario. Try Bad release, caught." },
    { id: "tamper_evident", control: "Tamper-evident record", shown: true, evidence: `${r.events.length} events in a SHA-256 hash chain. Editing, removing or reordering any event breaks verification.` },
  ];
}

/** SHA-256 hex with the platform's Web Crypto (browsers, the desktop webview and Node 20+). */
export const webCryptoSha256: Sha256Hex = async (text) => {
  const bytes = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

export const HEAD_HASH = /^[0-9a-f]{64}$/;
