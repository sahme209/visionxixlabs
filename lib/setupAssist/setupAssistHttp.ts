/**
 * "Let the Agent set this up" (IO): price, propose and record, shared by the cockpit route
 * (/api/control/setup-assist) and the desktop route (/api/desktop/setup-assist).
 *
 * One use = one governed AI call (workspace opt-in, provider policy, credit admission or a free
 * starter action, all fail closed). The answer only fills the form in front of the person; the
 * form's own save still decides and audits. Each proposal and each "used it / discarded it"
 * is recorded in the workspace audit trail without request text or values that could hold
 * personal data beyond field names.
 */
import "server-only";

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { resolveGovernedAiCall } from "@/lib/axiom/agentRuntime/governedAiCall";
import { GovernedAiCallRefusal } from "@/lib/axiom/agentRuntime/governedAiCallRefusal";
import { loadWorkspaceAIProviderPolicyWithState } from "@/lib/ai/workspaceProviderPolicy";
import { readWorkspaceByokCredentials } from "@/lib/ai/workspaceByok";
import { checkWorkspaceAICredits } from "@/lib/billing/checkWorkspaceAICredits";
import { starterLaneConfigured } from "@/lib/billing/starterActions";
import { readStarterBalance } from "@/lib/billing/starterActionStore";
import { checkRateLimit } from "@/lib/rateLimit";
import { acceptSetupProposal, buildSetupPrompt, proposalLines, sanitizeOptions, SETUP_PROPOSAL_SCHEMA, SETUP_REQUEST_MAX, setupAssistCostCents, type SetupPrice } from "./setupAssist";
import { isSetupTaskId, SETUP_TASKS, type SetupTaskId } from "./setupAssistTasks";

export interface SetupCaller { organizationId: string; userId: string; surface: "cockpit" | "desktop" }
export interface SetupHttpOut { status: number; body: Record<string, unknown> }

const ok = (data: Record<string, unknown>): SetupHttpOut => ({ status: 200, body: { ok: true, data } });
const refuse = (status: number, error: string, extra: Record<string, unknown> = {}): SetupHttpOut => ({ status, body: { ok: false, error, ...extra } });

type Availability = { available: true; price: SetupPrice } | { available: false; reason: "ai_off" | "no_credits" | "unavailable" };

/** Whether the helper can run for this workspace right now, and what one use costs. Never charges. */
export async function setupAssistAvailability(organizationId: string, taskId?: SetupTaskId): Promise<Availability> {
  const { policy, storageState } = await loadWorkspaceAIProviderPolicyWithState(organizationId);
  if (storageState !== "ready") return { available: false, reason: "unavailable" };
  if (!policy?.enabled) return { available: false, reason: "ai_off" };
  const byok = await readWorkspaceByokCredentials(organizationId).catch(() => null);
  if (byok) return { available: true, price: { kind: "own_key" } };
  const credits = await checkWorkspaceAICredits(organizationId, 0, { failClosedOnUsageReadError: true }).catch(() => null);
  if (!credits) return { available: false, reason: "unavailable" };
  if (credits.kind !== "block") return { available: true, price: { kind: "credits", cents: setupAssistCostCents(taskId) } };
  if (!starterLaneConfigured()) return { available: false, reason: "no_credits" };
  const starter = await readStarterBalance(organizationId).catch(() => null);
  return starter && starter.total > 0 ? { available: true, price: { kind: "starter", remaining: starter.total } } : { available: false, reason: "no_credits" };
}

async function audit(c: SetupCaller, kind: string, subjectId: string, summary: string, detail: Record<string, unknown>, outcome = "ok"): Promise<void> {
  try {
    await prisma.auditEvent.create({ data: { organizationId: c.organizationId, actorUserId: c.userId, kind, subjectKind: "setup_assist", subjectId, outcome, summary, correlationId: subjectId, detailJson: detail as object } });
  } catch { /* best-effort: the audit trail must not block the form */ }
}

export async function readSetupAssist(c: SetupCaller, taskParam: string | null): Promise<SetupHttpOut> {
  if (!isSetupTaskId(taskParam)) return refuse(400, "setup_task_unknown");
  const availability = await setupAssistAvailability(c.organizationId, taskParam).catch(() => ({ available: false as const, reason: "unavailable" as const }));
  return ok({ task: taskParam, example: SETUP_TASKS[taskParam].example, ...availability });
}

export async function writeSetupAssist(c: SetupCaller, body: Record<string, unknown> | null): Promise<SetupHttpOut> {
  if (!body) return refuse(400, "invalid_payload");
  const taskId = body.task;
  if (!isSetupTaskId(taskId)) return refuse(400, "setup_task_unknown");
  const task = SETUP_TASKS[taskId];

  // The person used or discarded a proposal: record it next to the proposal.
  if (body.action === "used" || body.action === "discarded") {
    const proposalId = typeof body.proposalId === "string" && /^sa_[a-f0-9-]{36}$/.test(body.proposalId) ? body.proposalId : null;
    if (!proposalId) return refuse(400, "invalid_payload");
    await audit(c, `setup_assist.${body.action}`, proposalId, `${body.action === "used" ? "Used" : "Discarded"} the Agent's values for ${task.title} (${c.surface})`, { task: taskId, surface: c.surface });
    return ok({ recorded: true });
  }

  if (body.action !== "propose") return refuse(400, "invalid_payload");
  const request = typeof body.request === "string" ? body.request.trim() : "";
  if (!request) return refuse(400, "setup_request_required");
  if (request.length > SETUP_REQUEST_MAX) return refuse(400, "setup_request_too_long");
  if (!checkRateLimit(`setup-assist:${c.userId}`)) return refuse(429, "rate_limited");
  const options = sanitizeOptions(taskId, body.options);

  const governed = await resolveGovernedAiCall(c.organizationId, undefined, c.userId);
  if (!governed.ok) return refuse(200, governed.error);
  const proposalId = `sa_${randomUUID()}`;
  try {
    const { data } = await governed.extract<unknown>(buildSetupPrompt(taskId, request, options, new Date()), SETUP_PROPOSAL_SCHEMA, proposalId);
    const proposal = acceptSetupProposal(taskId, data, options, request);
    const lines = proposalLines(taskId, proposal, options);
    await audit(c, "setup_assist.proposed", proposalId, `The Agent proposed ${lines.length} value${lines.length === 1 ? "" : "s"} for ${task.title} (${c.surface})`, { task: taskId, surface: c.surface, fields: lines.map((l) => l.field), skipped: proposal.skipped });
    return ok({ proposalId, proposal, lines });
  } catch (error) {
    const code = error instanceof GovernedAiCallRefusal ? error.message : "setup_assist_unavailable";
    await audit(c, "setup_assist.proposed", proposalId, `The Agent could not fill ${task.title} (${c.surface})`, { task: taskId, surface: c.surface, error: code }, "error");
    return refuse(200, code);
  }
}
