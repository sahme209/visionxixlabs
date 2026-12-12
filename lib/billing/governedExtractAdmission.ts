import { assertTextAdmissionPolicy, pinTextAdmissionPolicy, type TextAdmissionPolicyRequirement } from "@/lib/ai/textAdmissionPolicy";
import {codingClaimBinding,reserveQuotedCodingCall,dispatchQuotedCodingCall} from "@/lib/workforce/pipelines/codingRunReservation";
import {prepareCodingRequestEnvelope,quoteCodingRequest,consumeCodingManagerQuoteForRequest,type CodingManagerQuote} from "@/lib/ai/codingRequestQuote";
import {reserveCodingCall,dispatchCodingCall,releaseCodingCall,lockCodingFinancial,linkCodingUsage,type CodingRunClaim} from "@/lib/workforce/pipelines/codingRunReservation";
import {recordAttributedUsageV2} from "./newTestSubscription/usageAllocationIO";
import { boundedAIInput, boundedStructuredAIInput } from "@/lib/ai/inputByteBound";
import type { AgentImage } from "@/lib/ai/agentImages";
import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@/lib/prismaClient";
import type { AIStructuredResponse } from "@/lib/ai/AIProvider";
import { prisma } from "@/lib/db";
import { claimLegacyAICreditDispatch, releaseAICreditReservation, reserveAICredits, type AICreditReservationResult } from "./aiCreditReservation";
import { denyIsolatedExternalIO } from "./isolatedApplication/runtime";
import { claimNewTestBillableDispatch } from "./newTestSubscription/usageAllocationIO";
import { recordAIUsageEvent, recordReservedAIUsageEventV2, type RecordAIUsageInput } from "./recordAIUsageEvent";
import { AICreditAdmissionRefusal } from "./aiCreditAdmissionRefusal";
import { prepareSmallSonnetRequest, smallSonnetReservation, smallSonnetReservationEvidence, authorizeSmallSonnetDispatch, type SmallSonnetRequest } from "./smallSonnetRequest";
import { prepareSmallSonnet55Request, smallSonnet55Reservation, smallSonnet55ReservationEvidence, authorizeSmallSonnet55Dispatch, SMALL_SONNET_55_MODEL, type SmallSonnet55Request } from "./smallSonnet55Request";
import { requestReservationCents } from "./requestReservationCents";
import { settleGatewayGenerationInTransaction, type GatewayUsageTransaction } from "./reconcileGatewayUsage";

type Scope = Readonly<{ organizationId: string; userId: string; correlationId: string; source?: "coding_proposal" | "releaseops" | "tenant_insights" | "workflow_translator"; codingRunClaim?: CodingRunClaim; codingPhase?: "initial"|"refinement"; codingModel?: string; textPolicy?: TextAdmissionPolicyRequirement }>;
declare const admissionBrand: unique symbol;
/** No serializable flag or constructor. Only a committed durable claim mints it. */
export type GovernedExtractAdmission = { readonly [admissionBrand]: true };
export type GovernedAIAdmission = GovernedExtractAdmission;
type Task = "generate_text" | "extract_structured_data";
type AdmissionResult = { ok: true; admission: GovernedAIAdmission } | { ok: false; error: Extract<AICreditReservationResult, { ok: false }>["error"] | "request_already_reserved" };
type InternalAdmissionResult = AdmissionResult | { ok: false; error: "byok_direct_unavailable" };
const admissions = new WeakMap<object, Readonly<{ scope: Scope; reservationId: string; v2: boolean; task: Task; small?: SmallSonnetRequest; small55?: SmallSonnet55Request; codingManager?: CodingManagerQuote; textPolicy?: TextAdmissionPolicyRequirement; byokDirect?: true }>>();
function deny(): never { throw new Error("governed_extract_admission_unavailable"); }

export function governedExtractReservationKey(scope: Scope): string {
  return "agent_extract_" + createHash("sha256").update(JSON.stringify(["axiom-governed-extract-v1", scope.organizationId, scope.userId, scope.correlationId])).digest("hex");
}

