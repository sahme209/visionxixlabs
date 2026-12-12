/**
 * Pipeline run map — approve or reject a gated stage from V19.
 *
 * Two kinds of gate, both recorded in V19's audit trail:
 *  - v19_approval: a job asked V19 for permission (Agent gateway). The decision
 *    goes through decideGatewayRequest, so separation of duties, two-person
 *    lanes and expiry apply exactly as on the Agent gateway page.
 *  - github_environment: GitHub is holding a job for an environment. V19 can
 *    answer only when the repository has added the V19 GitHub App as a custom
 *    deployment protection rule on that environment; otherwise GitHub refuses
 *    and the caller is told how to turn it on. V19 never impersonates a person.
 */

import "server-only";

import { prisma } from "@/lib/db";
import { decideGatewayRequest } from "@/lib/agentGateway/gatewayService";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { resolveTenantScopedToken, parseRepositoryFullName } from "@/lib/connectors/github/resolveTenantScopedToken";
import { listWorkspaceGithubRepositories } from "./githubRunReader";
import { gatewayRequestRunId } from "./runGraph";
import { laneAllowsRunApproval, markRunApproved } from "@/lib/deployLanes/laneStore";
import { matchEnvironment } from "@/lib/deployLanes/laneKernel";
import { runSlotGate } from "@/lib/deployCalendar/calendarStore";

export type GateDecisionError =
  | "invalid_decision" | "invalid_gate" | "invalid_repository" | "repository_not_in_workspace" | "note_required"
  | "gate_not_in_run" | "github_not_connected" | "github_token_unavailable" | "v19_not_protection_rule" | "github_unavailable" | "environment_busy" | "deploy_slot_required" | "deploy_slots_unavailable"
  | string;

export interface GateDecisionInput {
  organizationId: string;
  userId: string;
  userEmail: string | null;
  repository: string;
  runId: number;
  gate: unknown;
  decision: unknown;
  note: unknown;
}

export type GateDecisionResult = { ok: true; state: "approved" | "rejected" | "first_approval_recorded" } | { ok: false; error: GateDecisionError; status: number; settingsUrl?: string; message?: string };

async function audit(organizationId: string, kind: string, subjectId: string, summary: string, actorUserId: string) {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "pipeline_run", subjectId, summary, actorUserId }); } catch { /* best-effort */ }
}

