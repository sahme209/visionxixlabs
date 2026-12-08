import {isCustomerHostedModelId,readInstallationAIMode} from "@/lib/ai/customerHostedConfig";
/**
 * POST /api/desktop/agent/conversations/[id]/messages
 *
 * The core of the agent runtime: persists the user's message, runs the
 * decision loop (lib/axiom/agentRuntime/decisionLoop.ts), and persists
 * whatever comes back — a final reply, or a proposal a human must
 * approve before anything in GitHub or AWS actually changes. Every
 * low-risk tool call the loop made along the way is already reflected
 * in a real AgentActionProposal row (status "executed") by the time
 * this returns, for a complete audit trail even for read-only actions.
 */

import {readAgentConversationExecutionContext} from "@/lib/desktop/agentConversationExecutionContext";
import type {ReleaseOperationPlanRepo} from "@/lib/agent/workflows/releaseOperationPlanStore";
import { randomUUID } from "node:crypto";
import {CONVERSATION_PROMPT_LIMITS} from "@/lib/axiom/agentRuntime/conversationPromptBudget";
import { resolveAgentProfile } from "@/lib/axiom/agentRuntime/agentProfiles";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { buildChangePassport } from "@/lib/agentGateway/changePassport";
import { NextResponse, type NextRequest } from "next/server";
import type { Prisma } from "@/lib/prismaClient";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { agentMessageHttpStream } from "@/lib/desktop/agentMessageHttpStream";
import { isAgentMessageIssue, AGENT_STREAM_CONTENT_TYPE, AGENT_TOOL_ACTIVITY_FEATURE, type AgentMessageExecutionStream } from "@/lib/desktop/agentMessageStreamProtocol";
import { isConcreteGatewayModelId } from "@/lib/ai/gatewayModelCatalog";
import { prisma } from "@/lib/db";
import { agentActionDigest, approvalExpiry } from "@/lib/axiom/agentRuntime/proposalIntegrity";
import { MAX_AGENT_DECISION_STEPS, runDecisionLoop, type ConversationTurnInput } from "@/lib/axiom/agentRuntime/decisionLoop";
import { executeApprovedAction, type ActionExecutionRepo } from "@/lib/axiom/agentRuntime/actionApprovalResponder";
import { isBoundedAwsObservation } from "@/lib/axiom/agentRuntime/cloudObservationPolicy";
import type { EnrollmentRepo } from "@/lib/cloud/aws/enrollment/service";
import { executeReadOnlyTool, isProdEnvironmentTarget, type ToolExecutionRepo, type ProdEnvironmentCheckRepo } from "@/lib/axiom/agentRuntime/toolExecution";
import { id as idFactory } from "@/lib/domain/ids";
import { loadWorkspaceMemory, rememberToolContext, workspaceMemoryPrompt, type WorkspaceMemoryRepo } from "@/lib/axiom/agentRuntime/workspaceMemory";
import { loadProjectInstructions, projectInstructionsPrompt } from "@/lib/axiom/agentRuntime/projectInstructions";
import { MEMORY_TOOLS, MEMORY_WRITE_TOOLS, memoryPrompt } from "@/lib/axiom/agentRuntime/agentMemory";
import { executeMemoryTool, listMemories, type MemoryRepo } from "@/lib/axiom/agentRuntime/agentMemoryStore";
import { prepareProposalArgsForReview } from "@/lib/axiom/agentRuntime/proposalReview";
import { parseSkillInvocation, resolveInstalledSkillContext, type AgentSkillRepo } from "@/lib/axiom/agentRuntime/skillCatalog";
import { parseRepositoryFullName } from "@/lib/connectors/github/resolveTenantScopedToken";
import { isSafeRepositoryPath } from "@/lib/connectors/github/githubWriteClient";
import type { InitialReadOnlyToolCall } from "@/lib/axiom/agentRuntime/decisionLoop";

import { agentImageHistoryNote, parseAgentImages } from "@/lib/ai/agentImages";
import { APP_CONTROL_TOOL, parseAppRunReport, parseAppSnapshot } from "@/lib/axiom/agentRuntime/appControl";
import { listPreviewTargets, readPreviewPolicy } from "@/lib/preview/previewStore";
import { listAgentPlaybooks } from "@/lib/axiom/agentRuntime/agentPlaybooks";
import { SELF_GATED_SHIPPING_TOOLS } from "@/lib/axiom/agentRuntime/devSandbox";
import { deployHostingAppForAgent, mergePullRequestForAgent } from "@/lib/axiom/agentRuntime/agentShipping";
import { ROUTINE_TOOLS } from "@/lib/axiom/agentRuntime/routines";
import { GOAL_TOOLS } from "@/lib/axiom/agentRuntime/goals";
import { executeGoalTool, type GoalRepo } from "@/lib/axiom/agentRuntime/goalStore";
import { HELPER_AGENT_STEPS, HELPER_AGENT_TOOL, helperToolNames, parseHelperTasks, runHelperAgents } from "@/lib/axiom/agentRuntime/helperAgents";
import { TOOL_REGISTRY } from "@/lib/axiom/agentRuntime/tools";
import { executeRoutineTool, type RoutineRepo } from "@/lib/axiom/agentRuntime/routineStore";
import { parseAskFirstRules, type AgentAskFirstRule } from "@/lib/axiom/agentRuntime/approvalRules";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The registered addresses the Agent's preview step may open; none when the preview window is off or unreadable. */
async function agentPreviewTargets(organizationId: string) {
  try {
    const policy = await readPreviewPolicy(organizationId);
    return policy.enabled ? await listPreviewTargets(organizationId, policy) : [];
  } catch { return []; }
}