export async function admitGovernedExtract(input: Scope, request?: { model: string; text: string; schemaHint: string; images?: readonly AgentImage[] }, abortSignal?: AbortSignal): Promise<GovernedExtractAdmission> {
  abortSignal?.throwIfAborted();
  if (request) boundedStructuredAIInput(request.text, request.schemaHint);
  const small55 = request?.model === SMALL_SONNET_55_MODEL ? await prepareSmallSonnet55Request(input, request, abortSignal) : undefined;
  abortSignal?.throwIfAborted();
  // Exact55 uses a separate reviewed wire contract. An invalid quote cannot fall back.
  if (request?.model === SMALL_SONNET_55_MODEL && !small55) deny();
  const small = request && !small55 ? await prepareSmallSonnetRequest(input, request, abortSignal) : undefined;
  abortSignal?.throwIfAborted();
  const result = await reserveAndClaim(input, governedExtractReservationKey(input), "extract_structured_data", small, abortSignal, small55);
  if (!result.ok) {
    if (result.error === "ai_credit_pool_exhausted" || result.error === "ai_workspace_budget_exceeded" || result.error === "ai_credit_invoice_overdue") {
      throw new AICreditAdmissionRefusal(result.error);
    }
    deny();
  }
  return result.admission;
}

/** The generic route retains its validated public header key and error mapping.
 * Task selection and v2 classification are server-owned, never body flags. */
export function admitAIText(input: Scope & { idempotencyKey: string }, payload?: { prompt: string; system?: string }): Promise<AdmissionResult> {
  if (payload) boundedAIInput(payload.prompt, payload.system);
  const textPolicy = pinTextAdmissionPolicy(input.textPolicy);
  // Without a direct hold the internal-only direct refusal can't occur.
  return reserveAndClaim({ ...input, textPolicy }, input.idempotencyKey, "generate_text") as Promise<AdmissionResult>;
}

/** Separate server-owned mode. Unqualified quotes refuse before any hold; never
 * silently fall back to the default fixed-hold entry point. */
export async function admitQuotedAIText(input: Scope & { idempotencyKey: string }, payload: {prompt:string;system?:string}): Promise<AdmissionResult> {
  if(input.source !== "coding_proposal") deny();
  const binding = codingClaimBinding(input.codingRunClaim,input);
  const preparedPayload=boundedAIInput(payload.prompt,payload.system);
  const prepared=prepareCodingRequestEnvelope({organizationId:binding.organizationId,userId:binding.actorId,correlationId:binding.correlationId,runId:binding.runId,stageRunId:binding.stageRunId,claimGeneration:binding.generation,phase:input.codingPhase,idempotencyKey:input.idempotencyKey,task:"generate_text",model:input.codingModel,...preparedPayload,temperature:0.2,maxOutputTokens:4096,maxRetries:0,adapterContract:"coding_gateway_text_v1",routing:{only:["anthropic"],thinking:"disabled",region:"default",cache:"none"}});
  const quote=quoteCodingRequest(prepared);
  const scope=Object.freeze({organizationId:input.organizationId,userId:input.userId,correlationId:input.correlationId,source:"coding_proposal" as const});
  const reserved=await reserveQuotedCodingCall(prisma,input.codingRunClaim,scope,{idempotencyKey:input.idempotencyKey,phase:input.codingPhase!,prepared,quote});
  if(reserved.reused)deny();
  try { denyIsolatedExternalIO(); } catch(error) { await releaseCodingCall(prisma,input.codingRunClaim,scope,reserved.callId);throw error; }
  const {managerQuote}=await dispatchQuotedCodingCall(prisma,input.codingRunClaim,scope,reserved.callId,prepared,reserved.quoteReservation);
  const capability=Object.freeze({}) as GovernedAIAdmission;
  admissions.set(capability,Object.freeze({scope,reservationId:reserved.reservation.id,v2:reserved.allocationPolicy === "axiom_test_anniversary_v2",task:"generate_text",codingManager:managerQuote}));
  return {ok:true,admission:capability};
}

