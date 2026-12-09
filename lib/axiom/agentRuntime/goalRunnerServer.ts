import "server-only";
/**
 * Production wiring for Agent goals (goalRunner.ts): Prisma, the governed decision loop in Build
 * mode, the branch-only write executor, proposal review, audit and best-effort email.
 */
import { randomUUID } from "node:crypto";
import { Resend } from "resend";
import type { Prisma } from "@/lib/prismaClient";
import { prisma } from "@/lib/db";
import { getAIProviderManager } from "@/lib/ai/AIProviderManager";
import { readInstallationAIMode } from "@/lib/ai/customerHostedConfig";
import { gatewayPolicyModelIds, loadWorkspaceAIProviderPolicyWithState, resolveWorkspaceAIProviderPolicy } from "@/lib/ai/workspaceProviderPolicy";
import { buildChangePassport } from "@/lib/agentGateway/changePassport";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import type { EnrollmentRepo } from "@/lib/cloud/aws/enrollment/service";
import { capabilitiesForRole, type DesktopWorkspaceRole } from "@/lib/desktop/desktopAuthorization";
import { restrictCapabilities } from "@/lib/desktop/customRoleCapabilities";
import { createCustomRoleRestrictionReader, type CustomRoleRepo } from "@/lib/desktop/customRoleRestrictionReader";
import { executeApprovedAction, type ActionExecutionRepo } from "./actionApprovalResponder";
import { readBackgroundModel, readWorkspaceAgentIdentity } from "./agentIdentityPolicy";
import { runDecisionLoop } from "./decisionLoop";
import { agentActionDigest, approvalExpiry } from "./proposalIntegrity";
import { prepareProposalArgsForReview } from "./proposalReview";
import { executeReadOnlyTool, isProdEnvironmentTarget, type ProdEnvironmentCheckRepo, type ToolExecutionRepo } from "./toolExecution";
import { goalLegModel, goalLegUsage, goalMayRunWrite, goalPlan, type AgentGoalRow, type GoalLegUsage, type GoalPlanStep } from "./goals";
import { runDueGoals, type GoalLoopOutcome, type GoalRunnerDeps } from "./goalRunner";
import { resendSendOptions } from "@/lib/email/resendSend";

const GOAL_AGENT_PROFILE = "coding";
const ROLES: readonly string[] = ["owner", "admin", "operator", "security_reviewer", "finance_viewer", "read_only"];

/**
 * The admin's background model for this leg, or undefined for the Agent's own model. Any doubt
 * (no choice saved, policy unreadable, model no longer approved, not the online gateway) means
 * undefined; the governed call checks the model again at dispatch.
 */
export async function backgroundLegModel(organizationId: string): Promise<string | undefined> {
  try {
    const stored = await readBackgroundModel(organizationId);
    if (!stored || readInstallationAIMode(process.env.AXIOM_OFFLINE_MODE) !== "online") return undefined;
    const loaded = await loadWorkspaceAIProviderPolicyWithState(organizationId);
    if (loaded.storageState !== "ready") return undefined;
    const manager = getAIProviderManager();
    const policy = resolveWorkspaceAIProviderPolicy({
      stored: loaded.policy,
      serviceEnabled: manager.status().filter(p => p.configured && p.provider === "vercel_gateway" && manager.isServiceProviderAvailable(p.provider)).map(p => p.provider),
    });
    return goalLegModel(stored, gatewayPolicyModelIds(policy));
  } catch {
    return undefined;
  }
}

