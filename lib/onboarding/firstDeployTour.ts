/**
 * Guided "first deploy" with sample data (pure). A two-minute walk through one governed
 * production deploy, driven by the public sandbox engine so the rules are the same ones the
 * website sandbox shows:
 *
 *   1. deploy payments-api v2.4.0 to staging;
 *   2. request production (it waits for approval);
 *   3. try to approve your own request (refused: separation of duties);
 *   4. approve as a second person (Priya, the sample release manager);
 *   5. watch checks, deploy and health check run;
 *   6. read the hash-chained receipt of what happened.
 *
 * The current step is worked out from the sandbox state only, so a page reload or an extra
 * click can never put the guide out of step with what actually happened.
 *
 * Workspace-kind rule: everything here is sample data that lives in the browser tab or the
 * desktop window. Nothing is deployed and no workspace record is created by this file.
 */

import { ACTORS, type SandboxAction, type SandboxRun, type SandboxState } from "../demo/sandbox/sandboxEngine";

export const TOUR_SERVICE = "payments-api";
export const TOUR_VERSION = "v2.4.0";
export const TOUR_PREVIOUS = "v2.3.0";

export type TourStepId = "staging" | "request" | "self_approve" | "second_person" | "deploying" | "done" | "off_path";

export interface TourStep {
  id: TourStepId;
  /** 1-based position shown to the person (1 to 6). */
  number: number;
  title: string;
  detail: string;
  /** Label of the one button that moves the guide on; null while the sample is running or done. */
  action: string | null;
  /** True while a run is moving through checks, deploy and health. */
  running: boolean;
}

export const TOUR_TOTAL = 6;

const ours = (r: SandboxRun) => r.serviceId === TOUR_SERVICE && r.version === TOUR_VERSION && r.kind === "deploy";
const stagingRun = (s: SandboxState) => s.runs.find((r) => ours(r) && r.env === "staging");
const productionRun = (s: SandboxState) => s.runs.find((r) => ours(r) && r.env === "production");

/** Where the guide is, from what happened. */
export function tourStep(s: SandboxState): TourStep {
  const staging = stagingRun(s);
  const production = productionRun(s);
  const triedSelf = s.audit.some((a) => a.kind === "refused" && a.code === "self_approval");

  if (production?.status === "succeeded") {
    return { id: "done", number: 6, title: "Deployed, approved and recorded", detail: `${TOUR_SERVICE} ${TOUR_VERSION} is in production. ${ACTORS.alex.name} asked, ${ACTORS.priya.name} approved, and every step is in the receipt below.`, action: null, running: false };
  }
  if (production && (production.status === "rolled_back" || production.status === "rejected")) {
    return { id: "off_path", number: 5, title: "The sample left the guided path", detail: "Start the sample again to walk through the approved deploy.", action: null, running: false };
  }
  if (production?.status === "running") {
    return { id: "deploying", number: 5, title: "Checks, deploy, health check", detail: "The approved version runs its pre-deploy checks, deploys and passes a health check. A failed health check would put the previous version back automatically.", action: null, running: true };
  }
  if (production?.status === "waiting_approval") {
    if (!triedSelf) {
      return { id: "self_approve", number: 3, title: "Try to approve it yourself", detail: `You are ${ACTORS.alex.name}, the engineer who asked. Production needs someone else's approval, so V19 refuses your own.`, action: "Approve my own request", running: false };
    }
    return { id: "second_person", number: 4, title: `Approve as ${ACTORS.priya.name}`, detail: `Refused, as it should be. Now act as ${ACTORS.priya.name}, the release manager, and approve the request.`, action: `Approve as ${ACTORS.priya.name}`, running: false };
  }
  if (staging?.status === "succeeded") {
    return { id: "request", number: 2, title: "Request production", detail: `${TOUR_VERSION} passed in staging, so it may go to production. Production waits for a second person.`, action: "Request production", running: false };
  }
  if (staging?.status === "running") {
    return { id: "staging", number: 1, title: "Deploying to staging", detail: "Pre-deploy checks, deploy, health check.", action: null, running: true };
  }
  if (staging) {
    return { id: "off_path", number: 1, title: "The sample left the guided path", detail: "Start the sample again to walk through the approved deploy.", action: null, running: false };
  }
  return { id: "staging", number: 1, title: `Deploy ${TOUR_VERSION} to staging`, detail: `Sample service ${TOUR_SERVICE} runs ${TOUR_PREVIOUS} everywhere. Ship the new version to staging first.`, action: `Deploy ${TOUR_VERSION} to staging`, running: false };
}

