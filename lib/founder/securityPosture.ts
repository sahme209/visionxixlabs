/**
 * Security checks for the founder (pure): the daily compliance control checks, the hourly audit
 * sealing job and whether the two signing and encryption keys are set. Only recorded results are
 * reported; a check that has not run recently is called stale, never assumed to pass.
 */
import type { AttentionItem } from "./operations";

export interface ControlRun { controlId: string; status: string; detail: string; checkedAt: string }
/** Seal facts across workspaces. `workspacesBehind`: workspaces with audit events older than 3 hours that no seal covers yet. */
export interface SealStats { lastSealAt: string | null; lastSealSigned: boolean | null; seals7: number; unsigned7: number; workspacesBehind: number }
export interface SecurityInput { controls: ControlRun[]; titles: Record<string, string>; seals: SealStats; keys: { fieldEncryption: boolean; auditSigning: boolean } }

export type CheckState = "pass" | "fail" | "error" | "stale";
export interface ControlState { controlId: string; title: string; state: CheckState; detail: string; checkedAt: string }
export interface SecurityPosture {
  controls: ControlState[];
  sealing: { state: "ok" | "behind" | "idle" | "unsigned"; lastSealAt: string | null; seals7: number; unsigned7: number; workspacesBehind: number };
  keys: { fieldEncryption: boolean; auditSigning: boolean };
}

const HOUR = 3_600_000;
/** Control checks run daily; allow one missed run before calling a result stale. */
const CONTROL_STALE_HOURS = 36;

export function securityPosture(input: SecurityInput, now: Date): SecurityPosture {
  const latest = new Map<string, ControlRun>();
  for (const r of input.controls) {
    const prev = latest.get(r.controlId);
    if (!prev || Date.parse(r.checkedAt) > Date.parse(prev.checkedAt)) latest.set(r.controlId, r);
  }
  const controls = [...latest.values()].map((r): ControlState => {
    const stale = now.getTime() - Date.parse(r.checkedAt) > CONTROL_STALE_HOURS * HOUR;
    const state: CheckState = stale ? "stale" : r.status === "pass" || r.status === "fail" ? r.status : "error";
    return { controlId: r.controlId, title: input.titles[r.controlId] ?? r.controlId, state, detail: r.detail.slice(0, 300), checkedAt: r.checkedAt };
  }).sort((a, b) => rank(a.state) - rank(b.state) || a.title.localeCompare(b.title));

  const s = input.seals;
  // Judge signing by the newest seal: older unsigned seals from before the key was set are history, not a live problem.
  const state = s.lastSealSigned === false ? "unsigned" : s.workspacesBehind > 0 ? "behind" : s.lastSealAt ? "ok" : "idle";
  return { controls, sealing: { state, lastSealAt: s.lastSealAt, seals7: s.seals7, unsigned7: s.unsigned7, workspacesBehind: s.workspacesBehind }, keys: input.keys };
}

const rank = (s: CheckState) => ({ fail: 0, error: 1, stale: 2, pass: 3 })[s];

/** Items for Needs attention. Failures first; nothing is added when every check passes. */
export function securityAttention(p: SecurityPosture): AttentionItem[] {
  const out: AttentionItem[] = [];
  for (const c of p.controls) {
    if (c.state === "fail") out.push({ tone: "failure", area: "security", text: `Security check failing: ${c.title}.`, href: "#security-checks" });
    else if (c.state === "error") out.push({ tone: "attention", area: "security", text: `Security check could not run: ${c.title}.`, href: "#security-checks" });
    else if (c.state === "stale") out.push({ tone: "attention", area: "security", text: `Security check has not run for over a day: ${c.title}.`, href: "#security-checks" });
  }
  if (p.sealing.state === "unsigned") out.push({ tone: "failure", area: "security", text: "The newest audit seal has no signature. Check AUDIT_SIGNING_KEY in the hosting settings.", href: "#security-checks" });
  if (p.sealing.state === "behind") out.push({ tone: "attention", area: "security", text: `Audit sealing is behind: ${p.sealing.workspacesBehind === 1 ? "1 workspace has" : `${p.sealing.workspacesBehind} workspaces have`} activity older than 3 hours that is not sealed yet.`, href: "#security-checks" });
  if (!p.keys.fieldEncryption) out.push({ tone: "failure", area: "security", text: "FIELD_ENCRYPTION_KEY is not set, so stored customer fields are not encrypted with it.", href: "#security-checks" });
  return out;
}