async function runAgent({ goal, prompt, maxDecisionSteps }: Parameters<GoalRunnerDeps["runAgent"]>[0]): Promise<{ outcome: GoalLoopOutcome; plan?: GoalPlanStep[]; usage: GoalLegUsage | null }> {
  const { organizationId, createdByUserId: userId, conversationId } = goal;
  const correlationId = `goal_${goal.id}_${randomUUID()}`;
  let plan: GoalPlanStep[] | undefined;
  const legModel = await backgroundLegModel(organizationId);
  const record = (toolName: string, args: Record<string, unknown>, riskLevel: string, result: { ok: true; result: unknown } | { ok: false; error: string }, extra: Record<string, unknown> = {}) =>
    prisma.agentActionProposal.create({
      data: {
        organizationId, conversationId, proposedByUserId: userId,
        toolName, argsJson: args as Prisma.InputJsonValue, riskLevel,
        status: result.ok ? "executed" : "failed",
        resultJson: result.ok ? (result.result as Prisma.InputJsonValue) : undefined,
        errorMessage: result.ok ? null : result.error,
        executedAt: new Date(),
        ...extra,
      },
    }).catch(() => undefined);
  const outcome = await runDecisionLoop({
    organizationId,
    userId,
    correlationId,
    transcript: [{ role: "user", content: prompt }],
    operationMode: "build",
    maxDecisionSteps,
    goalRun: true,
    ...(legModel ? { preferredProvider: "vercel_gateway", preferredModel: legModel } : {}),
    agentProfile: GOAL_AGENT_PROFILE,
    executeReadOnlyTool: async (toolName, args, research) => {
      const result = await executeReadOnlyTool(prisma as unknown as ToolExecutionRepo, organizationId, toolName, args, {
        // No desktop session backs a background leg, so session-bound cloud reads refuse.
        principal: { organizationId, userId, sessionId: `goal:${goal.id}` },
        repo: prisma as unknown as EnrollmentRepo,
      }, ...(research ? [research] as const : [] as const));
      if (toolName === "update_plan" && result.ok) {
        const steps = goalPlan((result.result as { steps?: unknown } | null)?.steps);
        if (steps.length) plan = steps;
      }
      await record(toolName, args, "low", result);
      return result;
    },
    isProdEnvironmentTarget: (_toolName, args) => isProdEnvironmentTarget(prisma as unknown as ProdEnvironmentCheckRepo, organizationId, args),
    // The decision loop's Build mode rule already decides which writes may run. This is the second
    // lock: whatever reaches here must still be the Agent's own branch work, never a merge or deploy.
    executeDevWrite: async (toolName, args) => {
      if (!goalMayRunWrite(toolName, args)) return { ok: false, error: "goal_write_not_allowed" };
      const reviewed = await prepareProposalArgsForReview(organizationId, toolName, args, prisma);
      const result = reviewed.ok
        ? await executeApprovedAction(prisma as unknown as ActionExecutionRepo, organizationId, toolName, reviewed.args, userId, `agent_goal_write_${randomUUID()}`)
        : { ok: false as const, error: reviewed.error };
      const recordedArgs = reviewed.ok ? reviewed.args : args;
      await record(toolName, recordedArgs, "medium", result, {
        actionDigest: agentActionDigest({ organizationId, conversationId, proposedByUserId: userId, toolName, args: recordedArgs }),
        passport: buildChangePassport({ origin: "v19_agent", agent: GOAL_AGENT_PROFILE, model: null, tools: [toolName], ownerUserId: userId, createdAt: new Date() }) as unknown as Prisma.InputJsonValue,
      });
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId, actorUserId: userId, correlationId,
        kind: result.ok ? "agent.dev_write_executed" : "agent.dev_write_failed", subjectKind: "agent_goal", subjectId: goal.id,
        summary: `Background goal ${toolName.replaceAll("_", " ")} on ${typeof args.repositoryFullName === "string" ? args.repositoryFullName : "repository"}`,
        detailJson: { toolName, branch: args.branch ?? args.newBranchName ?? args.head ?? null, ok: result.ok, background: true, ...(result.ok ? {} : { error: result.error }) },
      }).catch(() => undefined);
      return result;
    },
  });
  const usage = goalLegUsage(outcome.usage, legModel);
  if (outcome.kind === "final") return { outcome: { kind: "final", message: outcome.message }, plan, usage };
  if (outcome.kind === "proposal") return { outcome: { kind: "proposal", message: outcome.message, toolName: outcome.toolName, args: outcome.args, riskLevel: outcome.riskLevel }, plan, usage };
  if (outcome.kind === "error") return { outcome: { kind: "error", error: outcome.error }, plan, usage };
  // App control needs a desktop screen, which a background leg never has.
  return { outcome: { kind: "final", message: outcome.message }, plan, usage };
}

