import "server-only";
/**
 * Production wiring for Agent routines (routineRunner.ts): Prisma, the
 * governed decision loop, proposal review, audit and best-effort email.
 */
import { randomUUID } from "node:crypto";
import { Resend } from "resend";
import type { Prisma } from "@/lib/prismaClient";
import { prisma } from "@/lib/db";
import { buildChangePassport } from "@/lib/agentGateway/changePassport";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import type { EnrollmentRepo } from "@/lib/cloud/aws/enrollment/service";
import { runDecisionLoop } from "./decisionLoop";
import { agentActionDigest, approvalExpiry } from "./proposalIntegrity";
import { prepareProposalArgsForReview } from "./proposalReview";
import { executeReadOnlyTool, isProdEnvironmentTarget, type ProdEnvironmentCheckRepo, type ToolExecutionRepo } from "./toolExecution";
import { runDueRoutines, type RoutineLoopOutcome, type RoutineRunnerDeps } from "./routineRunner";
import type { AgentRoutineRow } from "./routineStore";
import { resendSendOptions } from "@/lib/email/resendSend";

const ROUTINE_AGENT_PROFILE = "general";

function cockpitOrigin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}

async function runAgent({ routine, prompt, operationMode, maxDecisionSteps }: Parameters<RoutineRunnerDeps["runAgent"]>[0]): Promise<RoutineLoopOutcome> {
  const { organizationId, createdByUserId: userId, conversationId } = routine;
  const correlationId = `routine_${routine.id}_${randomUUID()}`;
  const outcome = await runDecisionLoop({
    organizationId,
    userId,
    correlationId,
    transcript: [{ role: "user", content: prompt }],
    operationMode,
    maxDecisionSteps,
    routineRun: true,
    agentProfile: ROUTINE_AGENT_PROFILE,
    executeReadOnlyTool: async (toolName, args, research) => {
      const result = await executeReadOnlyTool(prisma as unknown as ToolExecutionRepo, organizationId, toolName, args, {
        // No desktop session backs a scheduled run, so session-bound cloud reads refuse.
        principal: { organizationId, userId, sessionId: `routine:${routine.id}` },
        repo: prisma as unknown as EnrollmentRepo,
      }, ...(research ? [research] as const : [] as const));
      await prisma.agentActionProposal.create({
        data: {
          organizationId, conversationId, proposedByUserId: userId,
          toolName, argsJson: args as Prisma.InputJsonValue, riskLevel: "low",
          status: result.ok ? "executed" : "failed",
          resultJson: result.ok ? (result.result as Prisma.InputJsonValue) : undefined,
          errorMessage: result.ok ? null : result.error,
          executedAt: new Date(),
        },
      }).catch(() => undefined);
      return result;
    },
    isProdEnvironmentTarget: (_toolName, args) => isProdEnvironmentTarget(prisma as unknown as ProdEnvironmentCheckRepo, organizationId, args),
  });
  if (outcome.kind === "final") return { kind: "final", message: outcome.message };
  if (outcome.kind === "proposal") return { kind: "proposal", message: outcome.message, toolName: outcome.toolName, args: outcome.args, riskLevel: outcome.riskLevel };
  if (outcome.kind === "error") return { kind: "error", error: outcome.error };
  // App control needs a desktop screen, which a scheduled run never has.
  return { kind: "final", message: outcome.message };
}

const deps: RoutineRunnerDeps = {
  now: () => new Date(),
  findDue: (now, limit) => prisma.agentRoutine.findMany({ where: { enabled: true, nextRunAt: { lte: now } }, orderBy: { nextRunAt: "asc" }, take: limit }) as Promise<AgentRoutineRow[]>,
  claim: async (row, nextRunAt) => (await prisma.agentRoutine.updateMany({ where: { id: row.id, enabled: true, nextRunAt: row.nextRunAt }, data: { nextRunAt } })).count === 1,
  isMember: async (organizationId, userId) => Boolean(await prisma.orgMembership.findFirst({ where: { organizationId, userId, acceptedAt: { not: null } }, select: { id: true } })),
  addTurn: async (conversationId, role, content) => { await prisma.agentConversationTurn.create({ data: { conversationId, role, content } }); },
  runAgent,
  saveProposal: async (routine, outcome) => {
    const reviewed = await prepareProposalArgsForReview(routine.organizationId, outcome.toolName, outcome.args, prisma);
    if (!reviewed.ok) return { ok: false, error: reviewed.error };
    const base = { organizationId: routine.organizationId, conversationId: routine.conversationId, proposedByUserId: routine.createdByUserId, toolName: outcome.toolName };
    await prisma.agentActionProposal.create({
      data: {
        ...base, argsJson: reviewed.args as Prisma.InputJsonValue, riskLevel: outcome.riskLevel, status: "proposed",
        approvalExpiresAt: approvalExpiry(),
        actionDigest: agentActionDigest({ ...base, args: reviewed.args }),
        passport: buildChangePassport({ origin: "v19_agent", agent: ROUTINE_AGENT_PROFILE, model: null, tools: [outcome.toolName], ownerUserId: routine.createdByUserId, createdAt: new Date() }) as unknown as Prisma.InputJsonValue,
      },
    });
    return { ok: true };
  },
  record: async (routine, result) => {
    await prisma.agentRoutine.update({
      where: { id: routine.id },
      data: { lastRunAt: result.ranAt, lastStatus: result.status, lastSummary: result.summary, consecutiveFailures: result.consecutiveFailures, runCount: { increment: 1 }, ...(result.pause ? { enabled: false } : {}) },
    });
  },
  audit: async (routine, event) => {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: routine.organizationId, actorUserId: routine.createdByUserId, correlationId: `routine_${routine.id}`,
      subjectKind: "agent_routine", subjectId: routine.id, ...event,
    });
  },
  notify: async (routine, notice) => {
    const key = process.env.RESEND_API_KEY;
    if (!key?.startsWith("re_")) return;
    const user = await prisma.user.findFirst({ where: { id: routine.createdByUserId, emailVerifiedAt: { not: null } }, select: { email: true } });
    if (!user?.email) return;
    const text = `${notice.text}\n\nManage your routines: open Agent in the V19 desktop app, then Details → Routines. ${cockpitOrigin()}/docs/surfaces\n\nYou're getting this because you set up this routine.`;
    await new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to: user.email, subject: notice.subject, text }, resendSendOptions());
  },
};

export function runDueAgentRoutines() {
  return runDueRoutines(deps);
}