const AI_ERROR_MESSAGES: Record<string, string> = {
  workspace_ai_disabled: "AI isn't enabled for this workspace yet. A workspace admin can turn it on under AI provider settings.",
  workspace_ai_provider_unavailable: "No AI provider is approved for this workspace. A workspace admin needs to approve one first.",
  workspace_ai_output_bound_unverified: "This multi-agent model has not demonstrated an enforceable output budget. Choose another enabled model. No model request was sent.",
  workspace_ai_model_not_allowed: "That model is not enabled for this workspace. Choose an enabled model or ask a workspace admin to update Models.",
  workspace_ai_policy_unavailable: "Couldn't load this workspace's AI provider policy right now. Try again shortly.",
  workspace_ai_credit_meter_unavailable: "Couldn't verify remaining AI usage for this workspace right now. Try again shortly.",
  workspace_ai_credit_pool_exhausted: "Your workspace doesn't have enough available AI credit for this step, so I stopped before it. Nothing was charged and no model request was sent. Add credit and I'll continue where I stopped.",
  workspace_ai_credit_budget_exceeded: "This step would go past your workspace's monthly AI limit, so I stopped before it. Nothing was charged and no model request was sent.",
  workspace_ai_invoice_overdue: "AI work is paused because a V19 invoice for this workspace is past due. Deployments are not affected. A workspace owner can pay it from Usage & billing.",
  workspace_ai_byok_key_failed: "Anthropic didn't accept this workspace's own key (it was rejected or hit its rate limit). Nothing ran on V19's keys. Check the key under V19 Control → AI agents → Bring your own key, or try again shortly.",
  workspace_ai_images_unsupported: "The selected model can't read images. Remove the images, or choose a hosted model with credits or your own key. No model request was sent.",
  workspace_agent_disabled: "The workspace Agent is turned off. An owner or admin can turn it on in V19 Control → AI agents → Set up for building.",
  workspace_agent_policy_unavailable: "I couldn't verify this workspace's Agent permissions, so no AI or tool action was attempted.",
  agent_tool_not_allowed: "Organization policy does not allow this Agent to use the requested tool.",
  decision_malformed: "I couldn't form a safe action from the model response after retrying. No change was made. Try once more or choose a different enabled model.",
  invalid_decision_limit: "Choose a model-call limit between 1 and 12.",
  max_iterations_exceeded: "This request needed too many steps to resolve — try breaking it into a smaller request.",
};