export async function decidePipelineGate(input: GateDecisionInput): Promise<GateDecisionResult> {
  if (input.decision !== "approve" && input.decision !== "reject") return { ok: false, error: "invalid_decision", status: 400 };
  if (!Number.isSafeInteger(input.runId) || input.runId <= 0) return { ok: false, error: "gate_not_in_run", status: 404 };
  const parsed = parseRepositoryFullName(input.repository);
  if (!parsed) return { ok: false, error: "invalid_repository", status: 400 };
  const repos = await listWorkspaceGithubRepositories(input.organizationId);
  if (!repos.some((r) => r.fullName.toLowerCase() === input.repository.toLowerCase())) return { ok: false, error: "repository_not_in_workspace", status: 404 };
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 900) : "";
  // A rejection always says why, so the person who started the run knows what to fix.
  if (input.decision === "reject" && !note) return { ok: false, error: "note_required", status: 400 };
  const gate = input.gate && typeof input.gate === "object" ? input.gate as Record<string, unknown> : null;
  const subject = `${input.repository}#${input.runId}`;

  if (gate?.kind === "v19_approval" && typeof gate.requestId === "string" && gate.requestId) {
    // The request must have been raised by this very run in this repository.
    const row = await prisma.agentGatewayRequest.findFirst({ where: { id: gate.requestId, organizationId: input.organizationId }, select: { summary: true, target: true } }).catch(() => null);
    if (!row || gatewayRequestRunId(row.summary) !== input.runId || !row.target.toLowerCase().startsWith(`${input.repository.toLowerCase()}@`)) return { ok: false, error: "gate_not_in_run", status: 404 };
    const result = await decideGatewayRequest({ organizationId: input.organizationId, userId: input.userId, userEmail: input.userEmail, id: gate.requestId, decision: input.decision, note: note || undefined });
    if (!result.ok) return { ok: false, error: result.error, status: result.status };
    await audit(input.organizationId, `pipeline_run.gate_${input.decision === "approve" ? "approved" : "rejected"}`, subject, `${input.decision === "approve" ? "Approved" : "Rejected"} the V19 gate for ${result.request.environment} on run ${input.runId} from the run map`, input.userId);
    return { ok: true, state: result.request.awaitingSecondApprover ? "first_approval_recorded" : input.decision === "approve" ? "approved" : "rejected" };
  }

  if (gate?.kind === "github_environment" && typeof gate.environment === "string" && /^[^\n\r]{1,255}$/.test(gate.environment)) {
    // Deploy lane: with one deploy at a time on, only the run whose turn it is may be approved.
    const lane = input.decision === "approve" ? await laneAllowsRunApproval(input.organizationId, input.repository, input.runId, gate.environment) : { ok: true as const, claimId: null };
    if (!lane.ok) return { ok: false, error: "environment_busy", status: 409, message: lane.message };
    // Deploy calendar: when the matching V19 environment takes deploys only in a booked slot, the run may be
    // approved only while an open slot covers it (one naming this repository, or the approver's own). Rejecting
    // is always allowed. Unreadable refuses rather than lets it through.
    if (input.decision === "approve") {
      const envs = await prisma.environment.findMany({ where: { organizationId: input.organizationId }, select: { id: true, slug: true, name: true }, take: 200 }).catch(() => null);
      if (!envs) return { ok: false, error: "deploy_slots_unavailable", status: 503, message: "V19 couldn't read the environments to check for a booked slot, so the run wasn't approved. Try again in a moment." };
      const env = matchEnvironment(envs, gate.environment);
      if (env) {
        const slot = await runSlotGate({ organizationId: input.organizationId, environmentId: env.id, repositoryFullName: input.repository, personIds: [input.userId], what: "This run" });
        if (!slot.ok) {
          await audit(input.organizationId, "deploy_calendar.run_held", subject, `Run ${input.runId} to ${env.name} was not approved from the run map: ${slot.message}`, input.userId);
          return { ok: false, error: slot.error, status: slot.error === "deploy_slots_unavailable" ? 503 : 409, message: slot.message };
        }
      }
    }
    const token = await resolveTenantScopedToken(input.organizationId, parsed);
    if (!token.ok) return { ok: false, error: token.error, status: 409 };
    const settingsUrl = `https://github.com/${parsed.owner}/${parsed.repo}/settings/environments`;
    let res: Response;
    try {
      res = await fetch(`https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/actions/runs/${input.runId}/deployment_protection_rule`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json", "User-Agent": "v19-run-map/1.0" },
        body: JSON.stringify({ environment_name: gate.environment, state: input.decision === "approve" ? "approved" : "rejected", comment: `${input.decision === "approve" ? "Approved" : "Rejected"} in V19${note ? `: ${note}` : ""}`.slice(0, 1000) }),
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return { ok: false, error: "github_unavailable", status: 503 };
    }
    if (res.status === 204 || res.ok) {
      if (input.decision === "approve") await markRunApproved(input.organizationId, lane.claimId, input.userId).catch(() => undefined);
      await audit(input.organizationId, `pipeline_run.environment_${input.decision === "approve" ? "approved" : "rejected"}`, subject, `${input.decision === "approve" ? "Approved" : "Rejected"} GitHub environment ${gate.environment} on run ${input.runId} from the run map${note ? `: ${note}` : ""}`, input.userId);
      return { ok: true, state: input.decision === "approve" ? "approved" : "rejected" };
    }
    // 403/404/422: the V19 App is not a protection rule on this environment (or has no deployments permission).
    if ([403, 404, 422].includes(res.status)) return { ok: false, error: "v19_not_protection_rule", status: 409, settingsUrl };
    return { ok: false, error: "github_unavailable", status: 503 };
  }

  return { ok: false, error: "invalid_gate", status: 400 };
}