async function reserveAndClaim(input: Scope, idempotencyKey: string, task: Task, small?: SmallSonnetRequest, abortSignal?: AbortSignal, small55?: SmallSonnet55Request, byokDirectHoldCents?: number): Promise<InternalAdmissionResult> {
  const scope = Object.freeze({ organizationId: input.organizationId, userId: input.userId, correlationId: input.correlationId, ...(input.source ? { source: input.source } : {}) });
  if (![scope.organizationId, scope.userId, scope.correlationId].every(v => typeof v === "string" && v.length > 0 && v.length <= 1024)) deny();
  const reserved = input.source === "coding_proposal"
    ? await reserveCodingCall(prisma,input.codingRunClaim,scope,{idempotencyKey,phase:input.codingPhase!,model:input.codingModel!,estimatedCents:requestReservationCents()})
    : await reserveAICredits(prisma, { organizationId: scope.organizationId, idempotencyKey, reservedCents: byokDirectHoldCents ?? (small55 ? smallSonnet55Reservation(small55, scope) : small ? smallSonnetReservation(small, scope) : requestReservationCents()), correlationId: scope.correlationId, ...(small ? { smallAgentRequest: small } : {}), ...(small55 ? { smallAgent55Request: small55 } : {}) });
  if (!reserved.ok) return reserved;
  if (reserved.reused) return { ok: false, error: "request_already_reserved" };
  // The direct BYOK lane settles inline on the legacy ledger only. Other
  // allocation policies release this hold before any dispatch claim.
  if (byokDirectHoldCents !== undefined && (reserved.allocationPolicy === "axiom_test_anniversary_v2" || "callId" in reserved)) {
    await releaseAICreditReservation(prisma, scope.organizationId, reserved.reservation.id);
    return { ok: false, error: "byok_direct_unavailable" };
  }
  if (small55 && !reserved.small55RequestApplied) deny();
  try {
    // This denial is before any durable dispatch claim or possible SDK byte.
    // It is the sole safe release path, preserving the isolated app contract.
    abortSignal?.throwIfAborted();
    denyIsolatedExternalIO();
  } catch (error) {
    if ("callId" in reserved && typeof reserved.callId === "string") await releaseCodingCall(prisma,input.codingRunClaim,scope,reserved.callId);
    else await releaseAICreditReservation(prisma, scope.organizationId, reserved.reservation.id);
    throw error;
  }
  const v2 = reserved.allocationPolicy === "axiom_test_anniversary_v2";
  const claimed = "callId" in reserved && typeof reserved.callId === "string" ? await dispatchCodingCall(prisma,input.codingRunClaim,scope,reserved.callId,input.codingModel!, input.textPolicy) : await prisma.$transaction(async tx => {
    if (task === "generate_text") {
      // Follow the existing member lock before policy/financial claim. Recheck
      // policy after the member wait rather than trusting the route snapshot.
      await tx.$queryRawUnsafe('SELECT "userId" FROM "OrgMembership" WHERE "userId"=$1 AND "organizationId"=$2 FOR SHARE', scope.userId, scope.organizationId);
      await assertTextAdmissionPolicy(tx, scope.organizationId, pinTextAdmissionPolicy(input.textPolicy));
    }
    return v2 ? claimNewTestBillableDispatch(tx, scope, reserved.reservation.id)
      : claimLegacyAICreditDispatch(tx, scope, reserved.reservation.id);
  }, { isolationLevel: "Serializable" });
  if (!claimed) deny();
  const capability = Object.freeze({}) as GovernedExtractAdmission;
  admissions.set(capability, Object.freeze({ scope, reservationId: reserved.reservation.id, v2, task, ...(byokDirectHoldCents !== undefined ? { byokDirect: true as const } : {}), ...(input.textPolicy ? { textPolicy: pinTextAdmissionPolicy(input.textPolicy) } : {}), ...(small && reserved.smallRequestApplied ? { small } : {}), ...(small55 ? { small55 } : {}) }));
  return { ok: true, admission: capability };
}