function initialRepositoryGrounding(input: {
  message: string;
  mode: "chat" | "code";
  repositoryFullName: string;
  branch: string;
  filePath: string;
}): InitialReadOnlyToolCall | undefined {
  if (!input.repositoryFullName || !input.branch) return undefined;
  if (input.mode === "code" && input.filePath) {
    return {
      toolName: "read_github_file",
      args: { repositoryFullName: input.repositoryFullName, branch: input.branch, path: input.filePath },
      message: `Inspecting ${input.filePath} on ${input.repositoryFullName}@${input.branch} before answering.`,
    };
  }

  // A selected repository is context, not permission to inspect it for an
  // unrelated request. Negative instructions such as "do not propose changes"
  // must not become an affirmative repository-review shortcut.
  const broadRepositoryIntent = input.message.split(/[.!?;\n]+/).some(clause =>
    !/\b(?:do not|don['’]t|never|no)\b/i.test(clause)
    && /\b(?:repo(?:sitory)?|codebase|source code)\b/i.test(clause)
    && /\b(?:review|analy[sz]e|audit|inspect|improve|issues?|problems?|changes?|help)\b|what should i|what can i/i.test(clause),
  );
  if (!broadRepositoryIntent) return undefined;
  return {
    toolName: "inspect_github_repository",
    args: { repositoryFullName: input.repositoryFullName, branch: input.branch },
    message: `Reading high-signal files from ${input.repositoryFullName}@${input.branch} before answering.`,
  };
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "POST /api/desktop/agent/conversations/[id]/messages",
    allowApiKey: false,
  });
  if (!session) {
    return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  }

  const actor = session;
  const { id: conversationId } = await params;
  const organizationId = String(session.organizationId);
  const conversation = await prisma.agentConversation.findFirst({
    where: { id: conversationId, organizationId, userId: String(actor.userId) },
  });
  if (!conversation) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  const ownedConversation = conversation;

  const body = (await request.json().catch(() => null)) as {
    message?: unknown;
    images?: unknown;
    /** App control: the desktop's visible screen and the last run's result. */
    appScreen?: { snapshot?: unknown; lastRun?: unknown };
    streamFeatures?: unknown;
    preferredProvider?: unknown;
    preferredModel?: unknown;
    workspaceContext?: {
      repositoryFullName?: unknown;
      branch?: unknown;
      environmentId?: unknown;
      filePath?: unknown;
      mode?: unknown;
      operationMode?: unknown;
      maxDecisionSteps?: unknown;
      agentProfile?: unknown;
      askFirst?: unknown;
    };
  } | null;
  const validatedProfile = resolveAgentProfile(body?.workspaceContext?.agentProfile);
  if (!validatedProfile) return NextResponse.json({ ok: false, error: "invalid_agent_profile" }, { status: 400 });
  const profile = validatedProfile;
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const preferredProvider = typeof body?.preferredProvider === "string" ? body.preferredProvider : undefined;
  const preferredModel = body?.preferredModel;
  const validModelPreference = preferredProvider === "customer_hosted"
    ? readInstallationAIMode(process.env.AXIOM_OFFLINE_MODE) === "offline" && isCustomerHostedModelId(preferredModel)
    : preferredProvider === "vercel_gateway" && isConcreteGatewayModelId(preferredModel);
  if (preferredModel !== undefined && !validModelPreference) {
    return NextResponse.json({ ok: false, error: "invalid_preferred_model" }, { status: 400 });
  }
  if (!message || Buffer.byteLength(message, "utf8") > CONVERSATION_PROMPT_LIMITS.currentRequestBytes) {
    return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  }
  const parsedImages = parseAgentImages(body?.images);
  if (!parsedImages.ok) return NextResponse.json({ ok: false, error: parsedImages.error }, { status: 400 });
  const images = parsedImages.images;
  // History keeps a short note in place of the image bytes; the images
  // themselves go only to this request's model calls.
  const storedMessage = images.length ? `${message}\n\n${agentImageHistoryNote(images)}` : message;

  // A malformed screen is dropped, never trusted: the Agent then simply cannot operate the app.
  const appSnapshot = body?.appScreen ? parseAppSnapshot(body.appScreen.snapshot) : null;
  const lastAppRun = appSnapshot && body?.appScreen?.lastRun !== undefined ? parseAppRunReport(body.appScreen.lastRun) ?? undefined : undefined;
  const appScreen = appSnapshot ? { snapshot: appSnapshot, ...(lastAppRun ? { lastRun: lastAppRun } : {}) } : undefined;

  const selectedModel = typeof preferredModel === "string" ? preferredModel : undefined;
  const rawContext = body?.workspaceContext;
  const maxDecisionSteps = rawContext?.maxDecisionSteps;
  if (maxDecisionSteps !== undefined && (typeof maxDecisionSteps !== "number" || !Number.isInteger(maxDecisionSteps) || maxDecisionSteps < 1 || maxDecisionSteps > MAX_AGENT_DECISION_STEPS)) {
    return NextResponse.json({ ok: false, error: "invalid_decision_limit" }, { status: 400 });
  }
  const repositoryFullName = typeof rawContext?.repositoryFullName === "string" ? rawContext.repositoryFullName.trim() : "";
  const branch = typeof rawContext?.branch === "string" ? rawContext.branch.trim() : "";
  const environmentId = typeof rawContext?.environmentId === "string" ? rawContext.environmentId.trim() : "";
  const filePath = typeof rawContext?.filePath === "string" ? rawContext.filePath.trim() : "";
  const mode = rawContext?.mode === "code" ? "code" : "chat";
  // Keep accepting the former internal labels from already-installed desktop
  // clients, but give the product-facing modes explicit, enforceable meaning.
  const operationMode = rawContext?.operationMode === "build" || rawContext?.operationMode === "inspect" || rawContext?.operationMode === "engineer" || rawContext?.operationMode === "deepops"
    ? rawContext.operationMode
    : rawContext?.operationMode === "plan"
      ? "plan"
      : rawContext?.operationMode === "ask"
      ? "inspect"
      : "deepops";
  const parsedAskFirst = parseAskFirstRules(rawContext?.askFirst);
  if (!parsedAskFirst) return NextResponse.json({ ok: false, error: "invalid_approval_rules" }, { status: 400 });
  const askFirst: readonly AgentAskFirstRule[] = parsedAskFirst;
  if ((repositoryFullName && !parseRepositoryFullName(repositoryFullName)) || branch.length > 240 || /[\0\r\n]/.test(branch)) {
    return NextResponse.json({ ok: false, error: "invalid_workspace_context" }, { status: 400 });
  }
  if (filePath && (!isSafeRepositoryPath(filePath) || /[\r\n]/.test(filePath))) {
    return NextResponse.json({ ok: false, error: "invalid_workspace_context" }, { status: 400 });
  }
  const selectedEnvironment = environmentId
    ? await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true, name: true, tier: true } })
    : null;
  if (environmentId && !selectedEnvironment) {
    return NextResponse.json({ ok: false, error: "invalid_workspace_context" }, { status: 400 });
  }

  async function execute(streaming?: AgentMessageExecutionStream): Promise<Response> {
    streaming?.abortSignal.throwIfAborted();
    const correlationId = idFactory.correlation(`agent_msg_${randomUUID()}`);
    const [currentUserTurn] = await prisma.$transaction([
      prisma.agentConversationTurn.create({ data: { conversationId, role: "user", content: storedMessage } }),
      prisma.agentConversation.update({
        where: { id: conversationId },
        data: {
          title: ownedConversation.title ?? message.replace(/\s+/g, " ").slice(0, 80),
          updatedAt: new Date(),
        },
      }),
    ]);

    streaming?.abortSignal.throwIfAborted();
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId, actorUserId: String(actor.userId), correlationId: String(correlationId),
      kind: "agent.profile_selected", subjectKind: "agent_conversation", subjectId: conversationId,
      summary: `Selected ${profile.label}`,
      detailJson: { agentProfile: profile.id, operationMode, ...(askFirst.length ? { askFirst } : {}), ...(maxDecisionSteps !== undefined ? { maxDecisionSteps } : {}) },
    });
    streaming?.abortSignal.throwIfAborted();
    const invokedSkillId = parseSkillInvocation(message);
    let skillContext: string;
    let inspectionToolNames: readonly string[] | undefined;
    try {
      const resolvedSkills = await resolveInstalledSkillContext(prisma as unknown as AgentSkillRepo, organizationId, invokedSkillId);
      streaming?.abortSignal.throwIfAborted();
      if (!resolvedSkills.ok) {
        const reply = resolvedSkills.error === "unknown_skill"
          ? `/${resolvedSkills.skillId} is not a reviewed V19 skill.`
          : `/${resolvedSkills.skillId} is not enabled for this workspace. Add or enable it under Plugins & Skills first.`;
        await prisma.agentConversationTurn.create({ data: { conversationId, role: "assistant", content: reply } });
        return NextResponse.json({ ok: true, data: { reply, proposal: null } });
      }
      skillContext = resolvedSkills.prompt;
      if (resolvedSkills.invokedSkill?.readOnlyInvocation) inspectionToolNames = resolvedSkills.invokedSkill.toolNames;
    } catch {
      streaming?.abortSignal.throwIfAborted();
      if (invokedSkillId) {
        const reply = "I couldn't verify that skill's workspace installation, so I did not send this request to an AI provider. Try again shortly.";
        await prisma.agentConversationTurn.create({ data: { conversationId, role: "assistant", content: reply } });
        return NextResponse.json({ ok: true, data: { reply, proposal: null } });
      }
      skillContext = "Skills are temporarily unavailable; continue using the fixed governed tool registry only.";
    }

    const priorTurns = await prisma.agentConversationTurn.findMany({
      where: { conversationId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: CONVERSATION_PROMPT_LIMITS.historyTurns + 1,
      select: { id: true, role: true, content: true },
    });
    // The extra row is a sentinel: short retained turns must still disclose
    // that the persisted conversation contains earlier, unseen context.
    const earlierHistoryOmitted = priorTurns.length > CONVERSATION_PROMPT_LIMITS.historyTurns
      || priorTurns.filter(turn => turn.id !== currentUserTurn.id).length > CONVERSATION_PROMPT_LIMITS.historyTurns - 1;
    // Explicitly pin this request even when equal timestamps sort it outside the
    // newest tail. Never re-send the same persisted turn twice.
    const transcript: ConversationTurnInput[] = priorTurns.reverse()
      .filter(turn => turn.id !== currentUserTurn.id)
      .slice(-(CONVERSATION_PROMPT_LIMITS.historyTurns - 1))
      .map(turn => ({ role: turn.role as ConversationTurnInput["role"], content: turn.content }));
    transcript.push({ role: "user", content: storedMessage });
    const effectiveMode = inspectionToolNames ? "inspect" : operationMode;
    const selectedContext = [
      repositoryFullName ? `Repository: ${repositoryFullName}` : null,
      branch ? `Branch: ${branch}` : null,
      selectedEnvironment ? `Environment: ${selectedEnvironment.name} (${selectedEnvironment.tier}, ID ${selectedEnvironment.id})` : null,
      filePath ? `File: ${filePath}` : null,
      `Operation mode: ${effectiveMode}`,
      `Agent profile: ${profile.label}`,
    ].filter((value): value is string => Boolean(value));
    let currentRequestContext: string | undefined;
    if (selectedContext.length > 0 && transcript.length > 0) {
      const instruction = !inspectionToolNames && mode === "code"
        ? "The user selected Edit repository file mode. Read the selected file first. Read every affected existing file before proposing changes. If a change is needed, use commit_github_file for one file or commit_github_files for one coherent multi-file change, with complete updated contents and a clear commit message. Preserve the selected repository and branch. Proposals still require trustworthy review snapshots and separate approval; never claim a write completed before approval. The current operation mode and Agent profile remain permission ceilings."
        : "Use these selections for this request. Do not ask the user to repeat identifiers already selected.";
      currentRequestContext = `${selectedContext.join("\n")}\n${instruction}`;
    }
    // AGENTS.md (or .v19/AGENTS.md, CLAUDE.md) in the selected repository, like Codex and Claude Code.
    if (repositoryFullName && branch && currentRequestContext) {
      const found = await loadProjectInstructions({ organizationId, repositoryFullName, branch }, async path => {
        const read = await executeReadOnlyTool(prisma as unknown as ToolExecutionRepo, organizationId, "read_github_file", { repositoryFullName, branch, path }, {
          principal: { organizationId, userId: String(actor.userId), sessionId: actor.id },
          repo: prisma as unknown as EnrollmentRepo,
        });
        const content = read.ok ? (read.result as { content?: unknown } | null)?.content : undefined;
        return read.ok ? (typeof content === "string" ? { ok: true, content } : { ok: false, error: "unreadable" }) : { ok: false, error: read.error };
      }).catch(() => null);
      if (found) currentRequestContext += `\n\n${projectInstructionsPrompt(found, repositoryFullName, branch)}`;
      streaming?.abortSignal.throwIfAborted();
    }


    const executionContext = await readAgentConversationExecutionContext(request, prisma as unknown as ReleaseOperationPlanRepo, {organizationId,actorUserId:String(actor.userId),sessionId:actor.id}, conversationId);
    streaming?.abortSignal.throwIfAborted();

    const memoryRepo = prisma as unknown as WorkspaceMemoryRepo;
    // What this person asked the Agent to remember in earlier chats; a read failure never blocks the request.
    const personMemory = memoryPrompt(await listMemories(prisma as unknown as MemoryRepo, { organizationId, userId: String(actor.userId) }).catch(() => []));
    const workspaceContext = [workspaceMemoryPrompt(await loadWorkspaceMemory(memoryRepo, organizationId)), personMemory].filter(Boolean).join("\n\n");
    const reviewDeploymentHistory = invokedSkillId === "deployment-history-review";
    const observedEnvironmentIds = new Set<string>();
    const observeAwsEc2 = invokedSkillId === "aws-ec2-observation";
    const requestedAwsAccounts = observeAwsEc2 ? [...new Set(message.match(/\b[0-9]{12}\b/g) ?? [])] : [];
    const selectedAwsAccount = requestedAwsAccounts.length === 1 ? requestedAwsAccounts[0] : undefined;
    let observedAwsConnectionId: string | undefined;
    const grounding = reviewDeploymentHistory
      ? {toolName: "list_environments", args: {}, message: "Resolve the selected workspace environment."}
      : observeAwsEc2
        ? {toolName: "list_cloud_accounts", args: {}, message: "Resolve current workspace AWS connections."}
        : initialRepositoryGrounding({ message, mode, repositoryFullName, branch, filePath });
    const initialToolCall = grounding && (profile.allowedTools === null || profile.allowedTools.includes(grounding.toolName)) ? grounding : undefined;
    const toolsUsedThisTurn: string[] = [];
    // Named so helper agents can reuse the exact same governed, audited tool path.
    const hooks: { readOnly?: Parameters<typeof runDecisionLoop>[0]["executeReadOnlyTool"] } = {};
    const runHelpers = async (args: Record<string, unknown>) => {
      const parsed = parseHelperTasks(args);
      if (!parsed.ok) return { ok: false as const, error: parsed.error };
      const tools = helperToolNames(TOOL_REGISTRY, new Set([...ROUTINE_TOOLS, ...GOAL_TOOLS, ...MEMORY_WRITE_TOOLS]));
      const result = await runHelperAgents(parsed.tasks, async (task, index) => {
        const run = await runDecisionLoop({
          organizationId, userId: String(actor.userId), correlationId: `${correlationId}:helper:${index + 1}`,
          transcript: [{ role: "user", content: task.instruction }],
          workspaceContext, currentRequestContext,
          inspectionToolNames: inspectionToolNames ? tools.filter(name => inspectionToolNames.includes(name)) : tools,
          preferredProvider, preferredModel: selectedModel, operationMode: "inspect", helperRun: true,
          maxDecisionSteps: HELPER_AGENT_STEPS, agentProfile: profile.id,
          executeReadOnlyTool: (name, toolArgs, research) => hooks.readOnly!(name, toolArgs, research),
          isProdEnvironmentTarget: (_name, toolArgs) => isProdEnvironmentTarget(prisma as unknown as ProdEnvironmentCheckRepo, organizationId, toolArgs),
        });
        streaming?.abortSignal.throwIfAborted();
        return run.kind === "final" ? { ok: true as const, answer: run.message } : { ok: false as const, error: run.kind === "error" ? run.error : "helper_cannot_propose_changes" };
      });
      return { ok: true as const, result };
    };
    const outcome = await runDecisionLoop({
      organizationId,
      streaming,
      userId: String(actor.userId),
      correlationId: String(correlationId),
      transcript,
      earlierHistoryOmitted,
      workspaceContext,
      currentRequestContext,
      executionHistoryContext: executionContext,
      skillContext,
      inspectionToolNames,
      preferredProvider,
      preferredModel: selectedModel,
      operationMode: effectiveMode,
      ...(askFirst.length ? { askFirst } : {}),
      maxDecisionSteps: typeof maxDecisionSteps === "number" ? maxDecisionSteps : undefined,
      agentProfile: profile.id,
      initialToolCall,
      ...(images.length ? { images } : {}),
      ...(appScreen ? { appScreen: { ...appScreen, playbooks: await listAgentPlaybooks(organizationId), previewTargets: await agentPreviewTargets(organizationId) } } : {}),
      executeReadOnlyTool: hooks.readOnly = async (toolName, args, research) => {
        toolsUsedThisTurn.push(toolName);
        const historyEnvironmentId = typeof args.environmentId === "string" ? args.environmentId : "";
        const historyScopeMismatch = reviewDeploymentHistory && toolName === "list_deployment_executions" &&
          (!observedEnvironmentIds.has(historyEnvironmentId) || (selectedEnvironment && selectedEnvironment.id !== historyEnvironmentId));
        const awsScopeMismatch = observeAwsEc2 && toolName === "read_aws_inventory"
          && (!observedAwsConnectionId || args.accountId !== observedAwsConnectionId);
        const scopeError = historyScopeMismatch ? "observed_environment_required"
          : awsScopeMismatch ? "observed_aws_account_required" : undefined;
        const result = scopeError
          ? {ok: false as const, error: scopeError}
          : MEMORY_TOOLS.has(toolName)
          ? await executeMemoryTool(prisma as unknown as MemoryRepo, { organizationId, userId: String(actor.userId) }, toolName, args, event => appendAuditEvent(prisma as unknown as AuditEventRepo, {
            organizationId, actorUserId: String(actor.userId), correlationId: String(correlationId), subjectKind: "agent_memory", ...event,
          }).then(() => undefined))
          : toolName === HELPER_AGENT_TOOL
          ? await runHelpers(args)
          : ROUTINE_TOOLS.has(toolName)
          ? await executeRoutineTool(prisma as unknown as RoutineRepo, { organizationId, userId: String(actor.userId), role: actor.role }, toolName, args, event => appendAuditEvent(prisma as unknown as AuditEventRepo, {
            organizationId, actorUserId: String(actor.userId), correlationId: String(correlationId), subjectKind: "agent_routine", ...event,
          }).then(() => undefined))
          : GOAL_TOOLS.has(toolName)
          ? await executeGoalTool(prisma as unknown as GoalRepo, { organizationId, userId: String(actor.userId), role: actor.role }, toolName, args, event => appendAuditEvent(prisma as unknown as AuditEventRepo, {
            organizationId, actorUserId: String(actor.userId), correlationId: String(correlationId), subjectKind: "agent_goal", ...event,
          }).then(() => undefined))
          : await executeReadOnlyTool(prisma as unknown as ToolExecutionRepo, organizationId, toolName, args, {
            principal: { organizationId, userId: String(actor.userId), sessionId: actor.id },
            repo: prisma as unknown as EnrollmentRepo,
          }, ...(research ? [research] as const : [] as const));
        if (observeAwsEc2 && toolName === "list_cloud_accounts") {
          const catalogue = result.ok ? result.result as {kind?: unknown; accounts?: unknown} | null : null;
          const matches = selectedAwsAccount && catalogue?.kind === "aws_connection_catalog" && Array.isArray(catalogue.accounts)
            ? catalogue.accounts.filter(row => row?.accountId === selectedAwsAccount) : [];
          const connection = matches.length === 1 ? matches[0] : null;
          observedAwsConnectionId = connection?.connected === true && connection.revokedAt === null
            && typeof connection.id === "string" && connection.id ? connection.id : undefined;
        }
        if (reviewDeploymentHistory && toolName === "list_environments") {
          observedEnvironmentIds.clear();
          if (result.ok && Array.isArray(result.result)) {
            for (const row of result.result) {
              if (row && typeof row.id === "string") observedEnvironmentIds.add(row.id);
            }
          }
        }
        if (result.ok) await rememberToolContext(memoryRepo, organizationId, args).catch(() => undefined);
        // Every tool call — including read-only ones — gets its own audit
        // row, immediately marked executed, so "what did the agent look
        // at" is as visible in the trail as "what did it change."
        await prisma.agentActionProposal.create({
          data: {
            organizationId, conversationId, proposedByUserId: String(actor.userId),
            toolName, argsJson: args as Prisma.InputJsonValue, riskLevel: "low",
            status: result.ok ? "executed" : "failed",
            resultJson: result.ok ? (result.result as Prisma.InputJsonValue) : undefined,
            errorMessage: result.ok ? null : result.error,
            executedAt: new Date(),
          },
        });
        if (toolName === "read_aws_inventory" && result.ok && isBoundedAwsObservation(result.result)) {
          await prisma.agentConversationTurn.create({ data: {
            conversationId, role: "tool_result",
            content: JSON.stringify({ ...result.result, provenance: "Incomplete observation at observedAt; not snapshot, approval, plan or execution evidence. Historical observations do not establish current connection access." }),
          } });
        }
        return result;
      },
      isProdEnvironmentTarget: (toolName, args) => isProdEnvironmentTarget(prisma as unknown as ProdEnvironmentCheckRepo, organizationId, args),
      // Build mode: development writes on the Agent's own v19/* branches run
      // now, for members who may write to GitHub. The decision loop's pure
      // devSandbox kernel decides which writes qualify; everything else is
      // still returned as a proposal for a person to approve.
      ...(effectiveMode === "build" && actor.credentialKind === "desktop_session" && actor.capabilities.includes("github:write") ? {
        executeDevWrite: async (toolName: string, args: Record<string, unknown>) => {
          toolsUsedThisTurn.push(toolName);
          const signal = streaming?.abortSignal ?? request.signal;
          // Shipping tools carry their own per-commit approval gate (lib/axiom/agentRuntime/agentShipping.ts).
          const shipping = SELF_GATED_SHIPPING_TOOLS.has(toolName);
          const reviewed = shipping ? { ok: true as const, args } : await prepareProposalArgsForReview(organizationId, toolName, args, prisma, signal);
          const result = shipping
            ? (toolName === "deploy_hosting_app"
              ? await deployHostingAppForAgent({ organizationId, userId: String(actor.userId), args, operationId: `agent_deploy_${randomUUID()}` })
              : await mergePullRequestForAgent({ organizationId, userId: String(actor.userId), args }))
            : reviewed.ok
            ? await executeApprovedAction(prisma as unknown as ActionExecutionRepo, organizationId, toolName, reviewed.args, String(actor.userId), `agent_dev_write_${randomUUID()}`)
            : { ok: false as const, error: reviewed.error };
          const recordedArgs = reviewed.ok ? reviewed.args : args;
          await prisma.agentActionProposal.create({
            data: {
              organizationId, conversationId, proposedByUserId: String(actor.userId),
              toolName, argsJson: recordedArgs as Prisma.InputJsonValue, riskLevel: "medium",
              status: result.ok ? "executed" : "failed",
              resultJson: result.ok ? (result.result as Prisma.InputJsonValue) : undefined,
              errorMessage: result.ok ? null : result.error,
              executedAt: new Date(),
              actionDigest: agentActionDigest({ organizationId, conversationId, proposedByUserId: String(actor.userId), toolName, args: recordedArgs }),
              passport: buildChangePassport({ origin: "v19_agent", agent: profile.id, model: selectedModel ?? null, tools: [...toolsUsedThisTurn], ownerUserId: String(actor.userId), createdAt: new Date() }) as unknown as Prisma.InputJsonValue,
            },
          });
          await appendAuditEvent(prisma as unknown as AuditEventRepo, {
            organizationId, actorUserId: String(actor.userId), correlationId: String(correlationId),
            kind: result.ok ? "agent.dev_write_executed" : "agent.dev_write_failed", subjectKind: "agent_conversation", subjectId: conversationId,
            summary: `Build mode ${toolName.replaceAll("_", " ")} on ${typeof args.repositoryFullName === "string" ? args.repositoryFullName : typeof args.appId === "string" ? `hosted app ${args.appId}` : "repository"}`,
            detailJson: { toolName, branch: args.branch ?? args.newBranchName ?? args.head ?? null, ok: result.ok, ...(result.ok ? {} : { error: result.error }) },
          }).catch(() => undefined);
          if (result.ok) await rememberToolContext(memoryRepo, organizationId, recordedArgs).catch(() => undefined);
          return result;
        },
      } : {}),
    });

    streaming?.abortSignal.throwIfAborted();
    if (outcome.kind === "final") {
      await prisma.agentConversationTurn.create({ data: { conversationId, role: "assistant", content: outcome.message } });
      return NextResponse.json({ ok: true, data: { reply: outcome.message, proposal: null, usage: outcome.usage ?? null, receiptRef: String(correlationId), ...(outcome.continuable ? { continuable: true } : {}) } });
    }

    if (outcome.kind === "app_control") {
      // Recorded like any Agent action so the run is visible in history and audit. It is
      // "awaiting_app" until the desktop reports what actually happened on screen.
      await prisma.agentConversationTurn.create({ data: { conversationId, role: "assistant", content: outcome.message } });
      streaming?.abortSignal.throwIfAborted();
      const args = { plan: outcome.plan, mode: outcome.mode, ...(outcome.playbook ? { playbook: outcome.playbook } : {}) };
      const run = await prisma.agentActionProposal.create({
        data: {
          organizationId, conversationId, proposedByUserId: String(actor.userId),
          toolName: APP_CONTROL_TOOL, argsJson: args as unknown as Prisma.InputJsonValue, riskLevel: "low", status: "awaiting_app",
          actionDigest: agentActionDigest({ organizationId, conversationId, proposedByUserId: String(actor.userId), toolName: APP_CONTROL_TOOL, args }),
          passport: buildChangePassport({ origin: "v19_agent", agent: profile.id, model: selectedModel ?? null, tools: [...toolsUsedThisTurn, APP_CONTROL_TOOL], ownerUserId: String(actor.userId), createdAt: new Date() }) as unknown as Prisma.InputJsonValue,
        },
      });
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId, actorUserId: String(actor.userId), correlationId: String(correlationId),
        kind: "agent.app_control_planned", subjectKind: "agent_conversation", subjectId: conversationId,
        summary: outcome.playbook ? `Agent is running the playbook "${outcome.playbook}"` : `Agent planned ${outcome.plan.steps.length} app step${outcome.plan.steps.length === 1 ? "" : "s"}: ${outcome.plan.summary}`,
        detailJson: { runId: run.id, mode: outcome.mode, playbook: outcome.playbook ?? null, view: appScreen?.snapshot.view ?? null, steps: outcome.plan.steps.map(step => step.action === "open_view" ? `open_view:${step.view}` : step.action === "wait" ? "wait" : step.action === "preview" ? `preview:${step.host}${step.path}` : `${step.action}:${step.target}`) },
      }).catch(() => undefined);
      return NextResponse.json({ ok: true, data: { reply: outcome.message, proposal: null, usage: outcome.usage ?? null, receiptRef: String(correlationId), appRun: { id: run.id, mode: outcome.mode, plan: outcome.plan } } });
    }

    if (outcome.kind === "proposal") {
      // An AI-proposed target is not a replacement for the operator's current
      // code selection. Refuse drift rather than rewriting content to a target
      // the model did not inspect; ordinary approval remains a separate gate.
      const editsCode = outcome.toolName === "commit_github_file" || outcome.toolName === "commit_github_files";
      if (mode === "code" && editsCode && (
        repositoryFullName && outcome.args.repositoryFullName !== repositoryFullName ||
        branch && outcome.args.branch !== branch
      )) {
        const reply = "The code proposal did not match your selected repository and branch, so no action was proposed. Keep the intended target selected and request the change again.";
        await prisma.agentConversationTurn.create({ data: { conversationId, role: "assistant", content: reply } });
        return NextResponse.json({ ok: true, data: { reply, proposal: null, usage: outcome.usage ?? null, receiptRef: String(correlationId), issue: "request_failed" } });
      }
      const reviewed = await prepareProposalArgsForReview(organizationId, outcome.toolName, outcome.args, prisma, streaming?.abortSignal ?? request.signal);
      if (!reviewed.ok) {
        streaming?.abortSignal.throwIfAborted();
        const reply = `I couldn't prepare a trustworthy approval preview, so no action was proposed. ${reviewed.error}`;
        await prisma.agentConversationTurn.create({ data: { conversationId, role: "assistant", content: reply } });
        return NextResponse.json({ ok: true, data: { reply, proposal: null, usage: outcome.usage ?? null, receiptRef: String(correlationId), issue: "request_failed" } });
      }
      streaming?.abortSignal.throwIfAborted();
      await rememberToolContext(memoryRepo, organizationId, reviewed.args).catch(() => undefined);
      streaming?.abortSignal.throwIfAborted();
      await prisma.agentConversationTurn.create({ data: { conversationId, role: "assistant", content: outcome.message } });
      streaming?.abortSignal.throwIfAborted();
      const proposal = await prisma.agentActionProposal.create({
        data: {
          organizationId, conversationId, proposedByUserId: String(actor.userId),
          toolName: outcome.toolName, argsJson: reviewed.args as Prisma.InputJsonValue, riskLevel: outcome.riskLevel, status: "proposed",
          approvalExpiresAt: approvalExpiry(),
          actionDigest: agentActionDigest({ organizationId, conversationId, proposedByUserId: String(actor.userId), toolName: outcome.toolName, args: reviewed.args }),
          // Change passport: requested model (never guessed), tools used this turn plus the proposed tool, and the requester as owner.
          passport: buildChangePassport({ origin: "v19_agent", agent: profile.id, model: selectedModel ?? null, tools: [...toolsUsedThisTurn, outcome.toolName], ownerUserId: String(actor.userId), createdAt: new Date() }) as unknown as Prisma.InputJsonValue,
        },
      });
      return NextResponse.json({
        ok: true,
        data: {
          reply: outcome.message,
          proposal: { id: proposal.id, requiresIndependentReviewer: true, toolName: proposal.toolName, argsJson: proposal.argsJson, riskLevel: proposal.riskLevel, status: proposal.status },
          usage: outcome.usage ?? null, receiptRef: String(correlationId),
        },
      });
    }

    const reply = AI_ERROR_MESSAGES[outcome.error] ?? "Something went wrong processing that request.";
    await prisma.agentConversationTurn.create({ data: { conversationId, role: "assistant", content: reply } });
    return NextResponse.json({ ok: true, data: { reply, proposal: null, usage: outcome.usage ?? null, receiptRef: String(correlationId), issue: isAgentMessageIssue(outcome.error) ? outcome.error : "request_failed" } });
  }
  return request.headers.get("accept")?.split(",").some(type => type.trim() === AGENT_STREAM_CONTENT_TYPE)
    ? agentMessageHttpStream(request.signal, stream => execute(stream), {toolActivity: Array.isArray(body?.streamFeatures) && body.streamFeatures.includes(AGENT_TOOL_ACTIVITY_FEATURE)})
    : execute();
}