/** The sandbox actions behind the step's one button (empty when there is nothing to press). */
export function tourActions(s: SandboxState, at: number): SandboxAction[] {
  const step = tourStep(s);
  const production = productionRun(s);
  switch (step.id) {
    case "staging":
      return step.running ? [] : [...asAlex(s, at), { type: "deploy", serviceId: TOUR_SERVICE, version: TOUR_VERSION, env: "staging", at }];
    case "request":
      return [...asAlex(s, at), { type: "deploy", serviceId: TOUR_SERVICE, version: TOUR_VERSION, env: "production", at }];
    case "self_approve":
      return production ? [...asAlex(s, at), { type: "approve", runId: production.id, at }] : [];
    case "second_person":
      return production ? [{ type: "switch_actor", actor: "priya", at }, { type: "approve", runId: production.id, at }] : [];
    default:
      return [];
  }
}

function asAlex(s: SandboxState, at: number): SandboxAction[] {
  return s.actingAs === "alex" ? [] : [{ type: "switch_actor", actor: "alex", at }];
}

/* ──────────────────────────────────────────────────────────────────
   Receipt: the sample's audit trail as a hash chain.
   ────────────────────────────────────────────────────────────── */

export type Sha256Hex = (text: string) => Promise<string>;

export interface SampleReceiptEvent { seq: number; at: string; actor: string; kind: string; text: string; prevHash: string; hash: string }
export interface SampleReceipt {
  kind: "v19.sample_deploy_receipt";
  version: 1;
  sample: true;
  notice: string;
  service: string;
  release: string;
  environment: "production";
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

/** Builds the receipt once the production run has succeeded; null before that. */
export async function buildSampleReceipt(s: SandboxState, sha256: Sha256Hex): Promise<SampleReceipt | null> {
  const production = productionRun(s);
  if (!production || production.status !== "succeeded") return null;
  const ordered = [...s.audit].sort((a, b) => a.seq - b.seq);
  const events: SampleReceiptEvent[] = [];
  let prevHash = GENESIS;
  for (const a of ordered) {
    const base = { seq: a.seq, at: new Date(a.at).toISOString(), actor: ACTORS[a.actor].name, kind: a.kind, text: a.text, prevHash };
    const hash = await sha256(canonical(base));
    events.push({ ...base, hash });
    prevHash = hash;
  }
  return {
    kind: "v19.sample_deploy_receipt", version: 1, sample: true, notice: SAMPLE_NOTICE,
    service: TOUR_SERVICE, release: TOUR_VERSION, environment: "production",
    requestedBy: ACTORS[production.requestedBy].name, approvedBy: production.approvedBy ? ACTORS[production.approvedBy].name : null,
    events, headHash: prevHash,
  };
}

/** Recomputes the chain. Any edited, removed or reordered event breaks it. */
export async function verifySampleReceipt(r: SampleReceipt, sha256: Sha256Hex): Promise<boolean> {
  let prevHash = GENESIS;
  for (const e of r.events) {
    if (e.prevHash !== prevHash) return false;
    if ((await sha256(canonical({ seq: e.seq, at: e.at, actor: e.actor, kind: e.kind, text: e.text, prevHash: e.prevHash }))) !== e.hash) return false;
    prevHash = e.hash;
  }
  return r.events.length > 0 && prevHash === r.headHash;
}

/** SHA-256 hex with the platform's Web Crypto (browsers, the desktop webview and Node 20+). */
export const webCryptoSha256: Sha256Hex = async (text) => {
  const bytes = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

export const HEAD_HASH = /^[0-9a-f]{64}$/;