type ExtractUsage = Pick<AIStructuredResponse<unknown>, "provider" | "model" | "usage" | "gatewayGenerationId">;
/** Manager consumes before the first SDK call. Scope mismatch burns authority;
 * a copied/forged/reused handle can never disable its ordinary eager writer. */
export function consumeGovernedExtractAdmission(capability: GovernedExtractAdmission, binding: { organizationId?: string; correlationId?: string; model?: string; maxTokens?: number }, payload?: { text: string; schemaHint: string; images?: readonly AgentImage[] }) {
  return consumeAdmission(capability, binding, "extract_structured_data", payload);
}

/** Preparation failures burn only in-process authority. The durable claimed
 * hold remains unknown; this never refunds, releases or reconstructs a call. */
export function discardGovernedAIAdmission(capability: GovernedAIAdmission): void {
  admissions.delete(capability);
}

export function consumeGovernedTextAdmission(capability: GovernedAIAdmission, binding: { organizationId?: string; correlationId?: string;model?:string;maxTokens?:number;temperature?:number }, payload?: {prompt:string;system?:string}) {
  return consumeAdmission(capability, binding, "generate_text", payload);
}

function consumeAdmission(capability: GovernedAIAdmission, binding: { organizationId?: string; correlationId?: string; model?: string; maxTokens?: number;temperature?:number }, task: Task, payload?: { text: string; schemaHint: string; images?: readonly AgentImage[] }|{prompt:string;system?:string}) {
  const admission = admissions.get(capability);
  admissions.delete(capability);
  if (!admission || admission.byokDirect || admission.task !== task || binding.organizationId !== admission.scope.organizationId || binding.correlationId !== admission.scope.correlationId) deny();
  const { scope, reservationId, v2 } = admission;
  if (admission.textPolicy && binding.model !== admission.textPolicy.model) deny();
  const codingDispatch=admission.codingManager
    ? consumeCodingManagerQuoteForRequest(admission.codingManager,{...binding,...(payload && "prompt" in payload ? payload : deny()),model:binding.model ?? deny()},Date.now())
    : undefined;
  const reservationEvidence = admission.small55 ? smallSonnet55ReservationEvidence(admission.small55, scope) : admission.small ? smallSonnetReservationEvidence(admission.small, scope) : undefined;
  const smallAgentDispatch = admission.small
    ? authorizeSmallSonnetDispatch(admission.small, { ...scope, model: binding.model, maxTokens: binding.maxTokens, ...((payload && "text" in payload ? payload : undefined) ?? deny()) })
    : undefined;
  const smallAgent55Dispatch = admission.small55
    ? authorizeSmallSonnet55Dispatch(admission.small55, { ...scope, model: binding.model, maxTokens: binding.maxTokens, ...((payload && "text" in payload ? payload : undefined) ?? deny()) })
    : undefined;
  let recorded = false;
  return Object.freeze({
    ...(codingDispatch ? {codingDispatch} : {}),
    async assertCurrentPolicy(): Promise<void> {
      if (admission.textPolicy) await prisma.$transaction(tx => assertTextAdmissionPolicy(tx, scope.organizationId, admission.textPolicy!), { isolationLevel: "Serializable" });
    },
    textPolicyBound: admission.textPolicy !== undefined,
    ...(smallAgentDispatch ? { smallAgentDispatch } : {}),
    ...(smallAgent55Dispatch ? { smallAgent55Dispatch } : {}),
    async record(result: ExtractUsage): Promise<void> {
      if (recorded) deny();
      recorded = true;
      // Current production inference is Gateway-only. Missing/uncertain usage,
      // SDK/write errors and unsupported providers retain dispatch_unknown.
      if (admission.small55 && result.model !== SMALL_SONNET_55_MODEL) deny();
      const usage = result.usage;
      if (result.provider !== "vercel_gateway" || !result.model || !result.gatewayGenerationId || !usage || ![usage.promptTokens, usage.completionTokens].every(n => Number.isSafeInteger(n) && n! >= 0)) deny();
      const input: RecordAIUsageInput = {
        organizationId: scope.organizationId, triggeredBy: scope.userId, correlationId: scope.correlationId,
        provider: result.provider, model: result.model, externalUsageId: result.gatewayGenerationId,
        inputTokens: usage.promptTokens!, outputTokens: usage.completionTokens!, metadata: { ...(task === "generate_text" ? { route: scope.source === "coding_proposal" ? "pipeline/code_propose" : scope.source === "releaseops" ? "releaseops/instrumented_fetcher" : scope.source === "tenant_insights" ? "api/insights/tenant" : scope.source === "workflow_translator" ? "api/workflows/translate" : "api/ai/generate" } : { task: "extract_structured_data" }), ...(reservationEvidence ? { reservationPolicy: reservationEvidence } : {}) },
      };
      if (v2) {
        const saved = scope.source === "coding_proposal" ? await prisma.$transaction(async tx => {
          await lockCodingFinancial(tx,reservationId);
          const saved = await recordAttributedUsageV2(tx,reservationId,input,null);
          if(!saved.recorded || !saved.usageEventId)deny();
          await linkCodingUsage(tx,reservationId,saved.usageEventId,input.externalUsageId!);
          return saved;
        },{isolationLevel:"Serializable"}) : await recordReservedAIUsageEventV2(input, reservationId);
        if (!saved.recorded || !saved.usageEventId) deny();
      } else {
        await prisma.$transaction(async tx => {
          if(scope.source === "coding_proposal")await lockCodingFinancial(tx,reservationId);
          const holds = await tx.$queryRawUnsafe<Array<{ id: string; organizationId: string; status: string; usageEventId: string | null }>>('SELECT id,"organizationId",status,"usageEventId" FROM "AIUsageReservation" WHERE id=$1 AND "organizationId"=$2 FOR UPDATE', reservationId, scope.organizationId);
          const hold = holds[0];
          if (holds.length !== 1 || !hold || hold.id !== reservationId || hold.organizationId !== scope.organizationId || hold.status !== "dispatch_unknown" || hold.usageEventId !== null) deny();
          // Never claim an existing generation, including a same-tenant unbound
          // or previously billed event. Unique CREATE below also fences races.
          if (await tx.usageEvent.findUnique({ where: { externalUsageId: input.externalUsageId } })) deny();
          const writer = { usageEvent: {
            upsert: (args: Prisma.UsageEventUpsertArgs) => tx.usageEvent.create({ data: args.create }),
          } } as unknown as Pick<Prisma.TransactionClient, "usageEvent">;
          const saved = await recordAIUsageEvent(input, writer);
          if (!saved.recorded || !saved.usageEventId) deny();
          const linked = await tx.aIUsageReservation.updateMany({ where: { id: reservationId, organizationId: scope.organizationId, status: "dispatch_unknown", usageEventId: null }, data: { status: "pending_settlement", usageEventId: saved.usageEventId } });
          if (linked.count !== 1) deny();
          if(scope.source === "coding_proposal")await linkCodingUsage(tx,reservationId,saved.usageEventId,input.externalUsageId!);
        }, { isolationLevel: "Serializable" });
      }
    },
  });
}