const deps: GoalRunnerDeps = {
  now: () => new Date(),
  findDue: (now, limit) => prisma.agentGoal.findMany({ where: { status: "active", nextRunAt: { lte: now } }, orderBy: { nextRunAt: "asc" }, take: limit }) as Promise<AgentGoalRow[]>,
  claim: async (row, leaseUntil) => (await prisma.agentGoal.updateMany({ where: { id: row.id, status: "active", nextRunAt: row.nextRunAt }, data: { nextRunAt: leaseUntil, legCount: { increment: 1 } } })).count === 1,
  facts: async (goal) => {
    const { organizationId, createdByUserId: userId } = goal;
    const membership = await prisma.orgMembership.findFirst({ where: { organizationId, userId, acceptedAt: { not: null } }, select: { role: true } });
    const isMember = Boolean(membership) && ROLES.includes(String(membership!.role));
    let canWrite = false;
    if (isMember) {
      const restriction = await createCustomRoleRestrictionReader(prisma as unknown as CustomRoleRepo)(userId, organizationId);
      canWrite = restriction !== "unavailable" && restrictCapabilities(capabilitiesForRole(membership!.role as DesktopWorkspaceRole), restriction.removed).includes("github:write");
    }
    const identity = await readWorkspaceAgentIdentity(organizationId);
    return { isMember, canWrite, agentEnabled: identity?.enabled === true, devBranchWrites: identity?.devBranchWrites === true, backgroundGoals: identity?.backgroundGoals === true };
  },
  addTurn: async (conversationId, role, content) => { await prisma.agentConversationTurn.create({ data: { conversationId, role, content } }); },
  runAgent,
  addUsage: async (goal, usage) => {
    await prisma.agentGoal.update({ where: { id: goal.id }, data: { modelCalls: { increment: usage.modelCalls }, inputTokens: { increment: usage.inputTokens }, outputTokens: { increment: usage.outputTokens }, lastModel: usage.model } });
  },
  saveProposal: async (goal, outcome) => {
    const reviewed = await prepareProposalArgsForReview(goal.organizationId, outcome.toolName, outcome.args, prisma);
    if (!reviewed.ok) return { ok: false, error: reviewed.error };
    const base = { organizationId: goal.organizationId, conversationId: goal.conversationId, proposedByUserId: goal.createdByUserId, toolName: outcome.toolName };
    await prisma.agentActionProposal.create({
      data: {
        ...base, argsJson: reviewed.args as Prisma.InputJsonValue, riskLevel: outcome.riskLevel, status: "proposed",
        approvalExpiresAt: approvalExpiry(),
        actionDigest: agentActionDigest({ ...base, args: reviewed.args }),
        passport: buildChangePassport({ origin: "v19_agent", agent: GOAL_AGENT_PROFILE, model: null, tools: [outcome.toolName], ownerUserId: goal.createdByUserId, createdAt: new Date() }) as unknown as Prisma.InputJsonValue,
      },
    });
    return { ok: true };
  },
  save: async (goal, patch) => {
    const { plan, ...rest } = patch;
    // Only a goal that is still running is updated, so a leg that ends after a person stopped the goal cannot restart it.
    await prisma.agentGoal.updateMany({ where: { id: goal.id, status: "active" }, data: { ...rest, ...(plan ? { plan: plan as unknown as Prisma.InputJsonValue } : {}) } });
  },
  audit: async (goal, event) => {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: goal.organizationId, actorUserId: goal.createdByUserId, correlationId: `goal_${goal.id}`,
      subjectKind: "agent_goal", subjectId: goal.id, ...event,
    });
  },
  notify: async (goal, notice) => {
    const key = process.env.RESEND_API_KEY;
    if (!key?.startsWith("re_")) return;
    const user = await prisma.user.findFirst({ where: { id: goal.createdByUserId, emailVerifiedAt: { not: null } }, select: { email: true } });
    if (!user?.email) return;
    await new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to: user.email, subject: notice.subject, text: `${notice.text}\n\nYou're getting this because you asked the V19 Agent to work on this goal in the background.` }, resendSendOptions());
  },
};

export function runDueAgentGoals() {
  return runDueGoals(deps);
}
