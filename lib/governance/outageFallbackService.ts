import "server-only";
import { randomBytes } from "node:crypto";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { changeRecordSigner } from "@/lib/integrations/forgejo/changeRecordSigning";
import type { GatewayCaller } from "@/lib/agentGateway/gatewayService";
import {
  EMERGENCY_REVIEWED, EMERGENCY_UNREVIEWED, MIN_REVIEW_NOTE, OUTAGE_FALLBACK_DECISION,
  buildFallbackRuleText, emergencyDigest, parseEmergencyReport, parseFallbackRuleInput, ruleSha256, signedFallbackRuleFile, verifyFallbackRule,
  type OutageFallbackRule,
} from "./outageFallback";

/**
 * IO boundary for outage fallback rules and the emergency changes made under them (see ./outageFallback.ts).
 * Rules live in the audit log (issued / revoked events), so the record of who turned the fallback on, for
 * what, and when, is the same record auditors read. Only owners issue or revoke rules; owners and admins
 * review emergency changes afterwards.
 */

const ISSUED = "governance.outage_fallback_issued";
const REVOKED = "governance.outage_fallback_revoked";

/** True when the audit row was written. Rules exist only as audit rows, so issuing and revoking check it. */
async function audit(organizationId: string, kind: string, subjectKind: string, subjectId: string, summary: string, actorUserId: string | null, detailJson?: unknown, outcome: "ok" | "rejected" = "ok"): Promise<boolean> {
  try { return await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind, subjectId, summary, actorUserId, outcome, ...(detailJson ? { detailJson } : {}) }); } catch { return false; }
}

function signer() { return changeRecordSigner(process.env.AUDIT_SIGNING_KEY); }

async function isOwner(organizationId: string, userId: string): Promise<boolean> {
  const m = await prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId, organizationId } }, select: { role: true, acceptedAt: true } }).catch(() => null);
  return Boolean(m?.acceptedAt && m.role === "owner");
}

export interface FallbackRuleView { ruleId: string; repositories: string[]; environments: string[]; waitMinutes: number; issuedAt: string; expiresAt: string; issuedBy: string; sha256: string; state: "active" | "expired" | "revoked"; revokedAt: string | null }