/**
 * Bring your own Anthropic key, called directly (lib/ai/providers/anthropicByokDirect.ts).
 * The hold is only the 10% platform fee: nothing in this lane can run on V19's
 * own provider keys. Returns undefined when this workspace's ledger cannot use
 * the direct lane; the caller then keeps the ordinary Gateway path.
 */
export async function admitByokDirectExtract(input: Scope, holdCents: number, abortSignal?: AbortSignal): Promise<GovernedExtractAdmission | undefined> {
  abortSignal?.throwIfAborted();
  if (input.source || !Number.isSafeInteger(holdCents) || holdCents < 1) deny();
  const result = await reserveAndClaim(input, governedExtractReservationKey(input), "extract_structured_data", undefined, abortSignal, undefined, holdCents);
  if (!result.ok) {
    if (result.error === "byok_direct_unavailable") return undefined;
    if (result.error === "ai_credit_pool_exhausted" || result.error === "ai_workspace_budget_exceeded" || result.error === "ai_credit_invoice_overdue") {
      throw new AICreditAdmissionRefusal(result.error);
    }
    deny();
  }
  return result.admission;
}

/** Consumes a direct-lane admission once. record() writes the usage event and
 * settles the fee in one transaction: there is no Gateway receipt to wait for. */
export function consumeByokDirectAdmission(capability: GovernedExtractAdmission, binding: { organizationId: string; correlationId: string }) {
  const admission = admissions.get(capability);
  admissions.delete(capability);
  if (!admission || !admission.byokDirect || admission.v2 || admission.task !== "extract_structured_data" || binding.organizationId !== admission.scope.organizationId || binding.correlationId !== admission.scope.correlationId) deny();
  const { scope, reservationId } = admission;
  let recorded = false;
  return Object.freeze({
    async record(result: { provider?: "anthropic" | "openai"; messageId: string; gatewayModel: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; listCostCents: number; listCostMicroUsd?: number }): Promise<void> {
      if (recorded) deny();
      recorded = true;
      const counts = [result.inputTokens, result.outputTokens, result.cacheReadTokens, result.listCostCents];
      const provider = result.provider ?? "anthropic";
      if (!(provider === "openai" ? /^resp_[A-Za-z0-9_-]{1,200}$/ : /^msg_[A-Za-z0-9_-]{1,200}$/).test(result.messageId) || !result.gatewayModel || !counts.every(n => Number.isSafeInteger(n) && n >= 0)) deny();
      if (result.listCostMicroUsd !== undefined && !(Number.isSafeInteger(result.listCostMicroUsd) && result.listCostMicroUsd >= 0)) deny();
      await prisma.$transaction(async tx => {
        const holds = await tx.$queryRawUnsafe<Array<{ id: string; organizationId: string; status: string; usageEventId: string | null }>>('SELECT id,"organizationId",status,"usageEventId" FROM "AIUsageReservation" WHERE id=$1 AND "organizationId"=$2 FOR UPDATE', reservationId, scope.organizationId);
        const hold = holds[0];
        if (holds.length !== 1 || !hold || hold.status !== "dispatch_unknown" || hold.usageEventId !== null) deny();
        if (await tx.usageEvent.findUnique({ where: { externalUsageId: result.messageId } })) deny();
        const event = await tx.usageEvent.create({ data: {
          organizationId: scope.organizationId, externalUsageId: result.messageId, eventKind: "ai_invocation",
          provider: `${provider}_byok`, model: result.gatewayModel,
          inputTokens: result.inputTokens, outputTokens: result.outputTokens, cachedReadTokens: result.cacheReadTokens,
          costCents: 0, billedCents: 0, billingStatus: "pending",
          triggeredBy: scope.userId, correlationId: scope.correlationId,
          metadata: { task: "extract_structured_data", costSource: `${provider}_byok_direct`, listCostCents: result.listCostCents, ...(result.listCostMicroUsd !== undefined ? { listCostMicroUsd: result.listCostMicroUsd } : {}) },
        } });
        const linked = await tx.aIUsageReservation.updateMany({ where: { id: reservationId, organizationId: scope.organizationId, status: "dispatch_unknown", usageEventId: null }, data: { status: "pending_settlement", usageEventId: event.id } });
        if (linked.count !== 1) deny();
        // Same settlement as a Gateway BYOK receipt: V19's provider cost is zero
        // and the wallet pays 10% of list price, never more than the hold.
        await settleGatewayGenerationInTransaction(tx as unknown as GatewayUsageTransaction, { id: event.id, externalUsageId: result.messageId, metadata: event.metadata }, {
          id: result.messageId, totalCost: 0, model: result.gatewayModel, providerName: provider,
          promptTokens: result.inputTokens, completionTokens: result.outputTokens, cachedTokens: result.cacheReadTokens,
          isByok: true, upstreamInferenceCost: result.listCostCents / 100,
        });
      }, { isolationLevel: "Serializable" });
    },
  });
}