/** Rules issued for this workspace, newest first, with the key the gate must trust. */
export async function listFallbackRules(organizationId: string, now = new Date()): Promise<{ ok: true; rules: FallbackRuleView[]; trustedKey: string | null; awaitingReview: number } | { ok: false; error: "unavailable" }> {
  try {
    const [issued, revoked, awaitingReview] = await Promise.all([
      prisma.auditEvent.findMany({ where: { organizationId, kind: ISSUED }, orderBy: { createdAt: "desc" }, take: 100, select: { subjectId: true, detailJson: true } }),
      prisma.auditEvent.findMany({ where: { organizationId, kind: REVOKED }, take: 500, select: { subjectId: true, createdAt: true } }),
      prisma.agentGatewayRequest.count({ where: { organizationId, status: EMERGENCY_UNREVIEWED } }),
    ]);
    const revokedAt = new Map(revoked.map((r) => [r.subjectId, r.createdAt]));
    const rules: FallbackRuleView[] = [];
    for (const row of issued) {
      const d = row.detailJson as { rule?: OutageFallbackRule; sha256?: string } | null;
      const r = d?.rule;
      if (!r || typeof r !== "object") continue;
      const rev = revokedAt.get(row.subjectId) ?? null;
      rules.push({ ruleId: r.ruleId, repositories: r.repositories, environments: r.environments, waitMinutes: r.waitMinutes, issuedAt: r.issuedAt, expiresAt: r.expiresAt, issuedBy: r.issuedBy, sha256: d?.sha256 ?? "", state: rev ? "revoked" : Date.parse(r.expiresAt) <= now.getTime() ? "expired" : "active", revokedAt: rev ? rev.toISOString() : null });
    }
    return { ok: true, rules, trustedKey: signer()?.publicKey ?? null, awaitingReview };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

export type IssueResult =
  | { ok: true; ruleId: string; signedRule: string; trustedKey: string; expiresAt: string }
  | { ok: false; error: string; status: number };

/** An owner turns the fallback on for some repositories and environments. Returns the two values to store as CI secrets. */
export async function issueFallbackRule(input: { organizationId: string; userId: string; userEmail: string | null; body: unknown }, now = new Date()): Promise<IssueResult> {
  if (!(await isOwner(input.organizationId, input.userId))) return { ok: false, error: "owner_required", status: 403 };
  const parsed = parseFallbackRuleInput(input.body);
  if (!parsed.ok) return { ok: false, error: parsed.error, status: 400 };
  const s = signer();
  if (!s) return { ok: false, error: "signing_unavailable", status: 503 };
  const ruleId = `ofr_${randomBytes(12).toString("hex")}`;
  const ruleText = buildFallbackRuleText({ ...parsed.value, ruleId, organizationId: input.organizationId, issuedBy: input.userEmail ?? input.userId, now });
  const signedRule = signedFallbackRuleFile(ruleText, { alg: "Ed25519", keyId: s.keyId, publicKey: s.publicKey, value: s.sign(ruleText) });
  const rule = JSON.parse(ruleText) as OutageFallbackRule;
  const sha256 = ruleSha256(ruleText);
  // The rule is handed out only once its audit record exists, so every rule in CI can be listed and revoked.
  const recorded = await audit(input.organizationId, ISSUED, "policy", ruleId, `Turned on the outage fallback for ${rule.environments.join(", ")} in ${rule.repositories.join(", ")}: if V19 can't be reached for ${rule.waitMinutes} minutes, a protected release may go ahead and is recorded as an emergency change. Valid until ${rule.expiresAt.slice(0, 10)}.`, input.userId, { rule, sha256, keyId: s.keyId });
  if (!recorded) return { ok: false, error: "audit_unavailable", status: 503 };
  return { ok: true, ruleId, signedRule, trustedKey: s.publicKey, expiresAt: rule.expiresAt };
}

export async function revokeFallbackRule(input: { organizationId: string; userId: string; ruleId: unknown }): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  if (!(await isOwner(input.organizationId, input.userId))) return { ok: false, error: "owner_required", status: 403 };
  if (typeof input.ruleId !== "string" || !/^ofr_[a-f0-9]{24}$/.test(input.ruleId)) return { ok: false, error: "invalid_rule", status: 400 };
  const issued = await prisma.auditEvent.findFirst({ where: { organizationId: input.organizationId, kind: ISSUED, subjectId: input.ruleId }, select: { id: true } }).catch(() => null);
  if (!issued) return { ok: false, error: "not_found", status: 404 };
  const already = await prisma.auditEvent.findFirst({ where: { organizationId: input.organizationId, kind: REVOKED, subjectId: input.ruleId }, select: { id: true } }).catch(() => null);
  if (already) return { ok: true };
  const recorded = await audit(input.organizationId, REVOKED, "policy", input.ruleId, `Revoked outage fallback rule ${input.ruleId}. Remove the V19_OUTAGE_FALLBACK secret too: a rule still in CI works while V19 is down, and any use is flagged as made after revocation.`, input.userId);
  return recorded ? { ok: true } : { ok: false, error: "audit_unavailable", status: 503 };
}

export type EmergencyResult = { ok: true; id: string; duplicate: boolean; flags: string[] } | { ok: false; error: string; status: number; field?: string };

/**
 * The gate reports a release it let through under the fallback rule, once V19 answers again. The rule is
 * checked against V19's own key and this workspace; the release becomes an emergency change awaiting review.
 */
export async function recordEmergencyChange(caller: GatewayCaller, raw: unknown, now = new Date()): Promise<EmergencyResult> {
  const parsed = parseEmergencyReport(raw);
  if (!parsed.ok) return { ok: false, error: parsed.error, status: 400, field: parsed.field };
  const r = parsed.value;
  const s = signer();
  if (!s) return { ok: false, error: "signing_unavailable", status: 503 };
  // The rule must be one V19 issued to this workspace, for this repository and environment, valid when the gate used it.
  const verdict = verifyFallbackRule(r.rule, { trustedPublicKey: s.publicKey, repository: r.repository, environment: r.environment, now: new Date(r.allowedAt), organizationId: caller.organizationId });
  if (!verdict.usable) {
    await audit(caller.organizationId, "governance.emergency_change_refused", "agent_gateway_request", r.runUrl.slice(-64), `Refused an emergency-change report for ${r.repository} (${r.environment}): the fallback rule it used is ${verdict.reason.replace(/_/g, " ")}. Investigate this run: ${r.runUrl}`, null, { report: { ...r, rule: undefined }, reason: verdict.reason }, "rejected");
    return { ok: false, error: `rule_${verdict.reason}`, status: 422 };
  }
  const flags: string[] = [];
  const revoked = await prisma.auditEvent.findFirst({ where: { organizationId: caller.organizationId, kind: REVOKED, subjectId: verdict.rule.ruleId }, select: { createdAt: true } }).catch(() => null);
  if (revoked && revoked.createdAt.getTime() <= Date.parse(r.allowedAt)) flags.push("used_after_revocation");
  if (Date.parse(r.allowedAt) - Date.parse(r.unreachableSince) < verdict.rule.waitMinutes * 60_000) flags.push("waited_less_than_rule");
  if (Date.parse(r.allowedAt) > now.getTime() + 5 * 60_000) flags.push("allowed_in_future");

  const actionDigest = emergencyDigest(caller.organizationId, r);
  const existing = await prisma.agentGatewayRequest.findFirst({ where: { organizationId: caller.organizationId, actionDigest, policyDecision: OUTAGE_FALLBACK_DECISION }, select: { id: true, outcome: true } });
  if (existing) {
    // A later report may add the outcome; nothing else changes.
    if (!existing.outcome && r.outcome) await prisma.agentGatewayRequest.updateMany({ where: { id: existing.id, outcome: null }, data: { outcome: r.outcome, outcomeDetail: r.detail, outcomeAt: now } });
    return { ok: true, id: existing.id, duplicate: true, flags };
  }
  const minutes = Math.round((Date.parse(r.allowedAt) - Date.parse(r.unreachableSince)) / 60_000);
  const summary = `Emergency change under the outage fallback rule: ${r.job} ran on ${r.environment} without a V19 decision because V19 could not be reached for ${minutes} minutes (last error: ${r.lastError || "no response"}). Commit ${r.commit.slice(0, 12)} on ${r.ref || "unknown ref"}, started by ${r.actor || "unknown"}. Run: ${r.runUrl}. Rule ${verdict.rule.ruleId} (sha256 ${verdict.sha256.slice(0, 16)}).${flags.length ? ` Flags: ${flags.join(", ")}.` : ""} An owner or admin must review it.`;
  const reasons = [`V19 unreachable from ${r.unreachableSince} to at least ${r.allowedAt}`, `Outage fallback rule ${verdict.rule.ruleId} allows ${verdict.rule.environments.join(", ")} after ${verdict.rule.waitMinutes} minutes`, ...flags];
  const data = {
    status: EMERGENCY_UNREVIEWED, policyDecision: OUTAGE_FALLBACK_DECISION, policyReasons: reasons, riskLevel: "high", summary,
    outcome: r.outcome, outcomeDetail: r.detail, outcomeAt: r.outcome ? now : null, expiresAt: now,
  };
  let id: string | null = null;
  // The gate may have asked before V19 went down: that request becomes the emergency change.
  if (r.requestId) {
    const updated = await prisma.agentGatewayRequest.updateMany({ where: { id: r.requestId, organizationId: caller.organizationId, apiKeyId: caller.apiKeyId, status: "pending" }, data: { ...data, actionDigest } });
    if (updated.count === 1) id = r.requestId;
  }
  if (!id) {
    const row = await prisma.agentGatewayRequest.create({ data: { ...data, organizationId: caller.organizationId, apiKeyId: caller.apiKeyId, agentName: r.job, actionKind: "deploy", environment: r.environment, target: `${r.repository}@${r.commit}`, actionDigest } });
    id = row.id;
  }
  await audit(caller.organizationId, "governance.emergency_change", "agent_gateway_request", id, summary.slice(0, 1000), null, { ruleId: verdict.rule.ruleId, ruleSha256: verdict.sha256, runUrl: r.runUrl, flags }, flags.length ? "rejected" : "ok");
  try { await dispatchWebhookEvent({ organizationId: caller.organizationId, eventKind: "agent_gateway.outcome_recorded", data: { requestId: id, agentName: r.job, actionKind: "deploy", outcome: r.outcome ?? "unknown", emergency: true, reviewUrl: "/control/agent-gateway" }, fireImmediately: true }); } catch { /* best-effort */ }
  return { ok: true, id, duplicate: false, flags };
}

/** An owner or admin reviews an emergency change after the fact. The reason is recorded like an approval. */
export async function reviewEmergencyChange(input: { organizationId: string; userId: string; userEmail: string | null; id: string; note: unknown }, now = new Date()): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 1000) : "";
  if (note.length < MIN_REVIEW_NOTE) return { ok: false, error: "note_required", status: 400 };
  if (!input.userEmail) return { ok: false, error: "reviewer_identity_unverified", status: 403 };
  const row = await prisma.agentGatewayRequest.findFirst({ where: { id: input.id, organizationId: input.organizationId }, select: { id: true, status: true, apiKeyId: true, agentName: true, environment: true } });
  if (!row) return { ok: false, error: "not_found", status: 404 };
  if (row.status !== EMERGENCY_UNREVIEWED) return { ok: false, error: "not_awaiting_review", status: 409 };
  // Separation of duties: whoever owns the CI key doesn't review its own emergency, when someone else can.
  const key = await prisma.apiKey.findFirst({ where: { id: row.apiKeyId, organizationId: input.organizationId }, select: { createdBy: true } }).catch(() => null);
  if (key && key.createdBy.trim().toLowerCase() === input.userEmail.trim().toLowerCase()) {
    const admins = await prisma.orgMembership.count({ where: { organizationId: input.organizationId, role: { in: ["owner", "admin"] }, acceptedAt: { not: null } } }).catch(() => 2);
    if (admins > 1) return { ok: false, error: "self_review_forbidden", status: 403 };
  }
  const saved = await prisma.agentGatewayRequest.updateMany({ where: { id: row.id, organizationId: input.organizationId, status: EMERGENCY_UNREVIEWED }, data: { status: EMERGENCY_REVIEWED, decidedByUserId: input.userId, decidedAt: now, decisionNote: note } });
  if (saved.count !== 1) return { ok: false, error: "not_awaiting_review", status: 409 };
  await audit(input.organizationId, "governance.emergency_change_reviewed", "agent_gateway_request", row.id, `Reviewed the emergency change ${row.agentName} on ${row.environment} made while V19 was unreachable: ${note}`, input.userId);
  return { ok: true };
}
