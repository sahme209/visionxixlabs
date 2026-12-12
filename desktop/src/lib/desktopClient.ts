import type { SlotData, TicketList, TicketPreview } from "../../../lib/changeTickets/v19/ticketPresentation";
import type { MemberStart } from "../../../lib/onboarding/memberStart";
import type { SecretsOverview } from "../../../lib/secrets/secretsViews";
import type { CiAttempt } from "../../../lib/ci/ciKernel";
import type { DecisionItem } from "../../../lib/needsYou/otherDecisions";
import type { InV19Strip } from "../../../lib/services/inV19";
import type { WorkspaceHealthScene } from "../../../lib/security/workspaceHealth";
import type { AppControlPlan, AppControlStep, AppPlaybook, AppRunReport, AppSnapshot } from "../../../lib/axiom/agentRuntime/appControl";
import type { GatewayLookPhase, PreviewScreenshotView, PreviewTarget, PreviewVisitView } from "../../../lib/preview/previewKernel";
import type { RetentionViewData } from "../../../lib/audit/retentionShared";
import type { EvidenceDeliveryView, EvidenceScheduleView } from "../../../lib/compliance/evidenceScheduleShared";
import { batchHistoryPageSchema, type BatchHistoryCursor, type BatchHistoryPage } from "../../../lib/desktop/batchHistoryContract";
import { releaseClosureEvidenceSchema, type ReleaseClosureEvidence } from "../../../lib/tauri/releaseClosureEvidence";
import { deploymentRequestSummarySchema, savedReleaseLocatorSchema, type DeploymentRequestSummary } from "../../../lib/tauri/deploymentRequestSummary";
import {createPlatformTemplateClient,createPlatformDeploymentClient,createPlatformSourceClient,createPlatformHistoryClient,createPlatformReviewClient,createPlatformExecutionClient,createPlatformPreparationClient} from './platformReview';
import {releaseDeploymentApprovalPreviewSchema,type ReleaseDeploymentApprovalPreview} from '../../../lib/tauri/releaseDeploymentApprovalContract';
import {readAgentActionEligibility,mutateAgentActionExecution,type AgentActionMutation} from './agentActionExecutionControls';
import {readAgentActionExecution} from './agentActionExecutionRecovery';
import {createExecutionPolicyClient} from './governanceExecutionPolicy';
import {decodePolicyUploadBytes} from '../../../lib/governance/intelligence/documentText';
import {governanceDocumentHeadSchema,type GovernanceDocumentHead,governanceSourceDirectorySchema,type GovernanceSourceDirectory,governanceCollectionSchema,governanceDocumentLookupSchema,type GovernanceDocumentLookup,governanceDocumentUploadSchema,governanceDocumentReceiptSchema,type GovernanceDocumentReceipt,governanceEvidenceArtifactSchema,type GovernanceEvidenceArtifact,governanceProposalSchema,governanceRevisionListSchema,type GovernanceRevisionList,governanceEvidenceListSchema,governanceRevisionSchema,governanceDriftSchema,governanceRevisionId,type GovernanceEvidenceList,type GovernanceRevision,type GovernanceDrift} from './governanceIntelligence';
import {serviceNowWrittenObservationRequestSchema,type ServiceNowWrittenObservationRequest} from '../../../lib/releaseops/serviceNowWrittenLinkObservationContract';
import {serviceNowTerminalPolicyRequestSchema,serviceNowTerminalPolicyOptionsSchema,type ServiceNowTerminalPolicyRequest,type ServiceNowTerminalPolicyOptions} from '../../../lib/releaseops/serviceNowTerminalPolicyRequest';
import {associatedTicketActionsRequestSchema,isAssociatedTicketActionsResult,type AssociatedTicketActionsRequest,type AssociatedTicketActionsResult} from './associatedTicketActions';
import {ticketAssociationSelectionSchema,ticketReviewId,ticketReviewNonce,isTicketGovernanceReview,type TicketAssociationSelection,type TicketGovernanceReview} from './ticketGovernance';
import type {BotActionTaskReference} from '../../../lib/axiom/bot/actionTaskBindingContract';
import {slackNotificationsRequest,type SlackNotificationsResult,type SlackNotificationRequest,type SlackNotificationLookup} from "./slackNotificationsTransport";
import {connectedActionsRequest,type ConnectedActionLookup,type ConnectedActionsResult} from './connectedActionsTransport';
import {connectedActionsRequestSchema,type ConnectedActionsRequest} from '../../../lib/desktop/connectedActionsContract';
import {readSlackChannels,type SlackChannelsResult} from "./slackChannelsTransport";
import {githubReconnectChallengeSchema,githubReconnectConfirmationSchema,type GithubReconnectChallenge,type GithubReconnectConfirmation} from "../../../lib/desktop/githubInstallationReconnectContract";
import {deploymentPlanSchema,deploymentApprovalSchema,type DeploymentPlan,type DeploymentApproval,parseDeploymentExecutionState,deploymentExecutionHistorySchema,type DeploymentExecutionHistory,type DeploymentExecutionState} from "../../../lib/tauri/releaseDeploymentExecutionContract";
import {parseProviderMergeExecutionState,type ProviderMergeExecutionState} from "../../../lib/tauri/releaseProviderMergeExecutionContract";
import {isReleaseWorkflowEvidenceResponse,type ReleaseWorkflowEvidenceResponse} from './releaseWorkflowEvidenceContract';
import {parseReleaseProviderMergeOperationResponse,providerMergeHistorySchema,type ProviderMergeHistory,type ProviderMergeOperationResponse} from '../../../lib/tauri/releaseProviderMergeContract';
import {isProviderMergeApprovalState,type ProviderMergeApprovalState} from './releaseProviderMergeApprovalContract';
import {isServiceNowTicketLifecycleState,isServiceNowMetadata,isServiceNowCloseOptions,type ServiceNowTicketLifecycleState,type ServiceNowMetadata,type ServiceNowCloseOptions} from './serviceNowTicketLifecycle';
import {recordedServiceNowChangeSchema,type RecordedServiceNowChange} from '../../../lib/releaseops/serviceNowTicketLifecycleContract';
import {isJiraTicketLifecycleState,isJiraCloseOptions,type JiraCloseOptions,type JiraTicketLifecycleState} from './jiraTicketLifecycle';
import type {JiraCreatePreviewInput} from './jiraTicketDiscovery';
import {exactApprovalHistorySchema, type ExactApprovalHistory, simulationApprovalHistorySchema, type SimulationApprovalHistory} from '../../../lib/tauri/releaseExecutionApprovalContract';
import {isExecutionApprovalState,type ExecutionApprovalState} from './releaseExecutionApprovalContract';
import {releaseOperationPlanRequest,type ReleasePlanResult} from './releaseOperationPlanTransport';
import {isOperationPlanList,isOperationPlanMutation,isOperationPlanPreview,type OperationPlanList,type OperationPlanMutation,type OperationPlanPreview} from './releaseOperationPlanContract';
import {botPrEvidenceRequest} from './botPrEvidenceTransport';
import {isBotPrCapabilities,isBotPrRunList,isBotPrRunResponse,isBotPrEvidenceResponse,isBotPrRunId,isBotPrReleaseId,isBotPrUuid,isBotPrStart,type BotPrCapabilitiesDto,type BotPrRunListDto,type BotPrRunResponseDto,type BotPrEvidenceResponseDto,type BotPrStartDto} from '../../../lib/axiom/bot/pullRequestEvidenceDto';
import {botAiRequest} from './botAiTransport';
import {isBotAiEvidenceContext,isBotAiCapabilities,isBotAiRunList,isBotAiRunResponse,isBotAiResultResponse,isBotAiRunId,isBotAiModelId,type BotAiCapabilitiesDto,type BotAiRunListDto,type BotAiRunResponseDto,type BotAiResultResponseDto,type BotAiStartDto} from '../../../lib/axiom/bot/aiTaskDto';
import {readinessReportRequest} from './readinessReportTransport';
import {isReadinessCapabilities,isReadinessRunList,isReadinessRunResponse,isReadinessReportResponse,isReadinessRunId,type ReadinessCapabilitiesDto,type ReadinessRunListDto,type ReadinessRunResponseDto,type ReadinessReportResponseDto,type ReadinessStartDto} from '../../../lib/axiom/bot/readinessRunDto';
import {savedBotTaskRequest} from "./savedBotTaskTransport";
import {isSavedBotTaskId,isSavedBotTaskDetail,isSavedBotTaskList,isSavedBotTaskHistory,isSavedBotTaskLastRuns,isSavedBotTaskRunHistory,type SavedBotTaskLastRunsDto,type SavedBotTaskRunHistoryDto,type SavedBotTaskResult,type SavedBotTaskListDto,type SavedBotTaskDetailDto,type SavedBotTaskHistoryDto,type SavedBotTaskCreateDto,type SavedBotTaskUpdateDto} from "../../../lib/axiom/bot/savedTaskContract";
import { isCloudOnboardingReadiness, type CloudOnboardingReadiness } from '../../../lib/cloud/onboardingReadinessContract';
import {isReleaseMergeTargets,isReleaseMergePlanEvidence,type ReleaseMergeTargets,type ReleaseMergePlanEvidence,type ReleaseMergeMethod} from "./releaseMergeContract";
import { isReleaseBatchWait, isReleaseBatchWaitState, type ReleaseBatchWait, type ReleaseBatchWaitState } from "./releaseBatchWaitContract";
import { isReleaseBatchDeclarations, isReleaseBatchReadiness, isReleaseBatchTaskPage, type ReleaseBatchDeclarations, type ReleaseBatchReadiness, type ReleaseBatchTaskPage } from "../../../lib/desktop/releaseBatchReadinessContract";
import type { WorkflowDispatchInput } from "../../../lib/connectors/github/workflowDispatchInputDto";
import { AGENT_TOOL_ACTIVITY_FEATURE, type AgentToolActivity, type AgentMessageIssue } from "../../../lib/desktop/agentMessageStreamProtocol";
import type { AgentProfileId } from "../../../lib/axiom/agentRuntime/agentProfiles";
import type {DesktopUsageSummary} from "../../../lib/desktop/desktopBillingSummary";
import type { SideOffer } from "../../../lib/billing/sideOfferCard";
import { assertDesktopNotAborted } from "./abortSignal";
import type { ModelPolicy } from "./aiProviderStatus";
import { isAwsEnrollmentChallenge, isDesktopAwsAccount, isDesktopAwsInventory, type AwsEnrollmentInput, type AwsEnrollmentChallenge, type DesktopAwsAccount, type DesktopAwsInventory } from "./awsEnrollmentContract";
/**
 * Desktop app's web client.
 *
 * Wraps the typed REST endpoints the web platform exposes. Honest by
 * design — when the desktop runtime isn't connected to a workspace, the
 * client returns a typed `disconnected` outcome rather than fabricating
 * data. UI surfaces show preview state accordingly.
 */

import {isCustomerPlanProfileView,isCustomerPlanImported} from "./terraformCustomerPlanContract";
import { setDesktopTransportCredential } from "./desktopTransport";
import type { TerraformPlanReadData,CustomerPlanProfileView,CustomerPlanConfigurationInput,CustomerPlanImportInput,CustomerPlanImported } from "../../../lib/terraform/customerPlanDto";
import type { AirflowRestartReviewDto } from "../../../lib/integrations/airflow/restartReviewDto";
import { parseDesktopIdentityResponse } from "./desktopIdentityResponse";
import { readAgentMessageStream } from "./agentMessageStream";
import { AGENT_STREAM_CONTENT_TYPE, isAgentMessageReply } from "../../../lib/desktop/agentMessageStreamProtocol";
import type { ReviewScheduleView } from "../../../lib/iam/accessReviewSchedule";
export type { ReviewScheduleView };

const DEFAULT_API_BASE = "https://visionxixlabs.com";

/** The reach recorded with one decision (lib/reach/reachStore.ts). */
export interface ReachRecordView { subjectKind: string; subjectId: string; userId: string; decision: string; digest: string; seen: "same" | "changed" | "not_opened"; recordedAt: string; by?: string | null; reached?: string | null }

export interface WorkspaceApiKey { id: string; name: string; prefix: string; env: string; scopes: string[]; createdBy: string; lastUsedAt: string | null; expiresAt: string | null; revokedAt: string | null; rotatedAt?: string | null; createdAt: string; allowedCidrs: string[] }
export interface WorkspaceDeploymentCheck { key: string; name: string; kind: string; stage: string; mode: string; enabled: boolean; version: number; updatedAt: string; latest?: { status: string; reportedAt: string; commit: string | null; runUrl: string | null } | null }
export interface WorkspaceRunbook { key: string; title: string; trigger: string; enabled: boolean; version: number; updatedAt: string; invalid: boolean; steps: Array<{ title: string; approval: string }>; approvals: { gated: number; strongest: string } | null; execution: { repository: string; workflowFile: string; environments: string[] } | null; recentRuns?: Array<{ id: string; status: string; reason: string; createdAt: string }> }
export interface WorkspaceTenant { slug: string; name: string; ring: number | null; archived: boolean; environments: Array<{ slug: string; name: string; tier: string; ring: number | null; releases: Array<{ repository: string; commit: string | null; ref: string | null; at: string }> }> }
export interface WorkspaceRollout {
  executionId: string;
  environment: { id: string; name: string; slug: string };
  repositoryFullName: string;
  sourceRef: string | null;
  sourceCommitSha: string | null;
  startedAt: string;
  strategy: "canary" | "blue_green" | null;
  steps: number[];
  policyError: string | null;
  progress: { phase: "not_started" } | { phase: "finished"; decision: { action: string; weight: number; reason: string } } | { phase: "running"; state: { stepIndex: number; stepStartedAt: string; manual: string | null } };
  weight: number;
  lastReason: string | null;
  manual: "pause" | "resume" | "promote" | "abort" | null;
}
export type DesktopConnectionState = "connecting" | "connected" | "disconnected" | "auth_required";

export interface DesktopClientConfig {
  apiBase: string;
  /** Bearer-style session token / API key. Optional during preview. */
  sessionToken?: string;
}

export type CollaborationValidationResult={ok:true;data:{status:'active'}}|{ok:false;error:string;errorCode:string;outcomeUnconfirmed:boolean;retryAllowed:false};
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };


export type ConnectorState = "not_connected" | "connected" | "needs_reconnect" | "pending_sign_in" | "blocked";
export type ConnectorMode = "allowed" | "reads" | "ask" | "blocked";
export type ConnectorConnection =
  | { kind: "remote"; registryName: string; url: string }
  | { kind: "local"; registryName: string; packageType: string; package: string; repositoryUrl: string | null }
  | { kind: "via"; via: string }
  | { kind: "native"; destination: string };
export interface ConnectorLastCheck { at: string | null; outcome: string | null; detail: string | null }
export interface MarketplaceConnector {
  id: string; name: string; publisher: string; category: string; status: "tested" | "official" | "community"; auth: "oauth" | "token" | "none"; summary: string;
  connection: ConnectorConnection; state: ConnectorState; mode: ConnectorMode; serverId: string | null; toolCount: number; readOnlyToolCount: number;
  lastCheck: ConnectorLastCheck | null; tools?: ConnectorToolView[]; activity?: ConnectorActivityView | null; request: { at: string; note: string | null; byYou: boolean } | null;
  declined?: { at: string; note: string | null; byYou: boolean } | null;
}
/** One tool on a connected server: On follows the connector's rule, Ask waits for a person, Off can't be called. */
/** The Agent's last 7 days of calls through one connector (no arguments). */
export interface ConnectorActivityView { calls: number; failed: number; approved: number; lastAt: string | null; failingStreak: number; recent: Array<{ at: string; tool: string; ok: boolean; approvedByPerson: boolean; reason: string | null }> }
export interface ConnectorToolView { name: string; readOnly: boolean; rule: "on" | "ask" | "off" }
export interface MarketplaceCustomServer { id: string; key: string; title: string; host: string; state: ConnectorState; mode: ConnectorMode; toolCount: number; readOnlyToolCount: number; authKind: string; lastCheck: ConnectorLastCheck | null; tools?: ConnectorToolView[]; activity?: ConnectorActivityView | null }
export interface ConnectorMarketplaceData { connectors: MarketplaceConnector[]; custom: MarketplaceCustomServer[]; canManage: boolean }
export type ConnectorActionInput =
  | { action: "connect"; connectorId: string; token?: string }
  | { action: "connect_custom"; url: string; title?: string; token?: string }
  | { action: "disconnect"; serverId: string }
  | { action: "set_mode"; key: string; mode: ConnectorMode }
  | { action: "tool_rule"; serverId: string; tool: string; rule: "on" | "ask" | "off" }
  | { action: "decline"; connectorId: string; note?: string }
  | { action: "request"; connectorId: string; note?: string };
export type ConnectorActionResult =
  | { status: "connected"; serverId: string; tools: number; readOnlyTools: number }
  | { status: "sign_in"; serverId: string; authorizationUrl: string }
  | { status: "token_required"; serverId: string | null; detail: string }
  | { mode: ConnectorMode }
  | Record<string, never>;

export type CredentialFailureKind = "unavailable" | "rejected" | "invalid" | "canceled";
export type CredentialVerificationResult = { ok: true; data: VerifiedDesktopIdentity } | { ok: false; error: string; failureKind: CredentialFailureKind };

export interface DesktopCommercialAccess {
  allowed: boolean;
  code: "active" | "production_access_required" | "payment_past_due" | "access_canceled";
  title: string;
  message: string;
  planTier: string;
  billingStatus: string;
  accessRequestPath: string;
  pricingPath: string;
  currentPeriodEndsAt?: string;
  cancelAtPeriodEnd?: boolean;
}

export interface VerifiedDesktopIdentity {
  /** Authenticated paired user only; optional for older services. Not action authority. */
  userId?: string;
  kind: "api_key" | "desktop_session";
  organizationId: string;
  email?: string;
  displayName?: string;
  /** The name owners/admins gave this workspace, when set. */
  workspaceName?: string;
  /** False when nobody has said yet whether this workspace is for a company or personal use. */
  workspaceNamed?: boolean;
  role?: "owner" | "admin" | "operator" | "security_reviewer" | "finance_viewer" | "read_only";
  capabilities: string[];
  access: DesktopCommercialAccess;
}

export type { RetentionViewData } from "../../../lib/audit/retentionShared";

export interface AuditIntegrityView {
  /** Sealed windows whose history retention removed (the seals still verify). */
  purgedSealCount?: number;
  intact: boolean;
  verdicts: Array<{ sequence: number; status: string }>;
  sealCount: number;
  unsealedCount: number;
  unsealedRecordCount?: number;
  /** Of the unsealed events, those from the last two minutes, which a seal always leaves for the next run. */
  recentUnsealedCount?: number;
  allSealed: boolean;
  signingKeyConfigured: boolean;
  canSeal: boolean;
}

export interface EnvironmentVariablesView {
  variables: Array<{ key: string; value: string; source: "workspace" | "set" | "environment"; set?: string; secretReference: { provider: string; providerName: string; path: string; field: string | null; resolveCommand: string } | null }>;
  own: Array<{ key: string; version: number }>;
  digest: string;
  appliedSets: string[];
  conflicts: Array<{ key: string; sets: string[] }>;
  lastDeployment: "unavailable" | null | { digest: string; at: string; changedSince: boolean };
  canEdit: boolean;
}

export interface WorkspaceCustomRole { id: string; name: string; description?: string | null }
export interface PendingWorkspaceInvite { email: string; role: string; sentAt: string; expiresAt: string }

export interface WorkspaceMember {
  userId: string;
  role: "owner" | "admin" | "operator" | "security_reviewer" | "finance_viewer" | "read_only";
  email: string;
  displayName?: string;
  acceptedAt: string | null;
  updatedAt: string;
  /** The workspace custom role narrowing this member's built-in role, if any. */
  customRoleId?: string | null;
  /** Owners and admins only: last web visit or desktop check-in, and what that means. */
  lastActiveAt?: string | null;
  activity?: "active" | "inactive" | "unknown";
}

export type DesktopIntegrationStatus = {
  configuration?: Record<"github" | "slack" | "teams" | "linear", boolean>;
  cloud: Array<{
    provider: "aws" | "azure" | "gcp";
    status: string;
    lastTransitionAt: string | null;
  }>;
  github: { status: string; repositorySelection: string; lastSeenAt?: string | null };
  collaboration: Array<{
    provider: "slack" | "teams" | "linear";
    status: string;
    lastValidatedAt: string | null;
    recoveryReceipt?: string;
  }>;
};

export interface AgentSkillCatalogItem {
  id: string;
  name: string;
  description: string;
  category: "GitHub" | "Deployments" | "Governance" | "Identity";
  toolNames: string[];
  status: "enabled" | "disabled" | "not_installed";
  installedAt: string | null;
  updatedAt: string | null;
}

export interface AirflowDag { dagId: string; displayName: string; description: string | null; paused: boolean; owners: string[]; tags: string[] }
export interface AirflowDagRun { dagId: string; dagRunId: string; state: string; logicalDate: string | null; startedAt: string | null; endedAt: string | null }
export interface AirflowTaskInstance {
  taskId: string; mapIndex: number; tryNumber: number; state: string | null;
  startedAt: string | null; endedAt: string | null;
}
export interface AirflowTaskPage { tasks: AirflowTaskInstance[]; totalEntries: number; offset: number }

export interface AirflowAutomation {
  id: string; name: string; dagId: string; enabled: boolean; triggerMode: string; scheduleCron: string | null;
  requiredDagState: string; dependencyDagIds: string[]; actionType: string; repositoryFullName: string | null;
  sourceRef: string | null; pullRequestBase: string | null; pullRequestTitle: string | null; environmentId: string | null;
  approvalRequired: boolean; maxRetries: number; retryDelaySeconds: number; lastEvaluatedAt: string | null; nextScheduledAt: string | null;
}
export interface AirflowAutomationExecution { id: string; automationId: string; sourceDagId: string; sourceDagRunId: string; sourceDagState: string; status: string; attempt: number; errorCode: string | null; resultJson: unknown; createdAt: string }

export interface DeploymentOutcomeSummaryDto { windowDays: number; recorded: number; inProgress: number; succeeded: number; failed: number; successRate: number | null; medianSeconds: number | null; truncated: boolean; daily?: number[]; previousRecorded?: number | null }
export interface DeploymentExecutionEvidence {
  operation: "unknown";
  requestedOperation?: "service_restart" | "image_deploy" | "workflow_deploy";
  /** Image and workflow deploys: the digest V19 asked the workflow to roll out. */
  requestedArtifactDigest?: string;
  /** V19 verified a Sigstore signature for that digest, bound to the commit, before dispatch. */
  requestedArtifactSignatureVerified?: true;
  statusScope: "github_workflow";
  sourceArtifactVerified: false;
  applicationHealthVerified: false;
  rollbackImageVerified: false;
}

/** Advisory: migrations changed since the last successful deployment of this repository to this environment. */
export type DatabaseChangeEvidence =
  | { status: "detected"; since: string; paths: string[]; truncated: boolean }
  | { status: "none_detected"; since: string; truncated: boolean }
  | { status: "first_deployment" }
  | { status: "same_commit"; since: string }
  | { status: "unknown"; reason: string };

/** One deploy approval request as the desktop sees it. youApproved: the reader already approved it. */
/** An Agent gateway request waiting for a person: V19's own release gates and AI coding agents' asks. */
export interface GatewayApprovalRequestView {
  id: string; agentName: string; actionKind: string; environment: string; target: string; summary: string;
  riskLevel: string; awaitingSecondApprover: boolean; createdAt: string; expiresAt: string;
  /** The workspace environment the request names, when it names one. */
  environmentId?: string | null;
  /** Looks recorded on this request in the preview window. */
  visits?: GatewayLookView[];
  /** A short headline from the summary ("Publish desktop-v0.1.39 to customers"). */
  headline?: string;
  /** Who can decide it, said before anyone presses Approve. Absent when it couldn't be read. */
  who?: { canDecide: boolean; sentence: string; nobody: boolean } | null;
}
export type GatewayLookView = PreviewVisitView & { phase: GatewayLookPhase };
/** A request approved in the last day that names an environment: the agent's result is its own report. */
export interface GatewayRequestToCheckView {
  id: string; agentName: string; environment: string; environmentId: string; target: string; summary: string;
  decidedAt: string; outcome: string | null; outcomeAt: string | null; visits: GatewayLookView[];
}

export type HandoffView = import("../../../lib/approvalHandoff/handoffKernel").HandoffView;

export interface DeployApprovalRequestView {
  id: string; environmentId: string; repositoryFullName: string; commitSha: string; status: string;
  requiredApprovals: number; approvals: number; createdAt: string; expiresAt: string;
  kind?: string; reason?: string; requestedBy?: string; youApproved?: boolean; decidedNote?: string;
  /** The reader's own request, listed for the owner of a one-person workspace to approve themselves. */
  yours?: boolean;
  /** Approved by its requester as the only member of the workspace. */
  selfApproved?: boolean;
  /** Who asked, in words ("sahme209 on GitHub", a member's name). Lists of requests to decide only. */
  requester?: string;
  /** V19 asked by itself (the merge check), on behalf of a GitHub pull request's author. */
  automatic?: boolean;
  /** The GitHub pull request a merge request is for, as GitHub reports it now. */
  pull?: { number: number; title: string; url: string; author: string; targetBranch: string };
  /** The reader wrote or committed part of the change, so their approval can't count (two-person rule). */
  wroteIt?: boolean;
}

export interface FanOutStatusDto {
  commit: string;
  matched: number;
  complete: boolean;
  nextRing: number | null | "none";
  rings: Array<{ ring: number | null; state: "done" | "in_progress" | "ready" | "waiting"; environments: Array<{ id: string; name: string; tier: string; state: "deployed" | "rolled_back" | "failed" | "running" | "ready" | "waiting"; executionId: string | null; waitingFor?: string; detail?: string; promotion?: { fromEnvironmentId: string; fromEnvironmentName: string; executionId: string | null } }> }>;
}

/** An audit stream as the API lists it; tokens are never returned. */
export interface GovernedChangeView { id: string; environment: string; kind: string; target: string; summary: string; blastRadiusPercent: number; risk: string; status: string; blockedReason: string | null; emergency: boolean; agentId: string | null; createdAt: string; appliedAt: string | null; rollout?: string | null; stagePolicy?: { staged: boolean; firstStageMaxPercent: number; bakeMinutes: number } | null }
export interface ObservedChangeView { id: string; provider: string; environment: string; actor: string; action: string; resource: string; occurredAt: string; explained: boolean; explainedBy: string | null; reason: string; acknowledgedNote: string | null; acknowledgedAt: string | null }
/** A V19 Watch service whose live release is failing or degraded (GET /api/desktop/watch). */
export interface WatchAttention {
  serviceId: string; service: string; environment: string; repositoryFullName: string;
  verdict: "failing" | "degraded"; reasons: string[];
  release: { executionId: string; commitSha: string | null; liveSince: string } | null;
  previous: { commitSha: string | null } | null;
  outcome: "notified" | "rollback_started" | "rollback_waiting_approval" | "rollback_refused" | "no_earlier_release" | "actor_unavailable" | null;
  checkedAt: string;
}
export interface ChangeWatchView { environmentId: string; environment: string; accounts: string[]; lastSeenAt: string | null; state: "receiving" | "quiet" | "never" }
/** V19 On-call, as GET /api/desktop/on-call returns it (same shape as the cockpit's On-call page). */
export type { SecretsOverview, SecretView } from "../../../lib/secrets/secretsViews";
import type { CoverageView } from "../../../lib/onCall/coverageAttention";

export interface OnCallPageRead {
  id: string; status: "triggered" | "acknowledged" | "resolved" | string; stepIndex: number; triggeredAt: string; nextEscalationAt: string | null;
  currentUserIds: string[]; acknowledgedByUserId: string | null; acknowledgedAt: string | null; resolvedAt: string | null; canAcknowledge: boolean;
  incident: { id: string; title: string; severity: string; status: string; summary: string | null; externalUrl: string | null } | null;
  cause: { label: string; pullRequestUrl?: string | null; workflowUrl?: string | null } | null;
  events: Array<{ kind: string; userIds: string[]; channel: string | null; detail: string | null; at: string }>;
  /** Who the page moves to if nobody acknowledges, and when; null once escalation has run out. */
  nextStep?: { at: string | null; userId: string | null; userIds?: string[]; scheduleName: string | null } | null;
  /** Send it on to the next step now (false on the last step), or hand it to one named member. */
  canEscalate?: boolean; canReassign?: boolean;
}
/** V19 Flags as the desktop app reads them (GET /api/desktop/flags; lib/flags/v19/flagStore.ts FlagView). */
export interface DesktopFlagFlip {
  id: string; environment: string; enabled: boolean; onVariant: string; offVariant: string; plan: string; steps: number[]; stepMinutes: number; autoRevert: boolean; reason: string; status: string;
  currentStep: number; currentPercent: number | null; completedAt: string | null; scheduledFor: string | null; nextStepAt: string | null; holdReason: string | null; blockedReason: string | null; blockedDetail: string | null;
  revertedReason: string | null; createdAt: string; audience?: string | null;
}
export interface DesktopFlag {
  id: string; key: string; name: string; description: string; type: string; variants: Record<string, boolean | string | number>; defaultOnVariant: string; defaultOffVariant: string;
  environments: Array<{ environmentId: string; environment: string; slug: string; tier: string; state: { enabled: boolean; onVariant: string; offVariant: string; rolloutPercent: number; targeting?: DesktopFlagAudience | null }; summary: string; openFlip: DesktopFlagFlip | null }>;
  recentFlips: DesktopFlagFlip[];
}
/** Who gets a flag while on; see lib/flags/v19/flagTargeting.ts. */
export interface DesktopFlagAudience { include: string[]; exclude: string[]; rules: Array<{ attribute: string; op: "in" | "not_in" | "starts_with" | "ends_with"; values: string[] }> }
export interface DesktopFlagsData { canChange: boolean; flags: DesktopFlag[] }

export interface OnCallData {
  canManage: boolean; me: string; pagingEnabled: boolean; now: string;
  members: Array<{ id: string; name: string; email: string }>;
  schedules: Array<{ id: string; name: string; timeZone: string; shiftHours: number; participantUserIds: string[];
    now: { userId: string | null; source: string; from: string | null; until: string | null };
    rotation?: { userId: string | null; from: string | null; until: string | null }; canCover?: boolean;
    next: Array<{ userId: string; from: string; until: string }>; overrides: Array<{ id: string; userId: string; startsAt: string; endsAt: string; canRelease?: boolean }> }>;
  policies: Array<{ id: string; name: string; severities: string[]; repeatTimes: number; steps: Array<{ afterMinutes: number; target: { kind: "schedule" | "user"; id: string } }> }>;
  pages: OnCallPageRead[]; myPages: OnCallPageRead[];
  /** Forecast of the next 14 days for critical and high pages (lib/onCall/coverage.ts); null when it couldn't be read. */
  coverage?: CoverageView | null;
}

export interface ProductionChangesData {
  canAcknowledge: boolean; workspaceId?: string;
  counts: { unexplained30d: number; observed30d: number; halted30d: number; blocked30d: number; watchedEnvironments: number };
  watches?: ChangeWatchView[]; changes: GovernedChangeView[]; observed: ObservedChangeView[];
}
export interface PrivilegedAccessGrantView {
  id: string; userId: string; userLabel: string; role: string; reason: string; ticket: string | null; minutes: number; status: string; breakGlass: boolean;
  requestedAt: string; decidedByUserId: string | null; decisionNote: string | null; activatedAt?: string | null; expiresAt: string | null; endedAt?: string | null; minutesLeft: number; endReason: string | null;
  reviewedAt: string | null; reviewNote: string | null; needsReview: boolean;
}
export interface PrivilegedAccessData {
  policy: { enabled: boolean; maxMinutes: number; allowedRoles: string[]; breakGlass: boolean; requireTicket: boolean };
  mine: PrivilegedAccessGrantView[]; active: PrivilegedAccessGrantView | null; grants: PrivilegedAccessGrantView[] | null;
  counts: { pending: number; active: number; needsReview: number } | null; me: { userId: string; isAdmin: boolean };
  /** Owners and admins only: people who hold owner or admin rights all the time. Null when it could not be counted. */
  standing?: number | null;
}
export interface AccessReviewCampaignView {
  id: string; name: string; status: string; dueAt: string | null; overdue: boolean; unusedDays: number; createdAt: string; completedAt: string | null; digest: string | null; signed: boolean; scheduled?: boolean;
  progress: { total: number; decided: number; pending: number; keep: number; revoke: number; change: number; percent: number };
}
export interface AccessReviewItemView {
  id: string; userId: string; userLabel: string; role: string; customRoleId: string | null; grantedAt: string | null; lastActivityAt: string | null;
  recommendation: string; reason: string; decision: string; newRole: string | null; note: string | null; applyResult: string | null;
}

export interface AuditStreamView {
  name: string; kind: string; url: string; site: string | null; config: unknown; enabled: boolean; hasToken: boolean;
  label?: string; verification?: "standard" | "preview"; issuer?: string; subject?: string;
  deliveredThrough: string; deliveredCount: number; consecutiveFailures: number; lastDeliveredAt: string | null; lastError: string | null; updatedAt: string;
}

export interface DeploymentExecution {
  evidence?: DeploymentExecutionEvidence;
  id: string;
  environmentId: string;
  repositoryFullName: string;
  sourceRef: string | null;
  sourceKind: string | null;
  sourceCommitSha: string | null;
  branchPolicyId: string | null;
  pullRequestUrl: string | null;
  workflowRunId: string | null;
  workflowUrl: string | null;
  source: string;
  status: string;
  conclusion: string | null;
  rollbackStatus: string;
  lastObservedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Configuration fingerprint recorded at dispatch; null or absent when not recorded. */
  configDigest?: string | null;
  /** The release request this deploy carried out; null or absent when none was named. */
  releaseRequestId?: string | null;
}

interface LegacyApiErrorBody {
  error?: string | { userMessage?: string };
  message?: string;
  issues?: Array<{ field?: string; message?: string }>;
}

/** A GitHub repository's open pull requests, with V19's merge check (v19/merge-check) on each. */
export interface GithubPullRepository {
  repository: string;
  ok: boolean;
  error?: string;
  pulls: Array<{ number: number; title: string; author: string; targetBranch: string; headSha: string; draft: boolean; mergeCheck: string | null; tests?: string | null;
    /** Who has seen the change running in the preview window, as one line (older servers leave it out; null when nobody looked). */
    look?: { state: "seen" | "different" | "unsure" | "earlier" | "none"; line: string } | null }>;
}

/** One GitHub pull request as V19 shows it. */
export interface GithubPullDetail {
  repository: string;
  number: number;
  title: string;
  body: string;
  author: string;
  htmlUrl: string;
  open: boolean;
  merged: boolean;
  draft: boolean;
  fork: boolean;
  headRef: string;
  headSha: string;
  targetBranch: string;
  verdict: { state: "success" | "pending" | "failure"; description: string; reasons: string[]; environments: string[]; approvedIn?: "server" | "v19" };
  requirements: Array<{ label: string; state: "ok" | "waiting" | "failed"; detail: string }>;
  statusPosted: "posted" | "unchanged" | "not_posted";
  checks: Array<{ name: string; state: string; description: string }>;
  reviews: Array<{ reviewer: string; state: string; onLatestCommit: boolean }>;
  commits: Array<{ sha: string; message: string; author: string; date: string | null }>;
  files: Array<{ path: string; status: string; additions: number; deletions: number; patch: string | null; previousPath: string | null }>;
  filesComplete: boolean;
  approvals: Array<{ id: string; environment: string; status: string; approvals: number; required: number }>;
  /** Looks people took at this pull request in the preview window. */
  previewVisits?: PreviewVisitView[];
}

/** A V19 Runner test job (lib/ci/ciJobHttp.ts). */
export interface RunnerTestJob {
  id: string;
  owner: string;
  name: string;
  commitSha: string;
  ref: string;
  prNumber: number | null;
  event: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "timed_out";
  pipelineSteps: string[];
  steps: Array<{ name: string; status: string; durationMs: number | null }> | null;
  logTail: string | null;
  createdAt: string;
  claimedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  exitCode: number | null;
  reason: string | null;
  statusPosted: string | null;
  githubDurationMs: number | null;
  githubWorkflow: string | null;
  cancelRequested: boolean;
  /** Which attempt on this commit (1 to 5). Older servers leave these out. */
  attempt?: number;
  /** Earlier attempts on the same commit, oldest first. */
  attempts?: CiAttempt[];
  /** Set when this attempt passed after an earlier one failed on the same commit. */
  flaky?: { label: string; failedStep: string | null } | null;
  /** For a failure or flaky pass: how often its step flaked in this repository in the last 30 days. null when unreadable; older servers omit it. */
  stepHistory?: { step: string; flakes: number; windowDays: number; line: string | null } | null;
  /** Steps that took clearly longer here than usual in this repository. null when unreadable or still running; older servers omit it. */
  slowSteps?: Array<{ step: string; durationMs: number; usualMs: number; line: string }> | null;
  /** The failing tests the log names (for a flaky pass, those of the attempt that failed, with its number). null when the log names none; older servers omit it. */
  failedTests?: { tests: Array<{ name: string | null; file: string | null }>; more: number; partial: boolean; summary: string; attempt: number | null } | null;
}

export function legacyApiError(body: LegacyApiErrorBody, status: number): string {
  const issues = body.issues
    ?.filter((issue) => typeof issue.message === "string")
    .map((issue) => issue.field ? `${issue.field}: ${issue.message}` : issue.message)
    .filter((message): message is string => Boolean(message));
  if (issues?.length) return issues.join(" · ");
  if (body.error === "billing_customer_missing") {
    return "Billing is not set up for this workspace. Approved trial access does not require a card.";
  }
  if (typeof body.error === "object" && body.error?.userMessage) return body.error.userMessage;
  if (typeof body.message === "string" && body.message.trim()) return body.message;
  if (typeof body.error === "string") return body.error;
  return `HTTP ${status}`;
}

export function v1ApiError(body: Record<string, unknown>, status: number): string {
  const code = typeof body.error === "string" ? body.error : undefined;
  const requiredScope = typeof body.requiredScope === "string" ? body.requiredScope : undefined;
  switch (code) {
    case "missing_scope":
      return requiredScope
        ? `Your workspace credential lacks the ${requiredScope} permission. Ask a workspace administrator to issue the required scope.`
        : "Your workspace credential lacks permission for this action.";
    case "token_expired":
    case "token_revoked":
    case "unknown_token":
      return "Your workspace sign-in is no longer valid. Sign in again to continue.";
    case "commercial_access_required":
      return "This workspace does not have approved pilot or production access yet.";
    case "rate_limited":
      return "The service is temporarily rate-limiting requests. Wait a moment, then try again.";
    case "branch_policy_no_matching_ref":
      return "This branch or tag is not allowed for the selected environment.";
    case "branch_policy_release_tag_required":
      return "This environment requires a release tag. Select Tag and enter an existing GitHub tag.";
    case "branch_policy_pull_request_required":
      return "This environment requires a linked pull request number.";
    case "branch_policy_pull_request_not_merged":
      return "The linked pull request must be merged before deployment.";
    case "branch_policy_pull_request_ref_mismatch":
      return "The selected branch or tag does not point to the linked pull request commit.";
    case "branch_policy_codeowners_approval_required":
      return "GitHub CODEOWNERS enforcement and an approved review are required before deployment.";
    case "branch_policy_change_ticket_required":
      return "Add a CHG, INC, or REQ ticket reference to the linked pull request before deployment.";
    case "branch_policy_lookup_failed":
      return "Deployment policy could not be verified. Nothing was deployed; try again shortly.";
  }
  if (typeof body.message === "string" && body.message.trim()) return body.message;
  if (code) return code.replaceAll("_", " ");
  return `HTTP ${status}`;
}

// ---------------------------------------------------------------------------
// Typed result shapes (subset of the server API surface — keeps the
// desktop bundle lean by only typing fields it renders).
// ---------------------------------------------------------------------------

export interface CommandCenterStateLite {
  features: {
    awsScanMode: "live" | "preview" | "disabled";
    githubSyncMode: "live" | "preview" | "disabled";
    desktopMode: "live" | "preview" | "disabled";
    copilotEnabled: boolean;
    oauth: { google: boolean; github: boolean };
  };
  user: {
    isAuthenticated: boolean;
    email?: string;
    displayName?: string;
    workspaceLabel?: string;
  };
  headline: string;
}

export interface ControlPlaneStateLite {
  tenantId?: string;
  generatedAt: string;
  sourceMode: "live" | "preview" | "planned" | "blocked" | "empty";
  providers: {
    provider: "aws" | "azure" | "gcp";
    mode: "live" | "preview" | "disabled";
    connectionStatus: string;
    validationStatus: string;
    scanStatus: string;
    resourceCounts: Record<string, number>;
    topFindings: { ruleCode: string; risk: string; resourceRef: string }[];
    missingCapabilities: string[];
    sourceMode: string;
    confidence: number;
    nextAction?: { label: string; href?: string };
  }[];
  cloudInventory: {
    totalResources: number;
    byProvider: Record<string, number>;
  };
  securityPosture:    PostureLite;
  costPosture:        PostureLite;
  reliabilityPosture: PostureLite;
  releaseOpsPosture:  PostureLite;
  desktopPosture:     PostureLite;
  remediationPosture: PostureLite;
  simulationPosture:  PostureLite;
  approvalPosture:    PostureLite;
  validationPosture:  PostureLite;
  nextBestActions: {
    id: string;
    title: string;
    description: string;
    category: string;
    priority: number;
    riskLevel: "low" | "medium" | "high" | "critical";
    canRunNow: boolean;
    approvalRequired: boolean;
    route?: string;
  }[];
  blockers: { code: string; detail: string }[];
  risks: { code: string; detail: string }[];
}

export interface PostureLite {
  score: number;
  status: "healthy" | "warning" | "degraded" | "preview" | "blocked" | "unknown";
  summary: string;
  criticalItems: number;
  warnings: number;
  sourceMode: string;
  nextAction?: { label: string; href?: string };
}

export interface RemediationCandidateLite {
  id: string;
  title: string;
  description: string;
  provider: string;
  riskLevel: "low" | "medium" | "high" | "critical";
  category: string;
  impactSummary: string;
  policyDecision: string;
  approvalRequirement: string;
  desktopReviewEligibility: string;
  status: string;
  sourceMode: string;
}

export interface RemediationPipelineLite {
  generatedAt: string;
  bundles: {
    candidate: RemediationCandidateLite;
    readiness: { decision: string; reason: string; safeNextAction?: { label: string; href?: string } };
    terraform: { fileName: string; hcl: string; manualReviewRequired: boolean; explanation: string };
    cli: { cli: string; command: string; manualReviewRequired: boolean; explanation: string };
    rollback: { rollbackAvailable: boolean; rollbackComplexity: string; rollbackSteps: { ordinal: number; detail: string }[] };
    verification: { manualOrAutomated: string; checks: { ordinal: number; title: string; execution: string }[] };
    finalStatus: string;
  }[];
  summary: {
    total: number;
    approvalGated: number;
    desktopEligible: number;
    blocked: number;
    byRisk: { low: number; medium: number; high: number; critical: number };
  };
}

export interface SimulationResultLite {
  id: string;
  changeSetId: string;
  status: "simulated" | "blocked" | "unsafe" | "incomplete" | "preview_only";
  summary: string;
  delta: { security: string; risk: string };
  impact: { directlyAffected: { resourceId: string; impactLevel: string }[]; indirectlyAffected: { resourceId: string }[]; overallImpact: string };
  rollbackFeasibility: string;
  blockers: { code: string; reason: string }[];
  approvalsRequired: { actionId: string; reason: string }[];
  safeNextAction: { label: string; href?: string };
  confidence: number;
}

export interface SimulationsBatchLite {
  generatedAt: string;
  twinId: string;
  results: SimulationResultLite[];
  summary: { total: number; simulated: number; preview_only: number; blocked: number; unsafe: number };
}

export interface OrchestrationLite {
  id: string;
  title: string;
  description?: string;
  provider: string;
  stage: string;
  status: string;
  riskLevel: "low" | "medium" | "high" | "critical";
  sourceMode: string;
  safeNextAction?: { label: string; href?: string };
}

export interface OrchestrationListLite {
  generatedAt: string;
  orchestrations: OrchestrationLite[];
  approvals: {
    id: string;
    sourceType: string;
    sourceId: string;
    provider: string;
    riskLevel: string;
    changeSummary: string;
    status: string;
    expiresAt: string;
    approverRole: string;
  }[];
  activeLocks: { id: string; kind: string; resourceRef: string; expiresAt: string }[];
  summary: { total: number; approvalRequested: number; blocked: number; desktopReviewReady: number };
}

export interface SecurityScanLite {
  generatedAt: string;
  results: {
    id: string;
    title: string;
    description: string;
    severity: "info" | "low" | "medium" | "high" | "critical";
    category: string;
    scope: string;
    provider?: string;
    status: "pass" | "fail" | "warn" | "unknown" | "preview";
    evidence: string[];
    remediation?: string;
    source: "live" | "preview";
  }[];
  summary: { total: number; pass: number; fail: number; warn: number; unknown: number; preview: number; score: number };
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/** AI spend across an enterprise's workspaces for one month (enterprise admins). */
export interface EnterpriseAiUsageView {
  month: string;
  totalBilledCents: number;
  workspaces: Array<{ organizationId: string; billedCents: number; budgetCents: number | null; percentOfBudget: number | null; status: "no_budget" | "ok" | "warning" | "at_limit" }>;
  lines: Array<{ organizationId: string; person: string; billedCents: number; inputTokens: number; outputTokens: number; calls: number }>;
}

/** One memory as GET /api/desktop/agent/memory returns it (lib/axiom/agentRuntime/agentMemoryStore.ts memoryView). */
export interface AgentMemorySummary { id: string; text: string; savedAt: string }

/** One routine as GET /api/desktop/agent/routines returns it (lib/axiom/agentRuntime/routineStore.ts routineView). */
export interface AgentRoutineSummary {
  id: string;
  kind: "schedule" | "watch" | string;
  name: string;
  instruction: string;
  when: string;
  status: "active" | "paused";
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastResult: "ok" | "alert" | "proposal" | "failed" | null;
  lastSummary: string | null;
  runs: number;
  conversationId: string;
  createdByUserId: string;
}

/** One background goal as GET /api/desktop/agent/goals returns it (lib/axiom/agentRuntime/goals.ts goalView, plus `mine`). */
export interface AgentGoalSummary {
  id: string;
  title: string;
  goal: string;
  repositoryFullName: string | null;
  status: "active" | "waiting_person" | "done" | "stopped" | "out_of_time" | "failed" | string;
  legs: number;
  plan: Array<{ text: string; status: string }>;
  lastSummary: string | null;
  startedAt: string;
  deadlineAt: string;
  finishedAt: string | null;
  conversationId: string;
  createdByUserId: string;
  /** Model calls so far and the tokens the provider reported for them (not a price). Absent on older servers. */
  usage?: { modelCalls: number; inputTokens: number; outputTokens: number; model: string | null };
  /** Why a waiting goal waits (a GOAL_WAITING_ERRORS code, e.g. a credit stop), or null. Absent on older servers. */
  waitingFor?: string | null;
  /** Started by the signed-in person: only they can answer it and set it going again. */
  mine: boolean;
}

export class DesktopClient {
  config: DesktopClientConfig;
  private contextRevision = 0;
  private readonly contextListeners = new Set<() => void>();
  private readonly validationHolds=new Map<'slack'|'teams',{base:string;token:string|undefined;revision:number;state:'pending'|'unknown';receipt?:string}>();
  private readonly consentReceipts=new Map<'slack'|'teams',{config:DesktopClientConfig;base:string;token:string|undefined;revision:number;receipt:string}>();
  private integrationStatusGeneration=0;
  private readonly validationListeners=new Set<()=>void>();
  integrationValidationRecoverySnapshot=()=>['slack','teams'].filter(p=>{const h=this.validationHolds.get(p as 'slack'|'teams');return h&&h.base===this.config.apiBase&&h.token===this.config.sessionToken&&h.revision===this.contextRevision}).join(',');
  subscribeIntegrationValidationRecovery=(listener:()=>void)=>{this.validationListeners.add(listener);return()=>{this.validationListeners.delete(listener)}};
  recordIntegrationValidationUnknown=(provider:'slack'|'teams')=>{this.validationHolds.set(provider,{base:this.config.apiBase,token:this.config.sessionToken,revision:this.contextRevision,state:'unknown',receipt:this.consentBaseline(provider)});this.integrationStatusGeneration++;for(const listener of this.validationListeners)listener()};
  private consentBaseline(provider:'slack'|'teams'){const b=this.consentReceipts.get(provider);return b?.config===this.config&&b.base===this.config.apiBase&&b.token===this.config.sessionToken&&b.revision===this.contextRevision?b.receipt:undefined}
  private async validateCollaboration(provider:'slack'|'teams'):Promise<CollaborationValidationResult>{
    const config=this.config,base=config.apiBase,token=config.sessionToken,revision=this.contextRevision;
    const unknown=():CollaborationValidationResult=>({ok:false,error:'Validation outcome is unconfirmed. Reload status and review consent before further validation.',errorCode:provider+'_validation_outcome_unknown',outcomeUnconfirmed:true,retryAllowed:false});
    const refused=(code:string):CollaborationValidationResult=>({ok:false,error:'Validation could not be completed. Reload status and review the provider consent.',errorCode:code,outcomeUnconfirmed:false,retryAllowed:false});
    if(this.integrationValidationRecoverySnapshot().split(',').includes(provider))return unknown();
    let origin:URL;try{origin=new URL(base)}catch{return refused('invalid_validation_context')}
    if(!token?.startsWith('axm.desk.')||/[\x00-\x20\x7f]/.test(token)||origin.username||origin.password||origin.search||origin.hash||origin.pathname!=='/'||!(origin.protocol==='https:'||origin.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(origin.hostname)))return refused('desktop_session_required');
    const hold={base,token,revision,state:'pending' as 'pending'|'unknown',receipt:this.consentBaseline(provider)};this.integrationStatusGeneration++;this.validationHolds.set(provider,hold);for(const listener of this.validationListeners)listener();
    const controller=new AbortController();let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;let response:Response|undefined;
    const notify=()=>{for(const listener of this.validationListeners)listener()};
    const owns=()=>this.config===config&&this.config.apiBase===base&&this.config.sessionToken===token&&this.contextRevision===revision;
    let stop!:(error:Error)=>void;const stopped=new Promise<never>((_,reject)=>{stop=reject});
    const abort=()=>{controller.abort();try{void reader?.cancel().catch(()=>{})}catch{}stop(new Error('validation_stopped'))};
    const unsubscribe=this.subscribeContext(abort),timer=setTimeout(abort,25000);
    try{
      const work=(async()=>{
        const request=fetch(origin.origin+'/api/desktop/integrations/'+provider+'/validate',{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:'{}',signal:controller.signal});
        void request.then(r=>{if(controller.signal.aborted)void r.body?.cancel().catch(()=>{})},()=>{});response=await request;
        if(!owns()||controller.signal.aborted||response.redirected||!response.body)throw new Error();
        const length=response.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>32768))throw new Error();
        reader=response.body.getReader();const chunks:Uint8Array[]=[];let size=0;while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>32768)throw new Error();chunks.push(part.value)}
        const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
        const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(!owns()||controller.signal.aborted)throw new Error();
        const object=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==='object'&&!Array.isArray(v));
        if(response.ok&&object(value)&&Object.keys(value).sort().join(',')==='data,ok'&&value.ok===true&&object(value.data)&&Object.keys(value.data).join(',')==='status'&&value.data.status==='active')return {ok:true as const,data:{status:'active' as const}};
        if(response.status>=400&&response.status<500&&object(value)&&Object.keys(value).sort().join(',')==='error,ok'&&value.ok===false&&typeof value.error==='string'&&['desktop_session_required',provider+'_authority_changed',provider+'_connection_changed',provider+'_not_connected'].includes(value.error))return refused(value.error);
        throw new Error();
      })();
      const result=await Promise.race([work,stopped]);if(this.validationHolds.get(provider)===hold)this.validationHolds.delete(provider);notify();return result;
    }catch{hold.state='unknown';notify();return unknown()}
    finally{clearTimeout(timer);unsubscribe();controller.abort();try{void reader?.cancel().catch(()=>{})}catch{}if(!reader)try{void response?.body?.cancel().catch(()=>{})}catch{}}
  }


  /** Local view invalidation only; carries no token and grants no authority. */
  getContextRevision = (): number => this.contextRevision;
  subscribeContext = (listener: () => void): (() => void) => {
    this.contextListeners.add(listener);
    return () => { this.contextListeners.delete(listener); };
  };
  private invalidateContext(): void {
    this.contextRevision += 1;
    for (const listener of this.contextListeners) {
      try { listener(); } catch { /* A view cannot block an authentication change. */ }
    }
  }

  constructor(config?: Partial<DesktopClientConfig>) {
    this.config = {
      apiBase: config?.apiBase ?? DEFAULT_API_BASE,
      sessionToken: config?.sessionToken,
    };
    if (config?.sessionToken) setDesktopTransportCredential(config.sessionToken);
  }

  setSession(token: string | undefined) {
    const changed = this.config.sessionToken !== token;
    this.config = { ...this.config, sessionToken: token };
    setDesktopTransportCredential(token);
    if (changed) this.invalidateContext();
  }

  setApiBase(base: string) {
    const changed = this.config.apiBase !== base;
    this.config = { ...this.config, apiBase: base };
    if (changed) this.invalidateContext();
  }

  private savedTaskContext() { return {getConfig:()=>this.config,getRevision:this.getContextRevision,subscribe:this.subscribeContext}; }
  botPrCapabilities(signal?:AbortSignal):Promise<SavedBotTaskResult<BotPrCapabilitiesDto>> {
    return botPrEvidenceRequest(this.savedTaskContext(),"GET","/api/desktop/bot/pr-evidence",undefined,isBotPrCapabilities,signal);
  }
  botPrRunsForTask(taskId:string,signal?:AbortSignal):Promise<SavedBotTaskResult<BotPrRunListDto>> {
    if(!isSavedBotTaskId(taskId))return Promise.resolve({ok:false,error:"Select a runbook first.",errorCode:"bot_pr_input_invalid",outcomeUnconfirmed:false});
    return botPrEvidenceRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/pr-evidence?taskId=${taskId}`,undefined,(v):v is BotPrRunListDto=>isBotPrRunList(v)&&v.runs.every(r=>r.taskId===taskId),signal);
  }
  createBotPrEvidence(input:BotPrStartDto,signal?:AbortSignal):Promise<SavedBotTaskResult<BotPrRunResponseDto>> {
    if(!isBotPrStart(input))return Promise.resolve({ok:false,error:"Save the task and select an exact release target first.",errorCode:"bot_pr_input_invalid",outcomeUnconfirmed:false});
    return botPrEvidenceRequest(this.savedTaskContext(),"POST","/api/desktop/bot/pr-evidence",input,(v):v is BotPrRunResponseDto=>isBotPrRunResponse(v)&&v.run.taskId===input.taskId&&v.run.taskVersion===input.expectedVersion&&v.run.releaseId===input.releaseId&&v.run.releaseVersion===input.expectedReleaseVersion,signal);
  }
  getBotPrEvidence(id:string,signal?:AbortSignal):Promise<SavedBotTaskResult<BotPrEvidenceResponseDto>> {
    if(!isBotPrRunId(id))return Promise.resolve({ok:false,error:"Invalid evidence identifier.",errorCode:"bot_pr_input_invalid",outcomeUnconfirmed:false});
    return botPrEvidenceRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/pr-evidence/${id}`,undefined,(v):v is BotPrEvidenceResponseDto=>isBotPrEvidenceResponse(v)&&v.run.id===id,signal);
  }
  findBotPrEvidence(clientRequestId:string,signal?:AbortSignal):Promise<SavedBotTaskResult<BotPrRunResponseDto>> {
    if(!isBotPrUuid(clientRequestId))return Promise.resolve({ok:false,error:"Invalid evidence request.",errorCode:"bot_pr_input_invalid",outcomeUnconfirmed:false});
    return botPrEvidenceRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/pr-evidence?clientRequestId=${clientRequestId}`,undefined,isBotPrRunResponse,signal);
  }
  cancelBotPrEvidence(id:string,expectedRevision:number,signal?:AbortSignal):Promise<SavedBotTaskResult<BotPrRunResponseDto>> {
    if(!isBotPrRunId(id)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0)return Promise.resolve({ok:false,error:"Check this evidence read before canceling.",errorCode:"bot_pr_input_invalid",outcomeUnconfirmed:false});
    return botPrEvidenceRequest(this.savedTaskContext(),"DELETE",`/api/desktop/bot/pr-evidence/${id}`,{expectedRevision},(v):v is BotPrRunResponseDto=>isBotPrRunResponse(v)&&v.run.id===id,signal);
  }
  botPrReleases(signal?:AbortSignal):Promise<SavedBotTaskResult<Array<{id:string;title:string;version:number;status:string}>>> {
    const validate=(v:unknown):v is Array<{id:string;title:string;version:number;status:string}>=>Array.isArray(v)&&v.length<=100&&v.every(r=>r&&typeof r==='object'&&isBotPrReleaseId(r.id)&&typeof r.title==='string'&&r.title.length<=500&&Number.isSafeInteger(r.version)&&r.version>=0&&typeof r.status==='string'&&r.status.length<=80)&&new Set(v.map(r=>r.id)).size===v.length;
    return botPrEvidenceRequest(this.savedTaskContext(),"GET","/api/desktop/deployments",undefined,validate,signal);
  }
  botPrTargets(releaseId:string,version:number,signal?:AbortSignal):Promise<SavedBotTaskResult<ReleaseMergeTargets>> {
    if(!isBotPrReleaseId(releaseId)||!Number.isSafeInteger(version)||version<0||version>2147483647)return Promise.resolve({ok:false,error:"Select a current release first.",errorCode:"bot_pr_input_invalid",outcomeUnconfirmed:false});
    return botPrEvidenceRequest(this.savedTaskContext(),"GET",`/api/desktop/deployments/${releaseId}/merge-targets?expectedVersion=${version}`,undefined,(v):v is ReleaseMergeTargets=>isReleaseMergeTargets(v,releaseId,version),signal);
  }
  botAiRunsForTask(taskId:string,signal?:AbortSignal):Promise<SavedBotTaskResult<BotAiRunListDto>> {
    if(!isSavedBotTaskId(taskId))return Promise.resolve({ok:false,error:"Select a runbook first.",errorCode:"bot_ai_input_invalid",outcomeUnconfirmed:false});
    return botAiRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/ai-tasks?taskId=${taskId}`,undefined,(v):v is BotAiRunListDto=>isBotAiRunList(v)&&v.runs.every(run=>run.taskId===taskId),signal);
  }
  botAiCapabilities(signal?:AbortSignal):Promise<SavedBotTaskResult<BotAiCapabilitiesDto>> {
    return botAiRequest(this.savedTaskContext(),"GET","/api/desktop/bot/ai-tasks",undefined,isBotAiCapabilities,signal);
  }
  sendBotAiTask(input:BotAiStartDto,signal?:AbortSignal):Promise<SavedBotTaskResult<BotAiRunResponseDto>> {
    if(('evidenceContext' in input&&!isBotAiEvidenceContext(input.evidenceContext))||!isSavedBotTaskId(input.taskId)||!Number.isInteger(input.expectedVersion)||input.expectedVersion<0||input.expectedVersion>2147483647||input.kind!=="ai_task_response_v1"||!isBotAiModelId(input.modelId)||input.confirmSend!==true||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(input.clientRequestId))return Promise.resolve({ok:false,error:"Save the task and confirm the AI task scope first.",errorCode:"bot_ai_input_invalid",outcomeUnconfirmed:false});
    return botAiRequest(this.savedTaskContext(),"POST","/api/desktop/bot/ai-tasks",input,(v):v is BotAiRunResponseDto=>isBotAiRunResponse(v)&&v.run.taskId===input.taskId&&v.run.taskVersion===input.expectedVersion&&v.run.modelId===input.modelId,signal);
  }
  getBotAiRun(id:string,signal?:AbortSignal):Promise<SavedBotTaskResult<BotAiResultResponseDto>> {
    if(!isBotAiRunId(id))return Promise.resolve({ok:false,error:"Invalid AI task identifier.",errorCode:"bot_ai_input_invalid",outcomeUnconfirmed:false});
    return botAiRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/ai-tasks/${id}`,undefined,(v):v is BotAiResultResponseDto=>isBotAiResultResponse(v)&&v.run.id===id,signal);
  }
  findBotAiRun(clientRequestId:string,signal?:AbortSignal):Promise<SavedBotTaskResult<BotAiRunResponseDto>> {
    if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(clientRequestId))return Promise.resolve({ok:false,error:"Invalid AI task request.",errorCode:"bot_ai_input_invalid",outcomeUnconfirmed:false});
    return botAiRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/ai-tasks?clientRequestId=${encodeURIComponent(clientRequestId)}`,undefined,isBotAiRunResponse,signal);
  }
  cancelBotAiRun(id:string,expectedRevision:number,signal?:AbortSignal):Promise<SavedBotTaskResult<BotAiRunResponseDto>> {
    if(!isBotAiRunId(id)||!Number.isInteger(expectedRevision)||expectedRevision<0||expectedRevision>19)return Promise.resolve({ok:false,error:"Check the current AI task before canceling.",errorCode:"bot_ai_input_invalid",outcomeUnconfirmed:false});
    return botAiRequest(this.savedTaskContext(),"DELETE",`/api/desktop/bot/ai-tasks/${id}`,{expectedRevision},(v):v is BotAiRunResponseDto=>isBotAiRunResponse(v)&&v.run.id===id,signal);
  }
  readinessReportsForTask(taskId:string,signal?:AbortSignal):Promise<SavedBotTaskResult<ReadinessRunListDto>> {
    if(!isSavedBotTaskId(taskId))return Promise.resolve({ok:false,error:"Select a runbook first.",errorCode:"readiness_input_invalid",outcomeUnconfirmed:false});
    return readinessReportRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/readiness-runs?taskId=${taskId}`,undefined,(v):v is ReadinessRunListDto=>isReadinessRunList(v)&&v.runs.every(run=>run.taskId===taskId),signal);
  }
  readinessCapabilities(signal?:AbortSignal):Promise<SavedBotTaskResult<ReadinessCapabilitiesDto>> {
    return readinessReportRequest(this.savedTaskContext(),"GET","/api/desktop/bot/readiness-runs",undefined,isReadinessCapabilities,signal);
  }
  createReadinessReport(input:ReadinessStartDto,signal?:AbortSignal):Promise<SavedBotTaskResult<ReadinessRunResponseDto>> {
    if(!isSavedBotTaskId(input.taskId)||!Number.isInteger(input.expectedVersion)||input.expectedVersion<0||input.expectedVersion>2147483647||input.adapter!=="workspace_readiness_v1"||input.confirmRecordedMetadata!==true||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(input.clientRequestId))return Promise.resolve({ok:false,error:"Save the task and confirm the report scope first.",errorCode:"readiness_input_invalid",outcomeUnconfirmed:false});
    return readinessReportRequest(this.savedTaskContext(),"POST","/api/desktop/bot/readiness-runs",input,(v):v is ReadinessRunResponseDto=>isReadinessRunResponse(v)&&v.run.taskId===input.taskId&&v.run.taskVersion===input.expectedVersion,signal);
  }
  getReadinessReport(id:string,signal?:AbortSignal):Promise<SavedBotTaskResult<ReadinessReportResponseDto>> {
    if(!isReadinessRunId(id))return Promise.resolve({ok:false,error:"Invalid report identifier.",errorCode:"readiness_input_invalid",outcomeUnconfirmed:false});
    return readinessReportRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/readiness-runs/${id}`,undefined,(v):v is ReadinessReportResponseDto=>isReadinessReportResponse(v)&&v.run.id===id,signal);
  }
  findReadinessReport(clientRequestId:string,signal?:AbortSignal):Promise<SavedBotTaskResult<ReadinessRunResponseDto>> {
    if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(clientRequestId))return Promise.resolve({ok:false,error:"Invalid report request.",errorCode:"readiness_input_invalid",outcomeUnconfirmed:false});
    return readinessReportRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/readiness-runs?clientRequestId=${encodeURIComponent(clientRequestId)}`,undefined,isReadinessRunResponse,signal);
  }
  cancelReadinessReport(id:string,expectedRevision:number,signal?:AbortSignal):Promise<SavedBotTaskResult<ReadinessRunResponseDto>> {
    if(!isReadinessRunId(id)||!Number.isInteger(expectedRevision)||expectedRevision<0||expectedRevision>20)return Promise.resolve({ok:false,error:"Check the current report before canceling.",errorCode:"readiness_input_invalid",outcomeUnconfirmed:false});
    return readinessReportRequest(this.savedTaskContext(),"DELETE",`/api/desktop/bot/readiness-runs/${id}`,{expectedRevision},(v):v is ReadinessRunResponseDto=>isReadinessRunResponse(v)&&v.run.id===id,signal);
  }
  listSavedBotTasks(cursor?:string,signal?:AbortSignal):Promise<SavedBotTaskResult<SavedBotTaskListDto>> {
    return savedBotTaskRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/tasks${cursor?`?cursor=${encodeURIComponent(cursor)}`:""}`,undefined,isSavedBotTaskList,signal);
  }
  listSavedBotTaskLastRuns(ids:readonly string[],signal?:AbortSignal):Promise<SavedBotTaskResult<SavedBotTaskLastRunsDto>> {
    if(ids.length===0||ids.length>25||!ids.every(isSavedBotTaskId)||new Set(ids).size!==ids.length)return Promise.resolve({ok:false,error:"Invalid runbooks.",errorCode:"saved_task_input_invalid",outcomeUnconfirmed:false});
    return savedBotTaskRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/tasks/last-runs?ids=${ids.join(",")}`,undefined,(value):value is SavedBotTaskLastRunsDto=>isSavedBotTaskLastRuns(value,ids),signal);
  }
  savedBotTaskRunHistory(id:string,signal?:AbortSignal):Promise<SavedBotTaskResult<SavedBotTaskRunHistoryDto>> {
    if(!isSavedBotTaskId(id))return Promise.resolve({ok:false,error:"Invalid runbook.",errorCode:"saved_task_input_invalid",outcomeUnconfirmed:false});
    return savedBotTaskRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/tasks/${id}/runs`,undefined,(value):value is SavedBotTaskRunHistoryDto=>isSavedBotTaskRunHistory(value,id),signal);
  }
  getSavedBotTask(id:string,signal?:AbortSignal):Promise<SavedBotTaskResult<SavedBotTaskDetailDto>> {
    if(!isSavedBotTaskId(id))return Promise.resolve({ok:false,error:"Invalid runbook.",errorCode:"saved_task_input_invalid",outcomeUnconfirmed:false});
    return savedBotTaskRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/tasks/${id}`,undefined,(value):value is SavedBotTaskDetailDto=>isSavedBotTaskDetail(value)&&value.task.id===id,signal);
  }
  createSavedBotTask(input:SavedBotTaskCreateDto,signal?:AbortSignal):Promise<SavedBotTaskResult<SavedBotTaskDetailDto>> {
    return savedBotTaskRequest(this.savedTaskContext(),"POST","/api/desktop/bot/tasks",input,isSavedBotTaskDetail,signal);
  }
  updateSavedBotTask(id:string,input:SavedBotTaskUpdateDto,signal?:AbortSignal):Promise<SavedBotTaskResult<SavedBotTaskDetailDto>> {
    if(!isSavedBotTaskId(id))return Promise.resolve({ok:false,error:"Invalid runbook.",errorCode:"saved_task_input_invalid",outcomeUnconfirmed:false});
    return savedBotTaskRequest(this.savedTaskContext(),"PUT",`/api/desktop/bot/tasks/${id}`,input,(value):value is SavedBotTaskDetailDto=>isSavedBotTaskDetail(value)&&value.task.id===id,signal);
  }
  savedBotTaskHistory(id:string,beforeVersion?:number,signal?:AbortSignal):Promise<SavedBotTaskResult<SavedBotTaskHistoryDto>> {
    if(!isSavedBotTaskId(id)||beforeVersion!==undefined&&(!Number.isInteger(beforeVersion)||beforeVersion<0||beforeVersion>2147483647))return Promise.resolve({ok:false,error:"Invalid saved-task history.",errorCode:"saved_task_input_invalid",outcomeUnconfirmed:false});
    return savedBotTaskRequest(this.savedTaskContext(),"GET",`/api/desktop/bot/tasks/${id}/history${beforeVersion===undefined?"":`?beforeVersion=${beforeVersion}`}`,undefined,(value):value is SavedBotTaskHistoryDto=>
      isSavedBotTaskHistory(value)&&value.taskId===id&&(beforeVersion===undefined||value.events.every(event=>event.version<beforeVersion)),signal);
  }

  listDeploymentTerraformPlans(id: string): Promise<ApiResult<TerraformPlanReadData>> {
    return this.get(`/api/desktop/deployments/${encodeURIComponent(id)}/terraform-plans`);
  }

  getDeploymentTerraformPlan(id: string, artifactId: string): Promise<ApiResult<TerraformPlanReadData>> {
    return this.get(`/api/desktop/deployments/${encodeURIComponent(id)}/terraform-plans/${encodeURIComponent(artifactId)}`);
  }

  async getDeploymentTerraformProfile(id:string):Promise<ApiResult<CustomerPlanProfileView>> {
    const result=await this.terraformPlanRequest<unknown>("GET",`/api/desktop/deployments/${encodeURIComponent(id)}/terraform-plan-profile`);
    if(!result.ok)return result;return isCustomerPlanProfileView(result.data,id)?{ok:true,data:result.data}:{ok:false,error:"Customer plan profile response is unavailable."};
  }
  async configureDeploymentTerraformProfile(id:string,input:{requestVersion:number;expectedRevision:number;profileInput:CustomerPlanConfigurationInput}):Promise<ApiResult<CustomerPlanProfileView>> {
    const result=await this.terraformPlanRequest<unknown>("POST",`/api/desktop/deployments/${encodeURIComponent(id)}/terraform-plan-profile`,{operation:input.expectedRevision===0?"configure":"revise",...input});
    if(!result.ok)return result;return isCustomerPlanProfileView(result.data,id)&&result.data.status==="active"&&result.data.profile?.revision===input.expectedRevision+1&&result.data.profile.requestVersion===input.requestVersion?{ok:true,data:result.data}:{ok:false,error:"Customer plan profile changed. Refresh and review again."};
  }
  async revokeDeploymentTerraformProfile(id:string,input:{requestVersion:number;profileId:string;expectedRevision:number}):Promise<ApiResult<CustomerPlanProfileView>> {
    const result=await this.terraformPlanRequest<unknown>("POST",`/api/desktop/deployments/${encodeURIComponent(id)}/terraform-plan-profile`,{operation:"revoke",...input});
    if(!result.ok)return result;return isCustomerPlanProfileView(result.data,id)&&result.data.status==="revoked"&&result.data.profile?.id===input.profileId&&result.data.profile.revision===input.expectedRevision+1?{ok:true,data:result.data}:{ok:false,error:"Customer plan revocation changed. Refresh and review again."};
  }
  async importDeploymentTerraformPlan(id:string,input:CustomerPlanImportInput):Promise<ApiResult<CustomerPlanImported>> {
    const result=await this.terraformPlanRequest<unknown>("POST",`/api/desktop/deployments/${encodeURIComponent(id)}/terraform-plans/import`,input);
    if(!result.ok)return result;return isCustomerPlanImported(result.data)?{ok:true,data:result.data}:{ok:false,error:"Customer plan evidence response is unavailable."};
  }
  private async terraformPlanRequest<T>(method:"GET"|"POST",path:string,body?:unknown):Promise<ApiResult<T>> {
    if(!this.config.sessionToken?.startsWith("axm.desk."))return {ok:false,error:"A currently paired desktop session is required for customer plan evidence."};
    try{
      const response=await fetch(`${this.config.apiBase}${path}`,{method,credentials:"omit",headers:{...this.headers(),...(method==="POST"?{"Content-Type":"application/json"}:{})},...(method==="POST"?{body:JSON.stringify(body)}:{})});
      const value=await response.json().catch(()=>null) as {ok?:boolean;data?:T;error?:unknown}|null;
      if(response.ok&&value?.ok===true&&value.data!==undefined)return {ok:true,data:value.data};
      return {ok:false,error:value?.error==="customer_plan_environment_immutable_new_request"?"customer_plan_environment_immutable_new_request":response.status===503?"customer_plan_storage_or_producer_unavailable":"customer_plan_refresh_and_review_required"};
    }catch{return {ok:false,error:"customer_plan_service_unavailable"};}
  }

  /** True when the desktop is not connected to an authenticated workspace. */
  isPreviewMode = false;

  /** True when a supported desktop credential is loaded for verification. */
  hasAuth(): boolean {
    return Boolean(this.config.sessionToken);
  }

  /**
   * A credential being present in the OS vault is not proof that it is still
   * valid. Startup calls this before mounting any authenticated workspace UI.
   */
  async verifyCurrentCredential(): Promise<CredentialVerificationResult> {
    return this.verifyCredentialCandidate(this.config.sessionToken);
  }

  /** Verify without changing transport or vault; never return raw service errors. */
  async verifyCredentialCandidate(token: string | undefined, signal?: AbortSignal): Promise<CredentialVerificationResult> {
    const failure = (failureKind: CredentialFailureKind): CredentialVerificationResult => ({ ok: false, failureKind,
      error: failureKind === "unavailable" ? "The workspace service could not be reached. Try again."
        : failureKind === "canceled" ? "Sign-in canceled."
        : "The saved sign-in could not be verified. Sign in again." });
    if (signal?.aborted) return failure("canceled");
    if (!token || (!token.startsWith("vxlk_") && !token.startsWith("axm.desk."))) return failure("invalid");
    const config = this.config;
    const controller = new AbortController();
    let settleBoundary: (result: CredentialVerificationResult) => void = () => {};
    const boundary = new Promise<CredentialVerificationResult>(resolve => {settleBoundary = resolve;});
    const onAbort = () => {controller.abort(); settleBoundary(failure("canceled"));};
    signal?.addEventListener("abort", onAbort, {once: true});
    const unsubscribe = this.subscribeContext(onAbort);
    const timer = setTimeout(() => {controller.abort(); settleBoundary(failure(signal?.aborted ? "canceled" : "unavailable"));}, 15000);
    try {
      const operation = async (): Promise<CredentialVerificationResult> => {
        try {
          const response = await fetch(`${config.apiBase.replace(/\/+$/, "")}/api/desktop/access`, {
            headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
            credentials: "omit", redirect: "error", cache: "no-store", signal: controller.signal,
          });
          if (this.config !== config) return failure("canceled");
          if (controller.signal.aborted) return failure(signal?.aborted ? "canceled" : "unavailable");
          if (!response.ok) {
            const rejected = failure(response.status === 401 || response.status === 403 ? "rejected"
              : response.status >= 500 || response.status === 408 || response.status === 429 ? "unavailable" : "invalid");
            // A recovery key gets the service's own reason (a fixed sentence about the key), never other service text.
            if (token.startsWith("vxlk_") && !rejected.ok && rejected.failureKind === "rejected") {
              const reason = (await response.json().catch(() => null) as { error?: { userMessage?: unknown } } | null)?.error?.userMessage;
              if (typeof reason === "string" && reason.length <= 300 && /^This key /.test(reason) && !/[\u0000-\u001f]/.test(reason)) return { ...rejected, error: reason };
            }
            return rejected;
          }
          const body = await response.json().catch(() => null);
          if (this.config !== config) return failure("canceled");
          if (controller.signal.aborted) return failure(signal?.aborted ? "canceled" : "unavailable");
          const identity = body?.ok ? parseDesktopIdentityResponse(body.data) : null;
          const expectedKind = token.startsWith("vxlk_") ? "api_key" : "desktop_session";
          return identity && identity.kind === expectedKind ? { ok: true, data: identity } : failure("invalid");
        } catch {return failure(signal?.aborted || this.config !== config ? "canceled" : "unavailable");}
      };
      return await Promise.race([operation(), boundary]);
    } finally {
      clearTimeout(timer);
      unsubscribe();
      signal?.removeEventListener("abort", onAbort);
      controller.abort();
    }
  }

  desktopBillingPortal(): Promise<ApiResult<{ url: string }>> {
    return this.post("/api/desktop/billing/portal", {});
  }

  /** Starts a one-time AI credit Checkout; the returned Stripe page opens in the browser. */
  creditCheckout(sku: string, idempotencyKey: string): Promise<ApiResult<{ url: string }>> {
    return this.post("/api/desktop/billing/checkout", { sku }, { "Idempotency-Key": idempotencyKey });
  }

  usageSummary(): Promise<ApiResult<DesktopUsageSummary>> {
    return this.get("/api/desktop/usage-summary");
  }

  /** The side menu's one card, most urgent first (lib/billing/sideOffer.ts); the menu shows the first not dismissed. */
  sideOffers(): Promise<ApiResult<{ offers: SideOffer[] }>> {
    return this.get("/api/desktop/side-offer");
  }

  /** HMAC-verified webhook delivery history for the paired workspace. */
  webhookDeliveries<T>(): Promise<ApiResult<T>> {
    return this.get("/api/desktop/webhook-deliveries");
  }

  /** Paired-session AGI cockpit; never falls back to dashboard cookies. */
  agiCockpit<T>(): Promise<ApiResult<T>> {
    return this.get("/api/desktop/agi-cockpit");
  }

  /** Manually trigger the tenant-scoped AGI sweep with the current desktop role. */
  runAgiCockpit<T>(): Promise<ApiResult<T>> {
    return this.post("/api/desktop/agi-cockpit", {});
  }

  /** Tenant-scoped AI provider observability for a paired desktop session. */
  aiCallLog<T>(args?: { engineName?: string; take?: number }): Promise<ApiResult<T>> {
    const params = new URLSearchParams();
    if (args?.engineName) params.set("engineName", args.engineName);
    if (args?.take) params.set("take", String(args.take));
    const query = params.toString();
    return this.get(`/api/desktop/ai-call-log${query ? `?${query}` : ""}`);
  }

  /** Immutable ReleaseOps audit events for the paired workspace. */
  releaseAudit<T>(args?: { kind?: string; limit?: number }): Promise<ApiResult<T>> {
    const params = new URLSearchParams();
    if (args?.kind) params.set("kind", args.kind);
    if (args?.limit) params.set("limit", String(args.limit));
    const query = params.toString();
    return this.get(`/api/desktop/release-audit${query ? `?${query}` : ""}`);
  }

  /** Decision-learning signals scoped to the paired workspace. */
  learningLoop<T>(): Promise<ApiResult<T>> {
    return this.get("/api/desktop/learning-loop");
  }

  /**
   * Phase 399 — call GET /api/v1/whoami. Returns the workspace + scopes
   * + quota snapshot, or a precise auth-failure code. Doesn't fall back
   * to mock — when whoami fails, callers should show the "paste API key"
   * UI instead of pretending to be authenticated.
   */
  async v1Whoami(): Promise<ApiResult<{
    apiKey: { id: string; env: "live" | "test"; scopes: ReadonlyArray<string> };
    organization: { id: string; planTier: string };
    quota: {
      monthlyLimit: number | null;
      currentCalls: number;
      remaining: number | null;
      ratio: number | null;
      nearLimit: boolean;
    };
    serverTimeSec: number;
  }>> {
    return this.getV1("/api/v1/whoami");
  }

  /**
   * Phase 393 — call GET /api/v1/release-gate. Returns the current
   * release-gate verdict so the desktop dashboard can render a deploy-
   * ready badge.
   */
  async v1ReleaseGate(): Promise<ApiResult<{
    hasRun: boolean;
    gate?: {
      passed: boolean;
      passRate: number;
      averageScore: number;
      summary: string;
      blockers: ReadonlyArray<{ kind: string; message: string }>;
    };
    regressionCount?: number;
    improvementCount?: number;
  }>> {
    return this.getV1("/api/v1/release-gate");
  }

  /**
   * POST /api/v1/pipelines/runs — trigger a new coding pipeline run.
   * Required scope: pipeline:trigger.
   *
   * When `idempotencyKey` is supplied, the platform deduplicates retries
   * Stripe-style (Phase 402): same key + same body returns the cached
   * response, same key + different body returns 422, in-flight returns
   * 409. Pass a UUID generated client-side per click.
   */
  async v1TriggerCodingRun(args: {
    instruction: string;
    repoRef: string;
    branchHint?: string;
    metadata?: Record<string, string>;
    idempotencyKey?: string;
  }): Promise<ApiResult<{
    runId: string;
    correlationId: string;
    status: string;
    pollUrl: string;
  }>> {
    return this.postV1(
      "/api/v1/pipelines/runs",
      {
        pipelineId: "ai_coding",
        instruction: args.instruction,
        repoRef: args.repoRef,
        ...(args.branchHint ? { branchHint: args.branchHint } : {}),
        ...(args.metadata ? { metadata: args.metadata } : {}),
      },
      args.idempotencyKey ? { "Idempotency-Key": args.idempotencyKey } : undefined,
    );
  }

  /**
   * GET /api/v1/pipelines/runs/[id] — single pipeline run + stages.
   * Required scope: pipeline:read. 404 when the runId doesn't exist
   * OR belongs to a different workspace (both collapsed to
   * "run_not_found" to prevent cross-tenant probing).
   */
  async v1GetPipelineRun(runId: string): Promise<ApiResult<{
    run: {
      id: string;
      pipelineId: string;
      status: "queued" | "running" | "succeeded" | "failed" | "awaiting_approval";
      triggeredBy: string;
      correlationId: string;
      startedAt: string;
      completedAt: string | null;
      errorSummary: string | null;
      stages: ReadonlyArray<{
        id: string;
        stageId: string;
        stageKind: string;
        ordering: number;
        status: string;
        completedAt: string | null;
        errorMessage: string | null;
      }>;
    };
  }>> {
    return this.getV1(`/api/v1/pipelines/runs/${encodeURIComponent(runId)}`);
  }

  /**
   * GET /api/v1/connectors/health — Phase 407.
   * Per-connector health (closed-union status + reason + ratio + age).
   * Required scope: pipeline:read.
   */
  async v1ConnectorsHealth(): Promise<ApiResult<{
    generatedAt: string;
    summary: {
      healthy: number;
      degraded: number;
      stale: number;
      auth_failed: number;
      rate_limited: number;
    };
    connectors: ReadonlyArray<{
      name: string;
      category: "cloud" | "vcs" | "db" | "monitoring" | "ide";
      status: "healthy" | "degraded" | "stale" | "auth_failed" | "rate_limited";
      stage: "auth" | "rate_limit" | "staleness" | "ratio" | "ok";
      reason: string;
      successRatio: number | null;
      ageMs: number | null;
      recentSuccessCount: number;
      recentErrorCount: number;
    }>;
  }>> {
    return this.getV1("/api/v1/connectors/health");
  }

  async v1ConnectorSetupDigest<T>(): Promise<ApiResult<T>> {
    return this.getV1<T>("/api/v1/connectors/setup-digest");
  }

  /**
   * POST /api/v1/pipelines/runs/[id]/decide — Phase 406-decide.
   * Records a vote on a pipeline run paused at an awaiting_approval
   * stage. Required scope: pipeline:trigger.
   *
   * Pipeline gates default to requiredApprovers=2: a single call from
   * the desktop records ONE vote and returns `isTerminal: false` until
   * a second authenticated machine principal votes. A key is not proof
   * of a human; caller labels cannot create additional voter identities.
   */
  async v1DecideApproval(args: {
    runId: string;
    decision: "approved" | "rejected";
    reason?: string;
    approverUserId?: string;
  }): Promise<ApiResult<{
    runId: string;
    approvalId: string;
    vote: "approved" | "rejected";
    snapshotStatus: "pending" | "approved" | "rejected" | "expired";
    approvedCount: number;
    rejectedCount: number;
    requiredApprovers: number;
    isTerminal: boolean;
    decidedAt: string | null;
    stageTransitioned: boolean;
  }>> {
    return this.postV1(
      `/api/v1/pipelines/runs/${encodeURIComponent(args.runId)}/decide`,
      {
        decision: args.decision,
        ...(args.reason ? { reason: args.reason } : {}),
        ...(args.approverUserId ? { approverUserId: args.approverUserId } : {}),
      },
    );
  }

  /**
   * GET /api/v1/pipelines/runs — list recent pipeline runs for the
   * authenticated workspace. Required scope: pipeline:read.
   * Default page size 25, max 100. Filter by status with `status`.
   */
  async v1ListPipelineRuns(args?: {
    limit?: number;
    cursor?: string;
    status?: "running" | "succeeded" | "failed" | "awaiting_approval";
  }): Promise<ApiResult<{
    runs: ReadonlyArray<{
      id: string;
      pipelineId: string;
      status: string;
      triggeredBy: string;
      correlationId: string;
      startedAt: string;
      completedAt: string | null;
      errorSummary: string | null;
      stageCount: number;
    }>;
    nextCursor: string | null;
  }>> {
    const params = new URLSearchParams();
    if (args?.limit)  params.set("limit",  String(args.limit));
    if (args?.cursor) params.set("cursor", args.cursor);
    if (args?.status) params.set("status", args.status);
    const qs = params.toString();
    return this.getV1(`/api/v1/pipelines/runs${qs ? "?" + qs : ""}`);
  }

  // ── Command center / control plane ────────────────────────────────
  commandCenterState():  Promise<ApiResult<CommandCenterStateLite>>   { return this.get("/api/command-center"); }

  async controlPlaneState(): Promise<ApiResult<ControlPlaneStateLite>> {
    // When a desktop session token is paired, prefer the Bearer-authenticated
    // endpoint so the call works cross-origin (cookie auth would fail).
    if (this.config.sessionToken) {
      const wrapped = await this.get<{ state: ControlPlaneStateLite }>("/api/desktop/state");
      if (wrapped.ok && wrapped.data?.state) {
        this.isPreviewMode = false;
        return { ok: true, data: wrapped.data.state };
      }
    }
    const res = await this.get<ControlPlaneStateLite>("/api/control-plane/state");
    if (res.ok) { this.isPreviewMode = false; return res; }
    this.isPreviewMode = true;
    return res;
  }
  controlPlaneActions(): Promise<ApiResult<{ nextBestActions: ControlPlaneStateLite["nextBestActions"] }>> { return this.get("/api/control-plane/next-actions"); }
  controlPlaneRefresh(): Promise<ApiResult<{ state: ControlPlaneStateLite }>> { return this.post("/api/control-plane/refresh", {}); }

  async startAwsReadOnlyEnrollment(input: AwsEnrollmentInput): Promise<ApiResult<AwsEnrollmentChallenge>> {
    const result = await this.cloudEnrollmentRequest<unknown>("POST", "/api/desktop/cloud/aws/enrollment", input);
    if (!result.ok) return result;
    return isAwsEnrollmentChallenge(result.data) ? { ok: true, data: result.data } : { ok: false, error: "The service returned an invalid AWS enrollment challenge." };
  }

  async completeAwsReadOnlyEnrollment(attemptId: string, externalId: string): Promise<ApiResult<{ account: DesktopAwsAccount }>> {
    const result = await this.cloudEnrollmentRequest<{ account?: unknown }>("POST", `/api/desktop/cloud/aws/enrollment/${encodeURIComponent(attemptId)}/complete`, { externalId });
    if (!result.ok) return result;
    return isDesktopAwsAccount(result.data?.account) ? { ok: true, data: { account: result.data.account } } : { ok: false, error: "The service returned an invalid AWS account verification result." };
  }

  async cloudOnboardingReadiness(): Promise<ApiResult<CloudOnboardingReadiness>> {
    const result = await this.cloudEnrollmentRequest<unknown>("GET", "/api/desktop/cloud/onboarding-readiness");
    if (!result.ok) return result;
    return isCloudOnboardingReadiness(result.data) ? { ok: true, data: result.data } : { ok: false, error: "Cloud setup status is unavailable." };
  }

  async desktopCloudAccounts(): Promise<ApiResult<{ accounts: DesktopAwsAccount[] }>> {
    const result = await this.cloudEnrollmentRequest<{ accounts?: unknown }>("GET", "/api/desktop/cloud/accounts");
    if (!result.ok) return result;
    return Array.isArray(result.data?.accounts) && result.data.accounts.every(isDesktopAwsAccount)
      ? { ok: true, data: { accounts: result.data.accounts } }
      : { ok: false, error: "The service returned an invalid cloud account list." };
  }

  async disconnectDesktopAwsAccount(accountId: string, expectedVersion: number): Promise<ApiResult<{ account: DesktopAwsAccount }>> {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) return { ok: false, error: "Refresh the AWS connection before disconnecting it." };
    const result = await this.cloudEnrollmentRequest<{ account?: unknown }>("POST", `/api/desktop/cloud/accounts/${encodeURIComponent(accountId)}/disconnect`, { expectedVersion });
    if (!result.ok) return result;
    const account = result.data?.account;
    return isDesktopAwsAccount(account) && account.id === accountId && !account.connected
      && account.connectionVersion >= expectedVersion && account.connectionVersion <= expectedVersion + 1
      ? { ok: true, data: { account } }
      : { ok: false, error: "The service did not confirm this AWS connection was disconnected. Refresh its state." };
  }

  async desktopAwsInventory(accountId: string): Promise<ApiResult<DesktopAwsInventory>> {
    const result = await this.cloudEnrollmentRequest<unknown>("GET", `/api/desktop/cloud/accounts/${encodeURIComponent(accountId)}/inventory`);
    if (!result.ok) return result;
    return isDesktopAwsInventory(result.data) ? { ok: true, data: result.data } : { ok: false, error: "The service returned an invalid bounded AWS inventory result." };
  }

  private async cloudEnrollmentRequest<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<ApiResult<T>> {
    // This enrollment requires a paired desktop bearer, never browser-cookie fallback.
    if (!this.config.sessionToken?.startsWith("axm.desk.")) return { ok: false, error: "A browser-paired desktop session is required for cloud enrollment." };
    const controller = new AbortController();
    let response: Response | undefined;
    let timedOut = false;
    const cancelBody = (value: Response) => {
      try { void value.body?.cancel().catch(() => {}); } catch { /* Already consumed or locked. */ }
    };
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      deadline = setTimeout(() => {
        timedOut = true;
        reject(new Error("aws_enrollment_timeout"));
        controller.abort();
      }, 25000);
    });
    try {
      // Race the complete read as well as aborting fetch: headers alone do not
      // complete a request, and a stalled body must not keep the UI busy.
      const operation = (async () => {
        const received = await fetch(`${this.config.apiBase}${path}`, {
          method, headers: { ...this.headers(), ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
          credentials: "omit", ...(method === "POST" ? { body: JSON.stringify(body) } : {}), signal: controller.signal,
        });
        response = received;
        if (controller.signal.aborted) {
          cancelBody(received);
          throw new Error("aws_enrollment_timeout");
        }
        const payload = await received.json().catch(() => null) as { ok?: boolean; data?: T; message?: unknown } | null;
        if (received.ok && payload?.ok === true && payload.data !== undefined) return { ok: true as const, data: payload.data };
        return { ok: false as const, error: typeof payload?.message === "string" ? payload.message : `Cloud enrollment is unavailable (HTTP ${received.status}).` };
      })();
      return await Promise.race([operation, timeout]);
    } catch {
      return { ok: false, error: timedOut
        ? "The AWS connection request timed out. Its outcome is unconfirmed; refresh connection state before trying again."
        : "The cloud enrollment service could not be reached. Its outcome is unconfirmed; refresh connection state before trying again." };
    } finally {
      clearTimeout(deadline);
      controller.abort();
      if (response) cancelBody(response);
    }
  }

  // ── Cloud connectors ──────────────────────────────────────────────
  awsValidate(input: { roleArn: string; externalId: string; region: string; requestLive?: boolean }): Promise<ApiResult<unknown>> {
    return this.post("/api/aws/validate", input);
  }
  awsScan(input: { roleArn: string; externalId: string; region: string; requestLive?: boolean }): Promise<ApiResult<unknown>> {
    return this.post("/api/aws/scan", input);
  }
  azureValidate(input: { tenantId: string; clientId: string; clientSecret: string; subscriptionId: string }): Promise<ApiResult<unknown>> {
    return this.post("/api/azure/validate", input);
  }
  gcpValidate(input: { projectId: string; serviceAccountJson: string }): Promise<ApiResult<unknown>> {
    return this.post("/api/gcp/validate", input);
  }

  // ── Security scanner ──────────────────────────────────────────────
  async securityScan(): Promise<ApiResult<SecurityScanLite>> {
    const res = await this.post<SecurityScanLite>("/api/security-scan", {});
    this.isPreviewMode = !res.ok;
    return res;
  }

  // ── Remediation ───────────────────────────────────────────────────
  async remediationPlan(): Promise<ApiResult<RemediationPipelineLite>> {
    const res = await this.post<RemediationPipelineLite>("/api/remediation/plan", {});
    this.isPreviewMode = !res.ok;
    return res;
  }
  remediationCandidates(): Promise<ApiResult<{ candidates: RemediationCandidateLite[] }>> { return this.post("/api/remediation/candidates", {}); }

  // ── Simulation ────────────────────────────────────────────────────
  async simulationsBatch(): Promise<ApiResult<SimulationsBatchLite>> {
    const res = await this.post<SimulationsBatchLite>("/api/simulations/create", {});
    this.isPreviewMode = !res.ok;
    return res;
  }
  simulationFromRemediation(candidateId: string): Promise<ApiResult<{ result: SimulationResultLite }>> {
    return this.post("/api/simulations/from-remediation", { candidateId });
  }

  // ── Orchestration ─────────────────────────────────────────────────
  async orchestration(): Promise<ApiResult<OrchestrationListLite>> {
    const res = await this.get<OrchestrationListLite>("/api/orchestration");
    this.isPreviewMode = !res.ok;
    return res;
  }
  decideApproval(id: string, decision: "approved" | "rejected", reason?: string): Promise<ApiResult<unknown>> {
    return this.post(`/api/orchestration/approvals/${encodeURIComponent(id)}/decide`, { decision, reason });
  }

  // ── Deployment operations ─────────────────────────────────────────
  private connectedActionRecovery=new Map<'teams'|'linear',{config:DesktopClientConfig;revision:number;input:ConnectedActionsRequest}>();
  connectedActionPending(provider:'teams'|'linear'){const p=this.connectedActionRecovery.get(provider);return p?.config===this.config&&p.revision===this.contextRevision?p.input:undefined}
  async listConnectedActions(provider:'teams'|'linear',lookup?:ConnectedActionLookup,signal?:AbortSignal):Promise<ConnectedActionsResult>{
    const config=this.config,revision=this.contextRevision,pending=this.connectedActionPending(provider);
    if(pending&&lookup&&'targets'in lookup)return{ok:false,error:'Recover the saved action before loading a different target.',errorCode:'connected_action_recovery_required',outcomeUnconfirmed:true};
    const recovery=pending?pending.action==='request'?{intentId:pending.intentId}:{id:pending.id}:lookup;
    const r=await connectedActionsRequest(this.savedTaskContext(),provider,undefined,recovery,signal);
    if(r.ok&&this.config===config&&this.contextRevision===revision&&pending){
      if(pending.action==='request'){const intent=r.data.actions[0]?.intent;if(!intent||(intent.sourceTask?.taskId!==pending.sourceTask?.taskId||intent.sourceTask?.taskVersion!==pending.sourceTask?.expectedVersion)||intent.intentId!==pending.intentId||intent.kind!==pending.kind||intent.teamId!==pending.teamId||['title','description','text','channelId','issueId','stateId'].some(k=>k in pending&&(pending as unknown as Record<string,unknown>)[k]!==undefined&&(pending as unknown as Record<string,unknown>)[k]!==((intent as unknown as Record<string,unknown>)[k])))return{ok:false,error:'The saved draft does not match this request. Keep it for recovery.',errorCode:'connected_action_recovery_required',outcomeUnconfirmed:true}}
      this.connectedActionRecovery.delete(provider);
    }return r;
  }
  async mutateConnectedAction(provider:'teams'|'linear',input:ConnectedActionsRequest,signal?:AbortSignal):Promise<ConnectedActionsResult>{
    if(this.connectedActionPending(provider))return{ok:false,error:'Recover the saved action before another change.',errorCode:'connected_action_recovery_required',outcomeUnconfirmed:true};
    const parsed=connectedActionsRequestSchema.safeParse(input);if(!parsed.success)return{ok:false,error:'Review the exact action details.',errorCode:'invalid_connected_action',outcomeUnconfirmed:false};
    const config=this.config,revision=this.contextRevision;this.connectedActionRecovery.set(provider,{config,revision,input:structuredClone(parsed.data)});
    const r=await connectedActionsRequest(this.savedTaskContext(),provider,parsed.data,undefined,signal);
    if((r.ok||input.action==='request'&&!r.ok&&r.errorCode==='bot_action_task_changed'&&!r.outcomeUnconfirmed)&&this.config===config&&this.contextRevision===revision)this.connectedActionRecovery.delete(provider);return r;
  }
  async retrySavingConnectedActionDraft(provider:'teams'|'linear',signal?:AbortSignal):Promise<ConnectedActionsResult>{
    const pending=this.connectedActionPending(provider);if(!pending||pending.action!=='request')return{ok:false,error:'Only saving the same unconfirmed draft can be retried. Execution is never retried.',errorCode:'connected_action_recovery_required',outcomeUnconfirmed:true};
    this.connectedActionRecovery.delete(provider);return this.mutateConnectedAction(provider,pending,signal);
  }
  private slackNotificationRecovery:{config:DesktopClient['config'];revision:number;requestId?:string;requestKey?:string;hold:boolean}|undefined;
  slackNotificationNeedsReload=()=>this.slackNotificationRecovery?.config===this.config&&this.slackNotificationRecovery?.revision===this.contextRevision&&this.slackNotificationRecovery.hold===true;
  slackNotificationRequestId(channelId:string,text:string,sourceTask?:BotActionTaskReference){const previous=this.slackNotificationRecovery,key=JSON.stringify(sourceTask?[channelId,text,sourceTask.taskId,sourceTask.expectedVersion]:[channelId,text]);if(previous?.config===this.config&&previous.revision===this.contextRevision&&previous.requestId){if(previous.requestKey!==key)return null;return previous.requestId}return crypto.randomUUID()}
  slackNotificationPendingDraft(channelId:string,sourceTask?:BotActionTaskReference){const p=this.slackNotificationRecovery;if(p?.config!==this.config||p.revision!==this.contextRevision||!p.requestKey)return '';try{const [channel,text,taskId,version]=JSON.parse(p.requestKey);return taskId===sourceTask?.taskId&&version===sourceTask?.expectedVersion&&channel===channelId&&typeof text==='string'?text:''}catch{return ''}}
  async listSlackNotifications(lookup?:SlackNotificationLookup,signal?:AbortSignal):Promise<SlackNotificationsResult>{
    const config=this.config,revision=this.contextRevision,pending=this.slackNotificationRecovery,owned=pending?.config===config&&pending.revision===revision;
    const r=await slackNotificationsRequest(this.savedTaskContext(),undefined,owned&&pending.requestId?{clientRequestId:pending.requestId}:lookup,signal);
    if(r.ok&&this.config===config&&this.contextRevision===revision&&owned){
      if(pending.requestId&&!r.data.approvals.some(a=>a.clientRequestId===pending.requestId&&JSON.stringify(a.intent.sourceTask?[a.intent.channelId,a.intent.text,a.intent.sourceTask.taskId,a.intent.sourceTask.taskVersion]:[a.intent.channelId,a.intent.text])===pending.requestKey))return{ok:false,error:'The earlier notification draft could not be found. Keep its original request and reload history before another action.'};
      this.slackNotificationRecovery=undefined;
    }
    return r;
  }
  async mutateSlackNotification(input:SlackNotificationRequest,signal?:AbortSignal):Promise<SlackNotificationsResult>{
    if(this.slackNotificationNeedsReload())return{ok:false,error:'Reload notification history before another action.'};
    const config=this.config,revision=this.contextRevision,previous=this.slackNotificationRecovery;
    if(input.action==='request'&&previous?.config===config&&previous.revision===revision&&previous.requestId&&(input.clientRequestId!==previous.requestId||JSON.stringify(input.sourceTask?[input.channelId,input.text,input.sourceTask.taskId,input.sourceTask.expectedVersion]:[input.channelId,input.text])!==previous.requestKey))return{ok:false,error:'The earlier draft outcome is unresolved. Reload its saved history before starting a different draft.'};
    this.slackNotificationRecovery={config,revision,hold:true,...(input.action==='request'?{requestId:input.clientRequestId,requestKey:JSON.stringify(input.sourceTask?[input.channelId,input.text,input.sourceTask.taskId,input.sourceTask.expectedVersion]:[input.channelId,input.text])}:previous?.config===config&&previous.revision===revision?{requestId:previous.requestId,requestKey:previous.requestKey}:{})};
    const r=await slackNotificationsRequest(this.savedTaskContext(),input,undefined,signal);if(!r.ok&&input.action==='request'&&r.errorCode==='bot_action_task_changed'&&this.config===config&&this.contextRevision===revision)this.slackNotificationRecovery=undefined;if(r.ok&&this.config===config&&this.contextRevision===revision)this.slackNotificationRecovery=input.action!=='request'&&previous?.config===config&&previous.revision===revision&&previous.requestId?{...previous,hold:false}:undefined;return r;
  }
  listSlackChannels(cursor?:string,signal?:AbortSignal):Promise<SlackChannelsResult>{return readSlackChannels(this.savedTaskContext(),cursor,signal)}
  private githubReconnectHold:{config:DesktopClient['config'];revision:number}|undefined;
  githubReconnectNeedsReload=()=>this.githubReconnectHold?.config===this.config&&this.githubReconnectHold?.revision===this.contextRevision;
  async reloadGitHubReconnectStatus(){const config=this.config,revision=this.contextRevision;const r=await this.integrationStatus();if(r.ok&&this.config===config&&this.contextRevision===revision)this.githubReconnectHold=undefined;return r}
  verifyExistingGitHubConnection(signal?:AbortSignal):Promise<ReleasePlanResult<GithubReconnectChallenge>> {
    if(this.githubReconnectNeedsReload())return Promise.resolve({ok:false,error:'Reload GitHub status before verifying again.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/integrations/github/reconnect',{action:'verify'},(v):v is GithubReconnectChallenge=>githubReconnectChallengeSchema.safeParse(v).success,signal);
  }
  async confirmExistingGitHubConnection(challengeId:string,signal?:AbortSignal):Promise<ReleasePlanResult<GithubReconnectConfirmation>> {
    if(this.githubReconnectNeedsReload()||!/^github_reconnect_[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(challengeId))return{ok:false,error:'Reload GitHub status before reconnecting.',outcomeUnconfirmed:false};
    const config=this.config,revision=this.contextRevision;this.githubReconnectHold={config,revision};
    const r=await releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/integrations/github/reconnect',{action:'confirm',challengeId,expectedVersion:0},(v):v is GithubReconnectConfirmation=>githubReconnectConfirmationSchema.safeParse(v).success,signal);
    if(r.ok&&this.config===config&&this.contextRevision===revision)this.githubReconnectHold=undefined;return r;
  }
  async integrationStatus(): Promise<ApiResult<DesktopIntegrationStatus>> {
    const config=this.config,base=config.apiBase,token=config.sessionToken,revision=this.contextRevision,generation=++this.integrationStatusGeneration;
    const result=await this.get<DesktopIntegrationStatus>("/api/desktop/integrations");
    if(result.ok&&this.config===config&&this.config.apiBase===base&&this.config.sessionToken===token&&this.contextRevision===revision&&generation===this.integrationStatusGeneration&&Array.isArray(result.data.collaboration)){
      let changed=false;
      for(const provider of ['slack','teams'] as const){const rows=result.data.collaboration.filter(r=>r&&r.provider===provider);if(rows.length!==1)continue;const row=rows[0];if(typeof row.recoveryReceipt!=='string'||!/^[a-f0-9]{64}$/.test(row.recoveryReceipt))continue;
        const hold=this.validationHolds.get(provider);
        if(hold){if(hold.base!==config.apiBase||hold.token!==config.sessionToken||hold.revision!==revision||hold.state!=='unknown'||!hold.receipt||hold.receipt===row.recoveryReceipt||row.status!=='pending')continue;this.validationHolds.delete(provider);changed=true}
        this.consentReceipts.set(provider,{config,base,token,revision,receipt:row.recoveryReceipt});
      }
      if(changed)for(const listener of this.validationListeners)listener();
    }
    return result;
  }

  startIntegrationConnection(provider: "github" | "slack" | "teams" | "linear"): Promise<ApiResult<{ consentUrl: string }>> {
    return this.post(`/api/desktop/integrations/${encodeURIComponent(provider)}/connect`, {});
  }

  listAgentSkills(): Promise<ApiResult<{ skills: AgentSkillCatalogItem[]; storageAvailable?: boolean }>> {
    return this.get("/api/desktop/agent/skills");
  }

  microsoftLearn(input: {action: "check"} | {action: "search"; query: string}): Promise<ApiResult<{searchAvailable: true} | {results: Array<{title: string; excerpt: string; url: string}>}>> {
    return this.post("/api/desktop/mcp/microsoft-learn", input);
  }

  listConnectors(): Promise<ApiResult<ConnectorMarketplaceData>> {
    return this.get("/api/desktop/connectors");
  }

  connectorAction(input: ConnectorActionInput): Promise<ApiResult<ConnectorActionResult>> {
    return this.post("/api/desktop/connectors", input);
  }

  updateAgentSkill(skillId: string, action: "install" | "enable" | "disable" | "remove"): Promise<ApiResult<{ skillId: string; status: string }>> {
    return this.post("/api/desktop/agent/skills", { skillId, action });
  }

  validateGitHubReadOnly(): Promise<ApiResult<{ status: "validated_read_only" }>> {
    return this.post("/api/desktop/integrations/github/validate", {});
  }

  validateSlackConnection(): Promise<CollaborationValidationResult> {
    return this.validateCollaboration("slack");
  }

  validateTeamsConnection(): Promise<CollaborationValidationResult> {
    return this.validateCollaboration("teams");
  }

  validateLinearConnection(): Promise<ApiResult<{ status: "active" }>> {
    return this.post("/api/desktop/integrations/linear/validate", {});
  }

  // ── Pipeline run map (GitHub Actions runs read through the V19 GitHub App) ──
  /** Without a repository the server opens the one in context (a running run, then `preferred`, then the newest activity). */
  pipelineRuns(repository?: string | null, preferred?: string | null): Promise<ApiResult<PipelineRunList>> {
    return this.get(`/api/desktop/pipeline-runs${repositoryQuery(repository, preferred)}`);
  }

  pipelineRun(repository: string, runId: number): Promise<ApiResult<PipelineRunGraph>> {
    return this.get(`/api/desktop/pipeline-runs/${runId}?repository=${encodeURIComponent(repository)}`);
  }

  /** The end of a job's log, or with `step` only what that step wrote. */
  pipelineJobLog(repository: string, runId: number, jobId: number, step?: number): Promise<ApiResult<PipelineJobLog>> {
    return this.get(`/api/desktop/pipeline-runs/${runId}/jobs/${jobId}/log?repository=${encodeURIComponent(repository)}${step ? `&step=${step}` : ""}`);
  }

  /** Re-runs one job of a finished run (and the jobs that depend on it). Owners and admins; audited. */
  rerunPipelineJob(runId: number, input: { repository: string; jobId: number; debug?: boolean }): Promise<ApiResult<{ action: "rerun_job" }>> {
    return this.post(`/api/desktop/pipeline-runs/${runId}/actions`, { repository: input.repository, action: "rerun_job", jobId: input.jobId, ...(input.debug ? { debug: true } : {}) });
  }

  /** debug: re-run with GitHub's runner and step debug logging turned on (ignored for cancel). */
  controlPipelineRun(runId: number, input: { repository: string; action: PipelineRunAction; debug?: boolean }): Promise<ApiResult<{ action: PipelineRunAction }>> {
    return this.post(`/api/desktop/pipeline-runs/${runId}/actions`, input);
  }

  /** Measured CI speed for one repository over the last 7 days (GitHub's own timestamps). */
  pipelineSpeed(repository?: string | null, preferred?: string | null): Promise<ApiResult<PipelineSpeedData>> {
    return this.get(`/api/desktop/pipeline-speed${repositoryQuery(repository, preferred)}`);
  }

  /** Cancels runs a newer run of the same workflow and branch already replaced. Owners and admins; audited per run. */
  cancelSupersededRuns(repository: string): Promise<ApiResult<{ cancelled: number; skipped: number }>> {
    return this.post("/api/desktop/pipeline-speed/cancel-superseded", { repository });
  }

  /** Switches automatic cancel of replaced runs on or off for one repository. Owners and admins; audited. */
  setPipelineAutoCancel(repository: string, enabled: boolean): Promise<ApiResult<{ enabled: boolean }>> {
    return this.post("/api/desktop/pipeline-speed/auto-cancel", { repository, enabled });
  }

  decidePipelineGate(runId: number, input: { repository: string; decision: "approve" | "reject"; note: string; gate: { kind: "v19_approval"; requestId: string } | { kind: "github_environment"; environment: string } }): Promise<ApiResult<{ state: "approved" | "rejected" | "first_approval_recorded" }>> {
    return this.post(`/api/desktop/pipeline-runs/${runId}/decision`, input);
  }

  airflowConnection(): Promise<ApiResult<{ connected: boolean; status: string; connectionId?: string; connectionUpdatedAt?: string; baseUrl?: string; version?: string | null; dagCount?: number | null; authMode?: string; lastValidatedAt?: string | null }>> {
    return this.get("/api/desktop/airflow/connection");
  }

  saveAirflowConnection(input: { baseUrl: string; authMode: "username_password" | "token"; username?: string; password?: string; token?: string }): Promise<ApiResult<{ status: string; baseUrl: string; version: string | null; dagCount: number }>> {
    return this.put("/api/desktop/airflow/connection", input);
  }

  disconnectAirflow(): Promise<ApiResult<{ disconnected: boolean }>> { return this.delete("/api/desktop/airflow/connection"); }
  /** Read-only Batches providers. Connecting grants observation only. */
  releaseSignals(release: string, commit?: string | null): Promise<ApiResult<ReleaseSignalsDto>> {
    const q = new URLSearchParams({ release, ...(commit ? { commit } : {}) });
    return this.get(`/api/desktop/releases/signals?${q}`);
  }
  signalConnection(provider: SignalProviderId): Promise<ApiResult<SignalConnectionState>> { return this.get(`/api/desktop/signals/${provider}/connection`); }
  saveSignalConnection(provider: SignalProviderId, input: Record<string, string>): Promise<ApiResult<SignalConnectionState>> { return this.put(`/api/desktop/signals/${provider}/connection`, input); }
  disconnectSignalConnection(provider: SignalProviderId): Promise<ApiResult<{ provider: SignalProviderId; disconnected: boolean }>> { return this.delete(`/api/desktop/signals/${provider}/connection`); }
  /** V19 Batch (docs/product/v19-batch.md): `query` is "", "flow=<id>" or "run=<id>". */
  v19BatchRead<T = unknown>(query = ""): Promise<ApiResult<T>> { return this.get(`/api/desktop/v19-batch${query ? `?${query}` : ""}`); }
  v19BatchAction<T = unknown>(body: Record<string, unknown>): Promise<ApiResult<T>> { return this.post("/api/desktop/v19-batch", body); }
  batchConnection(provider: BatchProviderId): Promise<ApiResult<BatchConnectionState>> { return this.get(`/api/desktop/batch/${provider}/connection`); }
  saveBatchConnection(provider: BatchProviderId, input: { baseUrl: string; token: string; namespace?: string; ca?: string; allowActions?: boolean; pageOnFailure?: boolean }): Promise<ApiResult<BatchConnectionState>> { return this.put(`/api/desktop/batch/${provider}/connection`, input); }
  batchJobs(provider: BatchProviderId): Promise<ApiResult<{ provider: BatchProviderId; jobs: BatchSchedulerJob[]; actionsEnabled: boolean; pageOnFailure?: boolean; observedAt: string }>> { return this.get(`/api/desktop/batch/${provider}/jobs`); }
  batchRuns(provider: BatchProviderId, jobId: string): Promise<ApiResult<{ provider: BatchProviderId; jobId: string; runs: BatchSchedulerRun[]; observedAt: string }>> { return this.get(`/api/desktop/batch/${provider}/runs?job=${encodeURIComponent(jobId)}`); }
  batchAction(provider: BatchProviderId, input: { jobId: string; action: BatchSchedulerAction; reason: string; runId?: string }): Promise<ApiResult<{ correlationId: string; runId?: string; paused?: boolean; stopping?: true }>> { return this.post(`/api/desktop/batch/${provider}/actions`, input); }
  batchEvidence(): Promise<ApiResult<{ entries: BatchEvidenceEntry[] }>> { return this.get(`/api/desktop/batch/evidence`); }
  disconnectBatchConnection(provider: BatchProviderId): Promise<ApiResult<{ provider: BatchProviderId; disconnected: boolean }>> { return this.delete(`/api/desktop/batch/${provider}/connection`); }
  listAirflowDags(): Promise<ApiResult<{ dags: AirflowDag[] }>> { return this.get("/api/desktop/airflow/dags"); }
  listAirflowTaskInstances(dagId: string, dagRunId: string, offset = 0): Promise<ApiResult<AirflowTaskPage>> {
    return this.get(`/api/desktop/airflow/dags/${encodeURIComponent(dagId)}/runs/${encodeURIComponent(dagRunId)}/tasks?offset=${offset}`);
  }

  listAirflowDagRuns(dagId: string): Promise<ApiResult<{ runs: AirflowDagRun[] }>> { return this.get(`/api/desktop/airflow/dags/${encodeURIComponent(dagId)}/runs`); }
  triggerAirflowDag(dagId: string): Promise<ApiResult<{ run: AirflowDagRun }>> { return this.post(`/api/desktop/airflow/dags/${encodeURIComponent(dagId)}/runs`, {}); }
  listAirflowAutomations(): Promise<ApiResult<{ automations: AirflowAutomation[]; executions: AirflowAutomationExecution[] }>> { return this.get("/api/desktop/airflow/automations"); }
  createAirflowAutomation(input: Record<string, unknown>): Promise<ApiResult<{ automation: AirflowAutomation }>> { return this.post("/api/desktop/airflow/automations", input); }
  setAirflowAutomationEnabled(id: string, enabled: boolean): Promise<ApiResult<{ automation: AirflowAutomation }>> { return this.patch(`/api/desktop/airflow/automations/${encodeURIComponent(id)}`, { enabled }); }
  getAirflowExecutionReview(id: string): Promise<ApiResult<AirflowRestartReviewDto>> { return this.get(`/api/desktop/airflow/executions/${encodeURIComponent(id)}/review`); }
  approveAirflowExecution(id: string, expectedReviewDigest?: string): Promise<ApiResult<Record<string, unknown>>> { return this.post(`/api/desktop/airflow/executions/${encodeURIComponent(id)}/approve`, expectedReviewDigest === undefined ? {} : { expectedReviewDigest }); }
  rejectAirflowExecution(id: string): Promise<ApiResult<{ rejected: boolean }>> { return this.post(`/api/desktop/airflow/executions/${encodeURIComponent(id)}/reject`, {}); }

  createGithubBranch(input: { repositoryFullName: string; baseBranch: string; newBranchName: string }): Promise<ApiResult<{ ref: string; sha: string }>> {
    return this.post("/api/desktop/github/branch", input);
  }

  commitGithubFile(input: { repositoryFullName: string; branch: string; path: string; content: string; message: string }): Promise<ApiResult<{ sha: string; htmlUrl: string }>> {
    return this.post("/api/desktop/github/commit", input);
  }

  openGithubPullRequest(input: { repositoryFullName: string; head: string; base: string; title: string; body?: string }): Promise<ApiResult<{ number: number; htmlUrl: string }>> {
    return this.post("/api/desktop/github/pull-request", input);
  }

  listGithubPulls(): Promise<ApiResult<{ repositories: GithubPullRepository[] }>> {
    return this.get("/api/desktop/github/pulls");
  }

  readGithubPull(repository: string, number: number): Promise<ApiResult<GithubPullDetail>> {
    const [owner, repo] = repository.split("/");
    return this.get(`/api/desktop/github/pulls/${encodeURIComponent(owner ?? "")}/${encodeURIComponent(repo ?? "")}/${number}`);
  }

  /** The V19 Runner test job for one commit, or null when V19 Runner hasn't tested it. */
  readRunnerTestJob(repository: string, commitSha: string): Promise<ApiResult<RunnerTestJob | null>> {
    return this.get(`/api/desktop/runner-jobs?repository=${encodeURIComponent(repository)}&commit=${encodeURIComponent(commitSha)}`);
  }

  /** Run a failed, timed-out or cancelled test job again on the same commit. */
  rerunRunnerTestJob(jobId: string): Promise<ApiResult<Record<string, never>>> {
    return this.post(`/api/desktop/runner-jobs/${encodeURIComponent(jobId)}/rerun`, {});
  }

  cancelRunnerTestJob(jobId: string): Promise<ApiResult<Record<string, never>>> {
    return this.post(`/api/desktop/runner-jobs/${encodeURIComponent(jobId)}/cancel`, {});
  }

  requestGithubMergeApproval(repository: string, number: number): Promise<ApiResult<{ requests: Array<{ id: string; environment: string; status: string; created: boolean }> }>> {
    const [owner, repo] = repository.split("/");
    return this.post(`/api/desktop/github/pulls/${encodeURIComponent(owner ?? "")}/${encodeURIComponent(repo ?? "")}/${number}/approval`, {});
  }

  mergeGithubPull(repository: string, number: number, input: { style: "squash" | "merge" | "rebase"; headSha: string }): Promise<ApiResult<{ mergeCommitSha: string; environments: string[] }>> {
    const [owner, repo] = repository.split("/");
    return this.post(`/api/desktop/github/pulls/${encodeURIComponent(owner ?? "")}/${encodeURIComponent(repo ?? "")}/${number}/merge`, input);
  }

  mintGithubCloneToken(input: { repositoryFullName: string; purpose?: "clone" | "pull" | "push"; branch?: string }): Promise<ApiResult<{ cloneUrl: string }>> {
    return this.post("/api/desktop/github/clone-token", input);
  }

  listGithubRepositories(): Promise<ApiResult<{
    repositories: Array<{
      id: string;
      name: string;
      fullName: string;
      owner: string;
      defaultBranch: string;
      visibility: "private" | "public";
    }>;
    totalCount: number;
    truncated: boolean;
  }>> {
    return this.get("/api/desktop/github/repositories");
  }

  listGithubBranches(repositoryFullName: string): Promise<ApiResult<{
    branches: Array<{ name: string; commitSha: string; protected: boolean }>;
    truncated: boolean;
  }>> {
    return this.get(`/api/desktop/github/branches?repositoryFullName=${encodeURIComponent(repositoryFullName)}`);
  }

  listGithubFiles(repositoryFullName: string, branch: string): Promise<ApiResult<{
    files: Array<{ path: string; size: number }>;
    truncated: boolean;
  }>> {
    return this.get(`/api/desktop/github/files?repositoryFullName=${encodeURIComponent(repositoryFullName)}&branch=${encodeURIComponent(branch)}`);
  }

  listGithubWorkflows(repositoryFullName: string, ref: string): Promise<ApiResult<{
    repositoryFullName: string; ref: string;
    files: Array<{ name: string; path: string; blobSha: string }>;
  }>> {
    return this.get(`/api/desktop/github/workflows?repositoryFullName=${encodeURIComponent(repositoryFullName)}&branch=${encodeURIComponent(ref)}`);
  }

  /** Per commit: how many blocking checks passed, failed or have no result. */
  summarizeCommitChecks(commits: string[]): Promise<ApiResult<{ commits: Record<string, { total: number; passed: number; failed: number; missing: number }> }>> {
    return this.get(`/api/desktop/checks/results?commits=${encodeURIComponent(commits.join(","))}`);
  }

  /** Blocking deployment checks that must have passed for a commit before a deployment is dispatched. */
  listBlockingDeploymentChecks(): Promise<ApiResult<{ checks: Array<{ key: string; name: string; kind: string; stage: string; enforced: boolean }> }>> {
    return this.get("/api/desktop/checks/blocking");
  }

  /** Every deployment check in the workspace with its latest result (Settings → Checks). */
  listDeploymentCheckCatalog(): Promise<ApiResult<{ canEdit: boolean; resultsAvailable: boolean; checks: WorkspaceDeploymentCheck[] }>> {
    return this.get("/api/desktop/checks/catalog");
  }

  /** The workspace's runbooks with their recent runs (the Runbooks screen). */
  listRunbooks(): Promise<ApiResult<{ runbooks: WorkspaceRunbook[] }>> {
    return this.get("/api/desktop/runbooks");
  }

  /** Tenants, their rollout rings and environments, and what each runs now (Settings → Tenants). */
  listTenants(): Promise<ApiResult<{ tenants: WorkspaceTenant[] }>> {
    return this.get("/api/desktop/tenants");
  }

  /** Canary and blue-green rollouts V19 is steering now. */
  listRollouts(): Promise<ApiResult<{ rollouts: WorkspaceRollout[]; canControl: boolean }>> {
    return this.get("/api/desktop/rollouts");
  }

  /** Pause, resume, promote early or abort a live rollout. Owners and admins; the workflow reads it at its next step. */
  controlRollout(executionId: string, control: "pause" | "resume" | "promote" | "abort"): Promise<ApiResult<{ control: string }>> {
    return this.post("/api/desktop/rollouts", { executionId, control });
  }

  /** This workspace's API keys, never their secrets. Owners and admins. */
  listApiKeys(): Promise<ApiResult<{ apiKeys: WorkspaceApiKey[]; /** The workspace's own key policy; null when unread. */ policy?: { maxDays: number | null; requireCidrsLive: boolean } | null }>> {
    return this.get("/api/desktop/api-keys");
  }

  /** Mint an API key under the self-service policy. The secret (plaintext) is returned this once only. */
  createApiKey(input: { name: string; scopes: string[]; expiresInDays: number; env: "live" | "test"; allowedIps?: string }): Promise<ApiResult<{ apiKey: { id: string; prefix: string; env: string; scopes: string[]; expiresAt: string | null; plaintext: string; allowedCidrs: string[] } }>> {
    return this.post("/api/desktop/api-keys", input);
  }

  revokeApiKey(id: string): Promise<ApiResult<{ revoked: boolean }>> {
    return this.delete(`/api/desktop/api-keys/${encodeURIComponent(id)}`);
  }

  /** Replace a key with a same-shaped one; the old key works for the chosen overlap. The new secret is returned this once only. */
  rotateApiKey(id: string, overlapHours: number): Promise<ApiResult<{ apiKey: { id: string; prefix: string; env: string; scopes: string[]; expiresAt: string | null; plaintext: string; allowedCidrs: string[] }; oldKeyEndsAt: string }>> {
    return this.post(`/api/desktop/api-keys/${encodeURIComponent(id)}/rotate`, { overlapHours });
  }

  getGithubWorkflowInputs(repositoryFullName: string, ref: string, path: string): Promise<ApiResult<{
    source: { repositoryFullName: string; ref: string; path: string; blobSha: string };
    inputs: WorkflowDispatchInput[];
  }>> {
    return this.get(`/api/desktop/github/workflow-inputs?repositoryFullName=${encodeURIComponent(repositoryFullName)}&branch=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`);
  }

  listEnvironments(): Promise<ApiResult<{
    environments: Array<{ id: string; slug: string; name: string; tier: string; displayOrder: number; hasApprovalPolicy: boolean; tags?: string[]; changeWindowRule?: unknown; createdAtIso: string }>;
  }>> {
    return this.get("/api/desktop/environments");
  }

  /** Replace an environment's change window rule (null clears it); refused if it changed since `expectedRule` was read. */
  /** End an active freeze early. `why` is recorded with who ended it in the audit log. Owners and admins. */
  endDeploymentFreeze(freezeReason: string, why: string): Promise<ApiResult<{ environments: string[]; auditRecorded: boolean }>> {
    return this.post("/api/desktop/environments/freeze/end", { freezeReason, why });
  }

  setEnvironmentChangeWindow(environmentId: string, rule: unknown, expectedRule: unknown): Promise<ApiResult<{ id: string; changeWindowRule: unknown }>> {
    return this.put(`/api/desktop/environments/${encodeURIComponent(environmentId)}/change-window`, { rule, expectedRule: expectedRule ?? null });
  }

  /** Replace an environment's tags; refused if they changed since `expectedTags` was read. */
  getEnvironmentApprovals(environmentId: string): Promise<ApiResult<{ level: number; approversShort: number }>> {
    return this.get(`/api/desktop/environments/${encodeURIComponent(environmentId)}/approvals`);
  }

  setEnvironmentApprovals(environmentId: string, level: 0 | 1 | 2): Promise<ApiResult<{ level: number; approversShort: number }>> {
    return this.put(`/api/desktop/environments/${encodeURIComponent(environmentId)}/approvals`, { level });
  }

  setEnvironmentTags(environmentId: string, tags: string[], expectedTags: string[]): Promise<ApiResult<{ id: string; tags: string[] }>> {
    return this.put(`/api/desktop/environments/${encodeURIComponent(environmentId)}/tags`, { tags, expectedTags });
  }

  createEnvironment(input: { slug: string; name: string; tier: string }): Promise<ApiResult<{ id: string; slug: string; name: string; tier: string; created: boolean }>> {
    return this.post("/api/desktop/environments", input);
  }

  getDeploymentTarget(environmentId: string): Promise<ApiResult<{
    target: { roleArn: string; region: string; ecsCluster: string; ecsService: string } | null;
  }>> {
    return this.get(`/api/desktop/environments/deployment-target?environmentId=${encodeURIComponent(environmentId)}`);
  }

  saveDeploymentTarget(input: { environmentId: string; roleArn: string; region: string; ecsCluster: string; ecsService: string }): Promise<ApiResult<{ roleArn: string; region: string; ecsCluster: string; ecsService: string }>> {
    return this.post("/api/desktop/environments/deployment-target", input);
  }

  listWorkflowTargets(environmentId: string): Promise<ApiResult<{ targets: Array<{ id: string; repositoryFullName: string; workflowFile: string }> }>> {
    return this.get(`/api/desktop/environments/workflow-targets?environmentId=${encodeURIComponent(environmentId)}`);
  }

  saveWorkflowTarget(input: { environmentId: string; repositoryFullName: string; workflowFile: string }): Promise<ApiResult<{ id: string }>> {
    return this.post("/api/desktop/environments/workflow-targets", input);
  }

  listRunnerTargets(environmentId: string): Promise<ApiResult<{ targets: Array<{ id: string; repositoryFullName: string; serverId: string; serverIds?: string[]; rolloutWindow?: string | null; onFailure?: string | null }>; servers: Array<{ id: string; name: string; ready: boolean }>; processPath: string }>> {
    return this.get(`/api/desktop/environments/runner-targets?environmentId=${encodeURIComponent(environmentId)}`);
  }

  saveRunnerTarget(input: { environmentId: string; repositoryFullName: string; serverIds: string[]; rolloutWindow?: string | null; onFailure?: "stop" | "ask" }): Promise<ApiResult<{ id: string }>> {
    return this.post("/api/desktop/environments/runner-targets", input);
  }

  removeRunnerTarget(environmentId: string, repositoryFullName: string): Promise<ApiResult<unknown>> {
    return this.delete(`/api/desktop/environments/runner-targets?environmentId=${encodeURIComponent(environmentId)}&repositoryFullName=${encodeURIComponent(repositoryFullName)}`);
  }

  removeWorkflowTarget(environmentId: string, repositoryFullName: string): Promise<ApiResult<unknown>> {
    return this.delete(`/api/desktop/environments/workflow-targets?environmentId=${encodeURIComponent(environmentId)}&repositoryFullName=${encodeURIComponent(repositoryFullName)}`);
  }

  /** Read-only: apps this environment runs on the workspace's own servers (V19 Hosting). Changed in the cockpit. */
  listHostingTargets(environmentId: string): Promise<ApiResult<{ targets: HostingTargetView[] }>> {
    return this.get(`/api/desktop/environments/hosting-targets?environmentId=${encodeURIComponent(environmentId)}`);
  }

  listServiceTargets(environmentId: string): Promise<ApiResult<{ targets: ServiceDeploymentTarget[] }>> {
    return this.get(`/api/desktop/environments/service-targets?environmentId=${encodeURIComponent(environmentId)}`);
  }

  saveServiceTarget(input: { environmentId: string } & Omit<ServiceDeploymentTarget, "id">): Promise<ApiResult<ServiceDeploymentTarget>> {
    return this.post("/api/desktop/environments/service-targets", input);
  }

  removeServiceTarget(environmentId: string, repositoryFullName: string): Promise<ApiResult<unknown>> {
    return this.delete(`/api/desktop/environments/service-targets?environmentId=${encodeURIComponent(environmentId)}&repositoryFullName=${encodeURIComponent(repositoryFullName)}`);
  }

  triggerAwsDeploy(input: { repositoryFullName: string; environmentId: string; sourceRef: string; sourceKind: "branch" | "tag"; pullRequestNumber?: number; promotedFromExecutionId?: string; emergencyBypass?: boolean; bypassReason?: string; stabilityReason?: string; guardFixReason?: string; changeTicket?: string; releaseRequestId?: string; idempotencyKey: string }): Promise<ApiResult<{ evidence?: DeploymentExecutionEvidence; dispatched: boolean; execution: DeploymentExecution | null; trackingAvailable: boolean; policyId: string | null; sourceRef: string; sourceKind: "branch" | "tag"; governanceMode: "policy_enforced" | "emergency_bypass" }>> {
    const { idempotencyKey, ...body } = input;
    return this.post("/api/desktop/environments/deploy", body, { "Idempotency-Key": idempotencyKey });
  }

  /** Where one release is across the environments a tag selector matches, ring by ring. Read-only. */
  fanOutStatus(input: { selector: string; repositoryFullName: string; ref: string; refKind: "branch" | "tag" }): Promise<ApiResult<FanOutStatusDto>> {
    const q = new URLSearchParams({ selector: input.selector, repositoryFullName: input.repositoryFullName, ref: input.ref, refKind: input.refKind });
    return this.get(`/api/desktop/environments/fan-out?${q.toString()}`);
  }

  /** Redeploy an earlier successful deployment (same commit and digest) in its environment. */
  rollbackDeployment(input: { executionId: string; idempotencyKey: string }): Promise<ApiResult<{ dispatched: boolean; rollback: true; rolledBackTo: string; replaced?: string; execution: DeploymentExecution | null; trackingAvailable?: boolean }>> {
    return this.post("/api/desktop/environments/rollback", { executionId: input.executionId }, { "Idempotency-Key": input.idempotencyKey });
  }

  /** Stop a running deployment (GitHub cancels its queued and running jobs). */
  cancelDeployment(executionId: string): Promise<ApiResult<{ id: string; action: "cancel"; status: string }>> {
    return this.post(`/api/desktop/environments/deployments/${encodeURIComponent(executionId)}/cancel`, {});
  }

  /** Re-run the failed jobs of a failed deployment: same commit, within 24 hours, change window re-checked. */
  retryDeployment(executionId: string): Promise<ApiResult<{ id: string; action: "retry"; status: string }>> {
    return this.post(`/api/desktop/environments/deployments/${encodeURIComponent(executionId)}/retry`, {});
  }

  listDeployApprovalsToDecide(): Promise<ApiResult<{ requests: DeployApprovalRequestView[] }>> {
    return this.get("/api/desktop/deploy-approvals?for=me");
  }

  /** Agent gateway requests waiting for a decision (V19 release gates, AI agents). */
  listGatewayRequestsToDecide(): Promise<ApiResult<{ requests: GatewayApprovalRequestView[]; toCheck?: GatewayRequestToCheckView[] }>> {
    return this.get("/api/desktop/gateway-requests");
  }

  /** Owners and admins decide an Agent gateway request; the same rules as the web Agent gateway apply. */
  decideGatewayRequest(id: string, decision: "approve" | "reject", note: string, reachDigest?: string): Promise<ApiResult<{ status: string; awaitingSecondApprover: boolean }>> {
    return this.post(`/api/desktop/gateway-requests/${encodeURIComponent(id)}/decide`, { decision, note, ...(reachDigest ? { reachDigest } : {}) });
  }

  /** The approval requests you made, newest first, with how many approvals each has. */
  listMyDeployApprovals(): Promise<ApiResult<{ requests: DeployApprovalRequestView[] }>> {
    return this.get("/api/desktop/deploy-approvals");
  }

  /** reachDigest: the Reach picture the person opened, recorded with the decision (lib/reach). */
  /** dismiss: close a request nobody needs, with a reason; it never counts as an approval. */
  decideDeployApproval(id: string, decision: "approve" | "reject" | "dismiss", note?: string, reachDigest?: string): Promise<ApiResult<{ status: string; approvals: number; requiredApprovals: number }>> {
    return this.post(`/api/desktop/deploy-approvals/${encodeURIComponent(id)}/decide`, { decision, ...(note ? { note } : {}), ...(reachDigest ? { reachDigest } : {}) });
  }

  /** Approval hand-offs (lib/approvalHandoff): the Agent approves for you once every condition holds. */
  listApprovalHandoffs(): Promise<ApiResult<{ on: boolean; isAdmin: boolean; mine: HandoffView[]; byRequest: Record<string, HandoffView> }>> {
    return this.get("/api/desktop/approval-handoffs");
  }

  handOffApproval(requestId: string, note: string): Promise<ApiResult<{ handoff: HandoffView }>> {
    return this.post("/api/desktop/approval-handoffs", { requestId, note });
  }

  handOffStanding(input: { environmentId: string; repositoryFullName?: string; days: number; maxUses: number; maxFiles: number; allowMigrations: boolean; note: string }): Promise<ApiResult<{ handoff: HandoffView }>> {
    return this.post("/api/desktop/approval-handoffs", input);
  }

  takeBackHandoff(id: string): Promise<ApiResult<Record<string, never>>> {
    return this.delete(`/api/desktop/approval-handoffs/${encodeURIComponent(id)}`);
  }

  requestDeployApproval(input: { environmentId: string; repositoryFullName: string; commitSha: string; reason: string; kind?: "deploy" | "bypass" }): Promise<ApiResult<{ request: { id: string; status: string; requiredApprovals: number; approvals: number; expiresAt: string }; existing: boolean }>> {
    return this.post("/api/desktop/deploy-approvals", input);
  }

  preflightAwsDeploy(input: { repositoryFullName: string; environmentId: string; sourceRef: string; sourceKind: "branch" | "tag"; pullRequestNumber?: number; promotedFromExecutionId?: string; emergencyBypass?: boolean; bypassReason?: string; changeTicket?: string; releaseRequestId?: string }): Promise<ApiResult<{ evidence?: DeploymentExecutionEvidence; ready: boolean; provenance?: { signer: string; sourceRepository: string; sourceCommit: string; predicateType: string; slsa: boolean }; bypassAgreed?: { soleAdmin: boolean; expiresAt?: string | null }; changeTicketRequired?: "jira" | "servicenow"; blockers?: Array<{ error: string; message?: string; requiredApprovals?: number }>; policyId: string | null; sourceCommitSha: string; pullRequestUrl: string | null; governanceMode: "policy_enforced" | "emergency_bypass"; databaseChanges?: DatabaseChangeEvidence; deployMode?: "image" | "restart" | "workflow"; workflowFile?: string; artifactDigest?: string; sbomChange?: SbomChange; agentsInChange?: string[]; risk?: { level: "low" | "medium" | "high" | "critical"; reasons: string[] }; guard?: GuardReportView }>> {
    return this.post("/api/desktop/environments/deploy/preflight", input);
  }

  deploymentOutcomeSummary(): Promise<ApiResult<DeploymentOutcomeSummaryDto>> {
    return this.get("/api/desktop/environments/deployments/outcome-summary");
  }

  listDeploymentExecutions(environmentId?: string): Promise<ApiResult<{ executions: DeploymentExecution[] }>> {
    const query = environmentId ? `?environmentId=${encodeURIComponent(environmentId)}` : "";
    return this.get(`/api/desktop/environments/deployments${query}`);
  }

  /** The deploys that carried out one release request, newest first. */
  releaseRequestDeployments(releaseRequestId: string): Promise<ApiResult<{ executions: DeploymentExecution[] }>> {
    return this.get(`/api/desktop/environments/deployments?releaseRequestId=${encodeURIComponent(releaseRequestId)}`);
  }

  observeDeploymentExecution(id: string): Promise<ApiResult<DeploymentExecution>> {
    return this.get(`/api/desktop/environments/deployments/${encodeURIComponent(id)}`);
  }

  createAgentConversation(): Promise<ApiResult<{ id: string; title: string | null; createdAt: string }>> {
    return this.post("/api/desktop/agent/conversations", {});
  }

  listAgentConversations(options?: { query?: string; cursor?: string }): Promise<ApiResult<{
    conversations: Array<{ id: string; title: string | null; turnCount: number; createdAt: string; updatedAt: string; match?: { role: "user" | "assistant"; excerpt: string } }>;
    nextCursor?: string | null;
    historyQueryVersion?: number;
    /** Newer services also search what was said in each chat, not only titles. */
    searchesMessages?: boolean;
  }>> {
    const query = new URLSearchParams();
    if (options?.query) query.set("q", options.query);
    if (options?.cursor) query.set("cursor", options.cursor);
    return this.get(`/api/desktop/agent/conversations${query.size ? `?${query}` : ""}`);
  }

  /** Edit or retry: a new conversation holding the turns before this user message. The original is never changed. */
  forkAgentConversation(conversationId: string, beforeTurnId: string): Promise<ApiResult<{id: string; title: string | null; createdAt: string; forkedFrom: string; copiedTurns: number}>> {
    return this.post(`/api/desktop/agent/conversations/${encodeURIComponent(conversationId)}/fork`, {beforeTurnId});
  }
  renameAgentConversation(conversationId: string, title: string, expectedTitle: string | null): Promise<ApiResult<{id: string; title: string}>> {
    return this.post(`/api/desktop/agent/conversations/${encodeURIComponent(conversationId)}/rename`, {title, expectedTitle});
  }

  getAgentConversation(conversationId: string): Promise<ApiResult<{
    id: string; title: string | null;
    turns: Array<{ id: string; role: string; content: string; actionProposalId: string | null; createdAt: string }>;
    actions: Array<{ id: string; requiresIndependentReviewer?: boolean; toolName: string; argsJson: unknown; riskLevel: string; status: string; resultJson: unknown; errorMessage: string | null; createdAt: string; passport?: { agent: string; model: string | null; tools: string[]; digest: string } | null; deploymentWindow?: DeploymentWindowNow | null }>;
  }>> {
    return this.get(`/api/desktop/agent/conversations/${encodeURIComponent(conversationId)}`);
  }

  sendAgentMessage(conversationId: string, message: string, preferredProvider?: string, workspaceContext?: {
    repositoryFullName?: string;
    branch?: string;
    environmentId?: string;
    filePath?: string;
    mode?: "chat" | "code";
    operationMode?: "build" | "plan" | "inspect" | "engineer" | "deepops";
    maxDecisionSteps?: number;
    agentProfile?: AgentProfileId;
    /** The person's "Always ask" rules; they can only make the Agent ask more. */
    askFirst?: ReadonlyArray<"branches" | "commits" | "pull_requests">;
  }, preferredModel?: string, streaming?: { signal: AbortSignal; onDraft: (text: string) => void; onActivity?: (activity: AgentToolActivity) => void }, images?: ReadonlyArray<{ name: string; mediaType: string; data: string }>, appScreen?: { snapshot: AppSnapshot; lastRun?: AppRunReport }): Promise<ApiResult<{
    reply: string;
    issue?: AgentMessageIssue;
    /** App control: steps to run on the app's own screens (only when the admin allows it). */
    appRun?: { id: string; mode: "ask" | "auto"; plan: AppControlPlan };
    /** Build mode ran out of steps mid-task; the desktop may continue on its own. */
    continuable?: true;
    proposal: { id: string; requiresIndependentReviewer?: boolean; toolName: string; argsJson: unknown; riskLevel: string; status: string } | null;
    /** Provider-reported token evidence, not a settled customer credit charge. */
    usage: { decisionSteps: number; inputTokens: number | null; outputTokens: number | null; totalTokens: number | null } | null;
    /** The request's id for its receipt (agentRequestReceipt). Absent on older servers. */
    receiptRef?: string;
  }>> {
    const path = `/api/desktop/agent/conversations/${encodeURIComponent(conversationId)}/messages`;
    const body = { message, preferredProvider, workspaceContext, ...(preferredModel ? { preferredModel } : {}), ...(streaming?.onActivity ? {streamFeatures: [AGENT_TOOL_ACTIVITY_FEATURE]} : {}),
      ...(images?.length ? { images: images.map(({ name, mediaType, data }) => ({ name, mediaType, data })) } : {}),
      ...(appScreen ? { appScreen } : {}) };
    if (!streaming) return this.post(path, body);
    return this.sendStreamingAgentMessage(path, body, streaming);
  }

  /** Playbooks people taught the Agent in this workspace. */
  listAgentPlaybooks(): Promise<ApiResult<{ playbooks: AppPlaybook[] }>> {
    return this.get("/api/desktop/agent/playbooks");
  }

  saveAgentPlaybook(input: { name: string; description: string; steps: AppControlStep[] }): Promise<ApiResult<{ playbook: AppPlaybook }>> {
    return this.post("/api/desktop/agent/playbooks", input);
  }

  updateAgentPlaybook(id: string, input: { name: string; description: string; steps: AppControlStep[] }): Promise<ApiResult<{ playbook: AppPlaybook }>> {
    return this.patch(`/api/desktop/agent/playbooks/${encodeURIComponent(id)}`, input);
  }

  deleteAgentPlaybook(id: string): Promise<ApiResult<{ id: string }>> {
    return this.delete(`/api/desktop/agent/playbooks/${encodeURIComponent(id)}`);
  }

  /** Put the Agent's v19/ branch back to its last commit before `before`, as a new commit (history kept). */
  rewindAgentBranch(input: { repositoryFullName: string; branch: string; before: string }): Promise<ApiResult<{ fromSha: string; toSha: string; newSha: string; files: string[] }>> {
    return this.post("/api/desktop/agent/rewind", input);
  }

  /** The person's scheduled Agent tasks and watches (owners and admins see all). */
  listAgentRoutines(): Promise<ApiResult<{ routines: AgentRoutineSummary[] }>> {
    return this.get("/api/desktop/agent/routines");
  }

  manageAgentRoutine(id: string, action: "pause" | "resume" | "delete"): Promise<ApiResult<unknown>> {
    return this.patch(`/api/desktop/agent/routines/${encodeURIComponent(id)}`, { action });
  }

  /** What one Agent request cost in AI credit: settled cents, and at most how much is still settling. */
  agentRequestReceipt(ref: string): Promise<ApiResult<{ chargedCents: number; settlingAtMostCents: number; calls: number; text: string }>> {
    return this.get(`/api/desktop/agent/receipts/${encodeURIComponent(ref)}`);
  }

  /** The person's background goals (owners and admins see all) and whether an admin turned them on. */
  listAgentGoals(): Promise<ApiResult<{ enabled: boolean; goals: AgentGoalSummary[] }>> {
    return this.get("/api/desktop/agent/goals");
  }

  /** Stop a goal, or set it going again with the person's answer. */
  manageAgentGoal(id: string, action: "stop" | "resume", note?: string): Promise<ApiResult<unknown>> {
    return this.patch(`/api/desktop/agent/goals/${encodeURIComponent(id)}`, note ? { action, note } : { action });
  }

  /** The preview window's registered addresses for this workspace, with the commit live on each, and recent visits. */
  getPreview(): Promise<ApiResult<{ enabled: boolean; screenshots?: boolean; canManage: boolean; targets: PreviewTarget[]; visits: PreviewVisitView[] }>> {
    return this.get("/api/desktop/preview");
  }

  /** Records one finished look in the preview window as evidence. Grants nothing. */
  recordPreviewVisit(visit: unknown): Promise<ApiResult<{ visit: PreviewVisitView }>> {
    return this.post("/api/desktop/preview/visits", visit);
  }

  /** Files one picture of a page for a visit this person just recorded (only when the workspace keeps pictures). */
  recordPreviewScreenshot(visitId: string, picture: { path: string; takenAt: string; width: number; height: number; dataBase64: string }): Promise<ApiResult<{ screenshot: PreviewScreenshotView }>> {
    return this.post(`/api/desktop/preview/visits/${encodeURIComponent(visitId)}/screenshots`, picture);
  }

  /** Say (or change, or clear with null) what you checked during your own look, within a day of it. */
  savePreviewNote(visitId: string, note: string | null): Promise<ApiResult<{ visit: PreviewVisitView }>> {
    return this.patch(`/api/desktop/preview/visits/${encodeURIComponent(visitId)}`, { note });
  }

  /** One picture kept with a preview visit. */
  getPreviewScreenshot(visitId: string, position: number): Promise<ApiResult<{ dataBase64: string; sha256: string; path: string }>> {
    return this.get(`/api/desktop/preview/visits/${encodeURIComponent(visitId)}/screenshots/${position}`);
  }

  /** What the person asked the Agent to remember across chats (their own only). */
  listAgentMemories(): Promise<ApiResult<{ memories: AgentMemorySummary[] }>> {
    return this.get("/api/desktop/agent/memory");
  }

  addAgentMemory(text: string): Promise<ApiResult<unknown>> {
    return this.post("/api/desktop/agent/memory", { text });
  }

  forgetAgentMemory(id: string): Promise<ApiResult<unknown>> {
    return this.delete(`/api/desktop/agent/memory/${encodeURIComponent(id)}`);
  }

  /** Records what happened when the Agent operated the app. Grants nothing. */
  reportAppRun(runId: string, report: AppRunReport): Promise<ApiResult<{ id: string; status: string }>> {
    return this.post(`/api/desktop/agent/app-control/${encodeURIComponent(runId)}/report`, report);
  }

  private async sendStreamingAgentMessage(path: string, body: unknown, streaming: { signal: AbortSignal; onDraft: (text: string) => void; onActivity?: (activity: AgentToolActivity) => void }) {
    const context = this.config;
    const controller = new AbortController();
    // Relay cancellation without depending on newer WKWebView AbortSignal.any.
    const onAbort = () => controller.abort();
    streaming.signal.addEventListener("abort", onAbort, { once: true });
    if (streaming.signal.aborted) controller.abort();
    const signal = controller.signal;
    const unsubscribe = this.subscribeContext(() => controller.abort());
    const assertOwned = () => {
      if (context !== this.config) controller.abort();
      assertDesktopNotAborted(signal);
    };
    try {
      assertOwned();
      const response = await fetch(`${context.apiBase}${path}`, {
        method: "POST", credentials: "include", redirect: "error", signal,
        headers: { ...this.headers(), "content-type": "application/json", Accept: AGENT_STREAM_CONTENT_TYPE },
        body: JSON.stringify(body),
      });
      assertOwned();
      if (!response.ok) {
        const json = await response.json().catch(() => ({}));
        return { ok: false as const, error: legacyApiError(json, response.status) };
      }
      // Already-serving older releases may return their ordinary JSON response
      // to Accept. Consume that SAME response; never dispatch a fallback call.
      const data = response.headers.get("content-type")?.split(";")[0] === AGENT_STREAM_CONTENT_TYPE
        ? await readAgentMessageStream(response, text => { assertOwned(); streaming.onDraft(text); }, signal, activity => { assertOwned(); streaming.onActivity?.(activity); })
        : await response.json().then(value => {
          if (value?.ok !== true || !isAgentMessageReply(value.data)) throw new Error("invalid_agent_reply");
          return value.data;
        });
      assertOwned();
      return { ok: true as const, data: { ...data, usage: data.usage ?? null } };
    } catch {
      return { ok: false as const, error: signal.aborted ? "Request stopped. Any completed work remains recorded; reload the conversation before trying again." : "The response was interrupted. No success was assumed. Reload the conversation before trying again." };
    } finally { unsubscribe(); streaming.signal.removeEventListener("abort", onAbort); controller.abort(); }
  }

  /** One recorded dictation clip to text, for the person to review in the message box. Uses AI credits.
   * `context` is the end of the draft, so a segment continues it with the right words and punctuation. */
  transcribeDictation(audio: string, mediaType: string, context?: string): Promise<ApiResult<{ text: string }>> {
    return this.post("/api/desktop/agent/dictation", context ? { audio, mediaType, context } : { audio, mediaType });
  }

  readAgentActionEligibility(proposalId: string, signal?: AbortSignal) {
    return readAgentActionEligibility(this.savedTaskContext(), proposalId, signal);
  }

  mutateAgentActionExecution(input: AgentActionMutation, signal?: AbortSignal) {
    return mutateAgentActionExecution(this.savedTaskContext(), input, signal);
  }

  readAgentActionExecution(proposalId: string, signal?: AbortSignal) {
    return readAgentActionExecution(this.savedTaskContext(), proposalId, signal);
  }

  approveAgentAction(actionId: string): Promise<ApiResult<{ id: string; status: string; errorMessage: string | null }>> {
    return this.post(`/api/desktop/agent/actions/${encodeURIComponent(actionId)}/approve`, {});
  }

  rejectAgentAction(actionId: string): Promise<ApiResult<{ id: string; status: string }>> {
    return this.post(`/api/desktop/agent/actions/${encodeURIComponent(actionId)}/reject`, {});
  }

  verifyAuditIntegrity(): Promise<ApiResult<AuditIntegrityView>> {
    return this.get("/api/desktop/audit/integrity");
  }

  /** Audit retention policy, legal holds and what the next retention run would remove. */
  getAuditRetention(): Promise<ApiResult<RetentionViewData>> {
    return this.get("/api/desktop/audit/retention");
  }

  /** policy (owners) | hold (owners and admins) | release (owners) — same rules as the cockpit. */
  auditRetentionAction(body: Record<string, unknown>): Promise<ApiResult<unknown>> {
    return this.post("/api/desktop/audit/retention", body);
  }

  sealAudit(): Promise<ApiResult<{ sealed: { sequence: number; eventCount: number; sealHash: string; toCreatedAt: string } | null }>> {
    return this.post("/api/desktop/audit/integrity", {});
  }

  environmentVariables(environmentId: string): Promise<ApiResult<EnvironmentVariablesView>> {
    return this.get(`/api/desktop/environments/${encodeURIComponent(environmentId)}/variables`);
  }

  setEnvironmentVariable(environmentId: string, input: { key: string; value: string; expectedVersion?: number }): Promise<ApiResult<{ key: string; version: number }>> {
    return this.put(`/api/desktop/environments/${encodeURIComponent(environmentId)}/variables`, input);
  }

  removeEnvironmentVariable(environmentId: string, input: { key: string; expectedVersion: number }): Promise<ApiResult<{ removed: true }>> {
    return this.deleteWithBody(`/api/desktop/environments/${encodeURIComponent(environmentId)}/variables`, input);
  }

  async renameWorkspace(name: string): Promise<ApiResult<{ name: string }>> {
    const result = await this.put<{ name: string }>("/api/desktop/workspace/name", { name });
    if (result.ok) {
      const renamed = typeof result.data?.name === "string" && result.data.name.trim() ? result.data.name : name.trim();
      for (const listener of this.workspaceRenameListeners) { try { listener(renamed); } catch { /* one listener must not block the rest */ } }
    }
    return result;
  }

  private readonly workspaceRenameListeners = new Set<(name: string) => void>();
  /** Called with the new name right after this app renames the workspace, so cached identity can refresh at once. */
  subscribeWorkspaceRename = (listener: (name: string) => void): (() => void) => {
    this.workspaceRenameListeners.add(listener);
    return () => { this.workspaceRenameListeners.delete(listener); };
  };

  listRepositories(): Promise<ApiResult<{ generatedAt: string; repositories: Array<{ id: string; provider: "github" | "gitlab" | "azuredevops" | "other"; displayName: string; remoteUrl: string; defaultBranch: string; protectionStrength: "strong" | "weak" | "none"; flavorBadge: string | null; openPrCount: number; recentTagCount: number; lastWorkflow: { name: string; state: "queued" | "in_progress" | "completed"; conclusion: string | null; startedAtIso: string | null; commitSha?: string | null; syncedAtIso?: string | null } | null; totalWorkflowRuns?: number; openPrCountCapped?: boolean; signals?: Record<"workflow" | "pullRequests" | "protection", { status: "live" | "recorded" } | { status: "unavailable"; reason: string; fix: string }> }>; summary: { total: number; byProvider: Record<string, number>; weakProtection: number } }>> {
    return this.get("/api/desktop/repositories");
  }

  registerRepository(input: { provider: string; remoteOwner: string; remoteName: string; remoteUrl?: string; defaultBranch?: string; repoFlavor?: string }): Promise<ApiResult<{ id: string; displayName: string; created: boolean }>> {
    return this.post("/api/desktop/repositories", input);
  }

  listBranchPolicies(): Promise<ApiResult<{
    policies: Array<{ id: string; repositoryId: string; environmentId: string; branchPattern: string; requirePrLink: boolean; requireReleaseTag: boolean; requireCodeowners: boolean; requireChangeTicket: boolean; requireTestsPassing: boolean; requireSignedCommits?: boolean; requireIndependentApprover?: boolean; requireHumanReviewForAgentChanges?: boolean; requiredCheckNames?: string[]; requirePromotionFromEnvironmentId: string | null }>;
  }>> {
    return this.get("/api/desktop/branch-policies");
  }

  removeBranchPolicy(id: string): Promise<ApiResult<unknown>> {
    return this.delete(`/api/desktop/branch-policies?id=${encodeURIComponent(id)}`);
  }

  createBranchPolicy(input: { repositoryId: string; environmentId: string; branchPattern: string; requirePrLink?: boolean; requireReleaseTag?: boolean; requireCodeowners?: boolean; requireChangeTicket?: boolean; requireTestsPassing?: boolean; requireSignedCommits?: boolean; requireIndependentApprover?: boolean; requireHumanReviewForAgentChanges?: boolean; requiredCheckNames?: string[]; requirePromotionFromEnvironmentId?: string }): Promise<ApiResult<{ id: string }>> {
    return this.post("/api/desktop/branch-policies", input);
  }

  /** Adds the recommended Production rule (default branch, merged PR, passing tests, promoted from
   * Staging) wherever a GitHub repository and a production environment have none. Owners and admins. */
  applyRecommendedProductionRules(input: { repositoryId?: string; environmentId?: string } = {}): Promise<ApiResult<{ created: number; promotesFrom: string | null; reason: "no_staging" | "no_repository" | "already_has_rule" | "no_production" | null }>> {
    return this.post("/api/desktop/branch-policies/recommended", input);
  }

  listWorkspaceMembers(): Promise<ApiResult<{ currentUserId: string; currentRole: string | null; capabilities: string[]; members: WorkspaceMember[]; customRoles?: WorkspaceCustomRole[]; customRolesAvailable?: boolean; pendingInvites?: PendingWorkspaceInvite[] | null }>> {
    return this.get("/api/desktop/workspace-members");
  }

  /** Remove a member from the workspace (owners and admins; never yourself or an owner). */
  removeWorkspaceMember(userId: string): Promise<ApiResult<{ userId: string; removed: true; auditRecorded: boolean; keysRevoked: number }>> {
    return this.post("/api/desktop/workspace-members/remove", { userId });
  }

  /** End a member's sessions in this workspace everywhere, or everyone else's (owners only). Same rules as the cockpit. */
  signOutWorkspaceMember(target: { userId: string } | { everyone: true }): Promise<ApiResult<{ desktopSessionsEnded: number }>> {
    return this.post("/api/desktop/workspace-members/sign-out", target);
  }

  /** Cancel every pending invitation for an email (owners and admins). */
  cancelWorkspaceInvite(email: string): Promise<ApiResult<{ email: string; cancelled: true }>> {
    return this.post("/api/desktop/workspace-members/invites/cancel", { email });
  }

  /** Send a pending invitation again with a fresh 7-day link (owners and admins). inviteUrl comes back only when email isn't configured. */
  resendWorkspaceInvite(email: string): Promise<ApiResult<{ email: string; role: string; emailed: boolean; expiresAt: string; inviteUrl?: string }>> {
    return this.post("/api/desktop/workspace-members/invites/resend", { email });
  }

  /** Give a member a workspace custom role, or clear it with null (owners and admins). */
  assignWorkspaceCustomRole(userId: string, customRoleId: string | null): Promise<ApiResult<{ userId: string; customRoleId: string | null }>> {
    return this.post("/api/desktop/workspace-members/custom-role", { userId, customRoleId });
  }

  /** Production changes: governed changes, changes seen in cloud audit logs and watch health (the Changes tab). */
  getProductionChanges(): Promise<ApiResult<ProductionChangesData>> {
    return this.get("/api/desktop/changes");
  }

  /** Owners and admins record that an unexplained change was reviewed; it stays unexplained in the record. */
  acknowledgeProductionChange(observedChangeId: string, note: string): Promise<ApiResult<unknown>> {
    return this.post("/api/desktop/changes", { observedChangeId, note });
  }

  /** V19 Secrets: versions, rotation and which workloads run which version. Values are never returned. */
  getSecrets(): Promise<ApiResult<SecretsOverview>> {
    return this.get("/api/desktop/secrets");
  }

  /** V19 Flags: every flag and what each environment serves (Changes → Flags). Flags are created in the cockpit. */
  getFlags(): Promise<ApiResult<DesktopFlagsData>> {
    return this.get("/api/desktop/flags");
  }

  /** Turn a flag on (with a rollout plan) or off in one environment; it passes that environment's gates and approvals. */
  requestFlagChange(input: { flagKey: string; environment: string; enabled: boolean; onVariant?: string; steps?: number[]; stepMinutes?: number; autoRevert?: boolean; scheduledFor?: string; reason: string; targeting?: DesktopFlagAudience }): Promise<ApiResult<DesktopFlagFlip>> {
    return this.post("/api/desktop/flags", { action: "flip", ...input });
  }

  /** Stop a flag change that is scheduled, waiting for approval or rolling out (steps already out stay). */
  cancelFlagChange(flipId: string): Promise<ApiResult<{ id: string }>> {
    return this.post("/api/desktop/flags", { action: "cancel", flipId });
  }

  /** V19 On-call: who is on call, pages sent to you and recent pages. Set up in the cockpit. */
  getOnCall(): Promise<ApiResult<OnCallData>> {
    return this.get("/api/desktop/on-call");
  }

  /** Acknowledge a page sent to you (owners and admins may acknowledge any page): it stops escalating. */
  acknowledgeOnCallPage(pageId: string): Promise<ApiResult<unknown>> {
    return this.post("/api/desktop/on-call", { action: "acknowledge", pageId });
  }

  /** "I'll cover": take a schedule's on-call shifts yourself until `endsAt` (from now, or from `startsAt`). */
  coverOnCallShift(scheduleId: string, endsAt: string, startsAt?: string): Promise<ApiResult<{ id: string; replacedUserId: string | null; emailed?: boolean }>> {
    return this.post("/api/desktop/on-call", { action: "cover", scheduleId, endsAt, ...(startsAt ? { startsAt } : {}) });
  }

  /** Send a page that is paging you on to the next escalation step without waiting. */
  escalateOnCallPage(pageId: string): Promise<ApiResult<{ userIds: string[] }>> {
    return this.post("/api/desktop/on-call", { action: "escalate_now", pageId });
  }

  /** Hand a page that is paging you to one named member. */
  reassignOnCallPage(pageId: string, toUserId: string): Promise<ApiResult<unknown>> {
    return this.post("/api/desktop/on-call", { action: "reassign", pageId, toUserId });
  }

  /** Hand a shift you covered back to the rotation. */
  releaseOnCallCover(overrideId: string): Promise<ApiResult<unknown>> {
    return this.post("/api/desktop/on-call", { action: "release_cover", id: overrideId });
  }

  /** V19 Watch services whose live release is failing or degraded (healthy ones are left out). Set up in the cockpit. */
  getWatchAttention(): Promise<ApiResult<{ services: WatchAttention[] }>> {
    return this.get("/api/desktop/watch");
  }

  /** Decisions other V19 services wait on for you (access, change tickets, batch flow changes, paused releases). A list is null when unreadable; older servers omit `releasePauses`. */
  getOtherDecisions(): Promise<ApiResult<{ access: DecisionItem[] | null; changeTickets: DecisionItem[] | null; batch: DecisionItem[] | null; releasePauses?: DecisionItem[] | null }>> {
    return this.get("/api/desktop/decisions");
  }

  /** Answers the manual step a deploy release is paused at. Continue starts the next part (every gate runs again); Stop cancels the run. */
  answerReleasePause(runId: string, decision: "continue" | "abort", note: string, idempotencyKey: string): Promise<ApiResult<{ runId: string; outcome: "stopped" | "finished" | "next_part_started" }>> {
    return this.post("/api/desktop/release-pauses", { runId, decision, note }, { "Idempotency-Key": idempotencyKey });
  }

  /** Which V19 services one repository uses, with the free first step for each it doesn't (read-only). */
  getInV19(repositoryId: string): Promise<ApiResult<{ strip: InV19Strip }>> {
    return this.get(`/api/desktop/in-v19?repositoryId=${encodeURIComponent(repositoryId)}`);
  }

  /** Workspace health (owners and admins): one line per enterprise check, each opening its cockpit page. */
  getWorkspaceHealth(): Promise<ApiResult<{ scene: WorkspaceHealthScene }>> {
    return this.get("/api/desktop/workspace-health");
  }

  /** Production environments with their production guard state and environment-wide rules (guard set up in the cockpit). */
  getGuard(): Promise<ApiResult<{ environments: GuardEnvironmentView[] }>> {
    return this.get("/api/desktop/guard");
  }

  /** Roll a V19 Watch service back to its previous release now, as you: the governed rollback, once per live release. */
  rollBackWatchService(serviceId: string): Promise<ApiResult<{ outcome: NonNullable<WatchAttention["outcome"]>; detail: string | null; rollbackExecutionId: string | null }>> {
    return this.post("/api/desktop/watch", { action: "roll_back", serviceId });
  }

  /** V19 change tickets (V19-<n>): list, with progress and whether you can decide each one. */
  getChangeTickets(): Promise<ApiResult<TicketList>> {
    return this.get("/api/desktop/change-tickets");
  }

  /** Raise (action "create"), approve, reject, withdraw or review (an emergency) a V19 change ticket. */
  changeTicketAction(body: Record<string, unknown>): Promise<ApiResult<{ key?: string; risk?: string; riskReasons?: string[]; state?: string; preApproved?: boolean; changeType?: string; standardMisfit?: string[] }>> {
    return this.post("/api/desktop/change-tickets", body);
  }

  /** The risk a ticket would get as typed so far; nothing is saved. { incomplete } until the window is valid. */
  previewChangeTicket(body: Record<string, unknown>): Promise<ApiResult<TicketPreview & { incomplete?: undefined } | { incomplete: string }>> {
    return this.post("/api/desktop/change-tickets", { ...body, action: "preview" });
  }

  /** Free slots of `minutes` on one environment over the next `days`. */
  getChangeSlots(environmentId: string, minutes: number, days = 14): Promise<ApiResult<SlotData>> {
    return this.get(`/api/desktop/change-tickets?slots=1&environmentId=${encodeURIComponent(environmentId)}&minutes=${minutes}&days=${days}`);
  }

  /** Just-in-time privileged access: the policy, your own requests, and (owners and admins) everyone's. */
  getPrivilegedAccess(): Promise<ApiResult<PrivilegedAccessData>> {
    return this.get("/api/desktop/privileged-access");
  }

  /** request | approve | deny | cancel | revoke | review | policy — same rules as the cockpit. */
  privilegedAccessAction(body: Record<string, unknown>): Promise<ApiResult<unknown>> {
    return this.post("/api/desktop/privileged-access", body);
  }

  /** Access review campaigns (owners and admins); pass an id for one campaign's decisions. */
  listAccessReviews(): Promise<ApiResult<{ campaigns: AccessReviewCampaignView[]; schedule?: ReviewScheduleView | null }>> {
    return this.get("/api/desktop/access-reviews");
  }

  getAccessReview(id: string): Promise<ApiResult<{ campaign: AccessReviewCampaignView; items: AccessReviewItemView[] }>> {
    return this.get(`/api/desktop/access-reviews?id=${encodeURIComponent(id)}`);
  }

  /** The signed certification report of a completed review, as JSON. */
  getAccessReviewCertification(id: string): Promise<ApiResult<Record<string, unknown>>> {
    return this.get(`/api/desktop/access-reviews?id=${encodeURIComponent(id)}&format=json`);
  }

  /** create | decide | cancel | complete — same rules as the cockpit. */
  accessReviewAction(body: Record<string, unknown>): Promise<ApiResult<{ id?: string; digest?: string; signed?: boolean }>> {
    return this.post("/api/desktop/access-reviews", body);
  }

  /** SIEM audit streams with their health and the destination kinds V19 offers (owners and admins). */
  listAuditStreams(): Promise<ApiResult<{ streams: AuditStreamView[]; kinds: Record<string, { label: string; status: "standard" | "preview"; note: string }>; datadogSites: string[]; issuer: string }>> {
    return this.get("/api/desktop/audit/streams");
  }

  /** Create or update an audit stream by name (owners and admins); same body as PUT /api/v1/audit/streams. */
  saveAuditStream(body: Record<string, unknown>): Promise<ApiResult<AuditStreamView>> {
    return this.put("/api/desktop/audit/streams", body);
  }

  /** Send one labelled test event to a stream now; the stream's position does not move. */
  testAuditStream(name: string): Promise<ApiResult<{ accepted: true; eventId: string }>> {
    return this.post("/api/desktop/audit/streams", { action: "test", name });
  }

  removeAuditStream(name: string): Promise<ApiResult<{ removed: string }>> {
    return this.delete(`/api/desktop/audit/streams?name=${encodeURIComponent(name)}`);
  }

  /** Scheduled evidence delivery: schedules, recent deliveries and the bucket streams packs can go to. */
  listEvidenceSchedules(): Promise<ApiResult<{ schedules: EvidenceScheduleView[]; deliveries: EvidenceDeliveryView[]; destinations: string[] }>> {
    return this.get("/api/desktop/evidence-schedules");
  }

  /** One delivered pack with its signature, to save for an auditor. */
  downloadEvidenceDelivery(deliveryId: string): Promise<ApiResult<Record<string, unknown>>> {
    return this.get(`/api/desktop/evidence-schedules?deliveryId=${encodeURIComponent(deliveryId)}`);
  }

  /** create | pause | resume | remove | run (owners and admins); same rules as the cockpit. */
  evidenceScheduleAction(body: Record<string, unknown>): Promise<ApiResult<EvidenceScheduleView | EvidenceDeliveryView | { removed: true }>> {
    return this.post("/api/desktop/evidence-schedules", body);
  }

  /** The signed release evidence pack for one commit, as a zip (base64) the app saves for an auditor. */
  releaseEvidencePack(repository: string, commit: string): Promise<ApiResult<{ filename: string; contentType: string; base64: string; digest: string; signed: boolean; gaps: string[] }>> {
    return this.get(`/api/desktop/releases/evidence-pack?repository=${encodeURIComponent(repository)}&commit=${encodeURIComponent(commit)}`);
  }

  /** What the release record picture reads for one commit (approvals, deployments, checks, the audit seal). */
  releaseRecord(repository: string, commit: string): Promise<ApiResult<{ record: import("../../../lib/releaseops/custodyThread").CustodyRecord; digest: string; signed: boolean }>> {
    return this.get(`/api/desktop/releases/record?repository=${encodeURIComponent(repository)}&commit=${encodeURIComponent(commit)}`);
  }

  /** This month's recorded AI spend per day, by task, for the Reservoir picture. */
  reservoir(): Promise<ApiResult<{ days: import("../../../lib/billing/reservoir").RvDay[]; truncated: boolean; readAt: string }>> {
    return this.get("/api/desktop/reservoir");
  }

  /** What differs between two environments for one repository before a promotion (Deployments → Runs → Compare environments). */
  promotionDiff(fromEnvironmentId: string, toEnvironmentId: string, repository: string): Promise<ApiResult<{ diff: import("../../../lib/promotionDiff/promotionDiffKernel").PromotionDiff }>> {
    return this.get(`/api/desktop/promotion-diff?from=${encodeURIComponent(fromEnvironmentId)}&to=${encodeURIComponent(toEnvironmentId)}&repository=${encodeURIComponent(repository)}`);
  }

  /** Live truth: per V19 Watch service, the commit V19 deployed vs the commit the service says it serves (Deployments → Runs → Live truth). */
  liveTruth(): Promise<ApiResult<{ services: import("../../../lib/watch/liveTruth").LiveTruthRowJson[] }>> {
    return this.get("/api/desktop/live-truth");
  }

  /** Read one service's version address now (at most once a minute). */
  liveTruthCheck(serviceId: string): Promise<ApiResult<{ truth: import("../../../lib/watch/liveTruth").LiveTruthRowJson["truth"] }>> {
    return this.post("/api/desktop/live-truth", { action: "check", serviceId });
  }

  /** What rolling back to this deployment won't undo: V19 secrets rotated and V19 flags changed since it went live. */
  rollbackConfig(executionId: string): Promise<ApiResult<{ report: import("../../../lib/rollbackConfig/rollbackConfigKernel").RollbackConfigReportJson; canRestoreSecrets: boolean; canRestoreFlags: boolean }>> {
    return this.get(`/api/desktop/rollback-config?executionId=${encodeURIComponent(executionId)}`);
  }

  /** Ask (as governed requests, with their usual approvals) to put the picked secrets and flags back as they were. */
  rollbackConfigRestore(executionId: string, items: string[]): Promise<ApiResult<{ outcomes: Array<{ id: string; ok: boolean; status: string; error?: string; detail?: string }> }>> {
    return this.post("/api/desktop/rollback-config", { action: "restore", executionId, items });
  }

  /** Who's deploying right now: every environment's holder, its line and V19 deploys running (Deployments → Runs). */
  deployLanes(): Promise<ApiResult<import("../../../lib/deployLanes/lanePresentation").LaneBoardData>> {
    return this.get("/api/desktop/deploy-lanes");
  }

  /** One environment's who-did-what-when timeline. */
  deployLaneTimeline(environmentId: string, days: number): Promise<ApiResult<import("../../../lib/deployLanes/lanePresentation").LaneTimelineData>> {
    return this.get(`/api/desktop/deploy-lanes/timeline?environment=${encodeURIComponent(environmentId)}&days=${days}`);
  }

  /** Owners and admins: one deploy at a time on or off for an environment, and the longest hold. Audited. */
  setDeployLane(environmentId: string, mode: "off" | "one_at_a_time" | "one_per_repository", maxHoldMinutes: number): Promise<ApiResult<{ saved: true }>> {
    return this.post("/api/desktop/deploy-lanes/settings", { environmentId, mode, maxHoldMinutes });
  }

  /** Leave the line yourself, or (owners and admins) release anyone's place or hold. Audited. */
  releaseDeployLane(claimId: string): Promise<ApiResult<{ released: true }>> {
    return this.post("/api/desktop/deploy-lanes/release", { claimId });
  }

  /** The deploy calendar: environments, booked slots, last week's deploys, the workspace rules and your own subscription link. */
  deployCalendar(): Promise<ApiResult<import("../../../lib/deployCalendar/calendarPresentation").DeployCalendarData>> {
    return this.get("/api/desktop/deploy-calendar");
  }

  /** Book a deploy slot on one environment (with `repeat`, a release train). Checked against the change window and other slots; audited. */
  bookDeploySlot(input: { environmentId: string; title: string; startsAt: string; endsAt: string; repositoryFullName?: string; ref?: string; note?: string; repeat?: { every: import("../../../lib/deployCalendar/slotSeries").RepeatEvery; count: number; timeZone: string } }): Promise<ApiResult<{ slot: import("../../../lib/deployCalendar/calendarKernel").CalendarSlot; verdict: "clear" | "warn"; series?: { id: string; every: import("../../../lib/deployCalendar/slotSeries").RepeatEvery; booked: number; skipped: Array<{ startsAt: string; reason: string }>; beyond: number; warned: number } }>> {
    return this.post("/api/desktop/deploy-calendar/slots", input);
  }

  /** Cancel a slot you have (owners and admins: anyone's); with `series`, it and the later slots of its train. Kept on the record; audited. */
  cancelDeploySlot(slotId: string, series = false): Promise<ApiResult<{ cancelled: true; count: number }>> {
    return this.post("/api/desktop/deploy-calendar/slots/cancel", { slotId, ...(series ? { series: true } : {}) });
  }

  /** Change a booked slot in place: what it's for and its time. A new time is checked like a booking; audited. */
  changeDeploySlot(input: { slotId: string; title?: string; repositoryFullName?: string | null; ref?: string | null; note?: string | null; startsAt?: string; endsAt?: string }): Promise<ApiResult<{ slot: import("../../../lib/deployCalendar/calendarKernel").CalendarSlot; verdict: "clear" | "warn" | null; changed: string[] }>> {
    return this.post("/api/desktop/deploy-calendar/slots/change", input);
  }

  /** Hand a slot to a teammate who will do the deploy. It becomes theirs; audited. */
  handOverDeploySlot(slotId: string, toUserId: string): Promise<ApiResult<{ slot: import("../../../lib/deployCalendar/calendarKernel").CalendarSlot }>> {
    return this.post("/api/desktop/deploy-calendar/slots/hand-over", { slotId, toUserId });
  }

  /** End an open slot now, giving the time left back to the team. Audited. */
  freeDeploySlot(slotId: string): Promise<ApiResult<{ slot: import("../../../lib/deployCalendar/calendarKernel").CalendarSlot; freedMinutes: number }>> {
    return this.post("/api/desktop/deploy-calendar/slots/free", { slotId });
  }

  /** Make your calendar subscription link (replaces your earlier one). The link is shown only this once. */
  createDeployCalendarFeed(): Promise<ApiResult<{ url: string; webcalUrl: string }>> {
    return this.post("/api/desktop/deploy-calendar/feed", {});
  }

  /** Stop your calendar subscription link. */
  stopDeployCalendarFeed(): Promise<ApiResult<{ revoked: true }>> {
    return this.post("/api/desktop/deploy-calendar/feed/stop", {});
  }

  /** What the Open water picture draws: environments with their change windows, and recent deploys and refusals. */
  openWater(): Promise<ApiResult<import("../../../lib/releaseops/openWater").OpenWaterData>> {
    return this.get("/api/desktop/open-water");
  }

  /** What the Recovery picture draws: deployment incidents that are open or were reported in the last 30 days. */
  recovery(): Promise<ApiResult<import("../../../lib/releaseops/recovery").RecoveryData>> {
    return this.get("/api/desktop/recovery");
  }

  /** What a change on an approval touches, and the reach already recorded on its decisions (lib/reach). */
  reach(subject: { approval: string } | { gateway: string }): Promise<ApiResult<{ reach: import("../../../lib/reach/reach").ReachData; records: ReachRecordView[] }>> {
    return this.get("approval" in subject ? `/api/desktop/reach?approval=${encodeURIComponent(subject.approval)}` : `/api/desktop/reach?gateway=${encodeURIComponent(subject.gateway)}`);
  }

  /** The approval row's one line (where it lands, how the last times there went), read without the code compare. */
  reachGlance(subject: { approval: string } | { gateway: string }): Promise<ApiResult<{ glance: import("../../../lib/reach/reach").ReachGlance; records: ReachRecordView[] }>> {
    return this.get("approval" in subject ? `/api/desktop/reach?glance=1&approval=${encodeURIComponent(subject.approval)}` : `/api/desktop/reach?glance=1&gateway=${encodeURIComponent(subject.gateway)}`);
  }

  /** The glance line for up to 20 waiting approvals at once (keyed by approval id; unreadable ones left out). */
  reachGlances(ids: readonly string[]): Promise<ApiResult<{ glances: Record<string, { glance: import("../../../lib/reach/reach").ReachGlance; records: ReachRecordView[] }> }>> {
    return this.get(`/api/desktop/reach?glances=${ids.slice(0, 20).map(encodeURIComponent).join(",")}`);
  }

  /** The reach recorded on these decided requests, with who decided and what it reached then. */
  reachRecords(ids: readonly string[]): Promise<ApiResult<{ records: ReachRecordView[] }>> {
    return this.get(`/api/desktop/reach?records=${ids.slice(0, 50).map(encodeURIComponent).join(",")}`);
  }

  /** What the Cover picture draws: every repository, environment and branch deploy rule between them. */
  ruleCover(): Promise<ApiResult<import("../../../lib/releaseops/ruleCover").CoverData & { readAt: string }>> {
    return this.get("/api/desktop/rule-cover");
  }

  /** The workspace audit log as CSV or NDJSON (owners and admins), the same export as the cockpit. */
  exportAuditLog(format: "csv" | "ndjson", days: 1 | 7 | 30 | 90 = 30): Promise<ApiResult<{ filename: string; contentType: string; truncated: boolean; body: string }>> {
    return this.get(`/api/desktop/audit/export?days=${days}&format=${format}`);
  }

  updateWorkspaceMemberRole(userId: string, role: Exclude<WorkspaceMember["role"], "owner">): Promise<ApiResult<{ userId: string; role: string; updatedAt: string }>> {
    return this.patch("/api/desktop/workspace-members", { userId, role });
  }

  listIdentityProviders(): Promise<ApiResult<{
    providers: Array<{
      id: string; protocol: string; status: string; issuerOrEntityId: string; managedDomains: string[]; requireMfaClaim: boolean; revokedAt: string | null;
      oidcClientId?: string | null; clientSecretSet?: boolean; lastTestAssertionAt?: string | null; enforceSso?: boolean;
      domainVerification?: Array<{ domain: string; record: string; value: string; verified: boolean }>;
    }>;
  }>> {
    return this.get("/api/desktop/identity-providers");
  }

  /** Origin of the V19 server this app talks to (visionxixlabs.com or a self-hosted server). */
  serverOrigin(): string {
    try { return new URL(this.config.apiBase).origin; } catch { return DEFAULT_API_BASE; }
  }

  setIdentityProviderEnforcement(id: string, enforceSso: boolean, confirm = false): Promise<ApiResult<{ enforceSso: boolean }>> {
    return this.put(`/api/desktop/identity-providers/${encodeURIComponent(id)}/enforcement`, { enforceSso, confirm });
  }

  /** Who requiring company sign-in would stop now; wouldBeStopped null = sign-ins couldn't be read. */
  identityProviderEnforcementPreview(id: string): Promise<ApiResult<{ enforceSso: boolean; wouldBeStopped: { email: string; methods: string[] }[] | null; notSeen: string[] }>> {
    return this.get(`/api/desktop/identity-providers/${encodeURIComponent(id)}/enforcement`);
  }

  createIdentityProvider(input: {
    protocol: string; issuerOrEntityId: string; metadataDocument: string; managedDomains: string[];
    roleMapping: Array<{ claimKey: string; claimValue: string; role: string }>; requireMfaClaim: boolean;
  }): Promise<ApiResult<{ id: string; protocol: string; status: string }>> {
    return this.post("/api/desktop/identity-providers", input);
  }

  listEnterprises(): Promise<ApiResult<{ enterprises: Array<{ id: string; name: string; role: string | null; currentWorkspaceLinked: boolean }> }>> {
    return this.get("/api/desktop/enterprise");
  }

  enterpriseOverview(id: string): Promise<ApiResult<{ id: string; name: string; role: "owner" | "admin"; workspaces: Array<{ organizationId: string; linkedAt: string; ownerEmail: string | null; members: number; sso: Array<{ protocol: string; status: string }>; scimActive: number; scimDeprovisioned: number; deployments30d: number; failedDeployments30d: number; lastDeploymentAt: string | null }> }>> {
    return this.get(`/api/desktop/enterprise?id=${encodeURIComponent(id)}`);
  }

  createEnterprise(name: string): Promise<ApiResult<{ id: string; name: string }>> {
    return this.post("/api/desktop/enterprise", { name });
  }

  issueEnterpriseLinkCode(id: string): Promise<ApiResult<{ code: string; expiresAt: string }>> {
    return this.post(`/api/desktop/enterprise/${encodeURIComponent(id)}/link-codes`, {});
  }

  redeemEnterpriseLinkCode(code: string): Promise<ApiResult<{ enterpriseId: string; name: string }>> {
    return this.post("/api/desktop/enterprise/redeem", { code });
  }

  addEnterpriseAdmin(id: string, email: string): Promise<ApiResult<{ userId: string }>> {
    return this.post(`/api/desktop/enterprise/${encodeURIComponent(id)}/admins`, { email });
  }

  enterpriseAiUsage(id: string, month?: string): Promise<ApiResult<EnterpriseAiUsageView>> {
    return this.get(`/api/desktop/enterprise/${encodeURIComponent(id)}/ai-usage${month ? `?month=${encodeURIComponent(month)}` : ""}`);
  }

  setEnterpriseWorkspaceAiBudget(id: string, organizationId: string, input: { expectedRevision: string | null; budget: { monthlyLimitCents: number; warningThresholdCents: number | null } | null }): Promise<ApiResult<{ organizationId: string; revision: string | null }>> {
    return this.put(`/api/desktop/enterprise/${encodeURIComponent(id)}/workspaces/${encodeURIComponent(organizationId)}/ai-budget`, input);
  }

  unlinkEnterpriseWorkspace(id: string, organizationId: string): Promise<ApiResult<{ unlinked: true }>> {
    return this.delete(`/api/desktop/enterprise/${encodeURIComponent(id)}/workspaces/${encodeURIComponent(organizationId)}`);
  }

  chatApprovals(): Promise<ApiResult<{ slack: { configured: boolean; connected: boolean; channelId: string | null; linked: Array<{ externalUserId: string; linkedAt: string }> }; teams?: { configured: boolean; tenantBound: boolean; channelSet: boolean; linked: Array<{ externalUserId: string; linkedAt: string }> }; canManageChannel: boolean }>> {
    return this.get("/api/desktop/chat/link");
  }

  createChatLinkCode(provider: "slack" | "teams" = "slack"): Promise<ApiResult<{ code: string; expiresAt: string; command: string }>> {
    return this.post("/api/desktop/chat/link", { provider });
  }

  unlinkChat(provider: "slack" | "teams" = "slack"): Promise<ApiResult<{ removed: number }>> {
    return this.delete(`/api/desktop/chat/link?provider=${provider}`);
  }

  setChatApprovalChannel(channelId: string | null): Promise<ApiResult<{ channelId: string | null }>> {
    return this.put("/api/desktop/chat/channel", { channelId });
  }

  setIdentityProviderOidcClient(id: string, input: { clientId: string; clientSecret: string }): Promise<ApiResult<{ id: string; clientSecretSet: boolean; testRequired: boolean }>> {
    return this.put(`/api/desktop/identity-providers/${encodeURIComponent(id)}/oidc-client`, input);
  }

  verifyIdentityProviderDomains(id: string): Promise<ApiResult<{ results: Array<{ domain: string; verified: boolean; reason?: string }> }>> {
    return this.post(`/api/desktop/identity-providers/${encodeURIComponent(id)}/verify-domains`, {});
  }

  testIdentityProvider(id: string, email: string): Promise<ApiResult<{ redirectUrl: string }>> {
    return this.post(`/api/desktop/identity-providers/${encodeURIComponent(id)}/test`, { email });
  }

  activateIdentityProvider(id: string): Promise<ApiResult<{ id: string; status: string }>> {
    return this.post(`/api/desktop/identity-providers/${encodeURIComponent(id)}/activate`, {});
  }

  revokeIdentityProvider(id: string): Promise<ApiResult<{ id: string; status: string }>> {
    return this.post(`/api/desktop/identity-providers/${encodeURIComponent(id)}/revoke`, {});
  }

  previewScimLifecycle(input: { employees: unknown; currentGrants: unknown }): Promise<ApiResult<{
    actions: Array<{ kind: string; userId: string; role: string; reason: string }>;
    joinersCount: number; moversCount: number; leaversCount: number;
  }>> {
    return this.post("/api/desktop/identity-providers/scim-preview", input);
  }

  aiProviderStatus(): Promise<ApiResult<{
    policy: ModelPolicy;
    providers: Array<{ provider: string; models: Array<{ id: string; label: string; tier: string }> }>;
  }>> {
    return this.get("/api/desktop/ai-providers");
  }

  updateAiProviderPolicy(policy: ModelPolicy): Promise<ApiResult<{ policy: typeof policy }>> {
    return this.put("/api/desktop/ai-providers", policy);
  }

  integrationHealth(): Promise<ApiResult<{
    status: "healthy" | "degraded" | "preview" | "blocked" | "disabled" | "unknown";
    sourceMode: string;
    summary: { total: number; healthy: number; degraded: number; preview: number; blocked: number; disabled: number };
  }>> {
    return this.get("/api/desktop/integration-health");
  }

  deploymentRequests(includeRequester = false): Promise<ApiResult<DeploymentRequestSummary[]>> {
    return this.get(includeRequester ? "/api/desktop/deployments?includeRequester=1" : "/api/desktop/deployments");
  }

  batchReleaseHistory(before?: BatchHistoryCursor, exclude: readonly string[] = []): Promise<ApiResult<BatchHistoryPage>> {
    const query = new URLSearchParams({batchHistory:"1"});
    if (before) {
      query.set("beforeReleaseId", before.id);
      query.set("beforeClosedAt", before.closedAt);
    }
    for (const id of exclude) query.append("excludeReleaseId", id);
    return this.pairedValidatedRequest("GET", `/api/desktop/deployments?${query}`, undefined,
      (value): value is BatchHistoryPage => batchHistoryPageSchema.safeParse(value).success, "Release history");
  }

  async currentLinkedRelease(releaseId: string): Promise<ApiResult<{id: string; version: number} | null>> {
    const identifier = savedReleaseLocatorSchema.shape.id.safeParse(releaseId);
    if (!identifier.success) return { ok: false, error: "invalid_linked_release" };
    const query = new URLSearchParams({ linkedReleaseId: identifier.data });
    const result = await this.get<unknown>(`/api/desktop/deployments?${query}`);
    if (!result.ok) return result;
    if (result.data === null) return { ok: true, data: null };
    const locator = savedReleaseLocatorSchema.strict().safeParse(result.data);
    if (locator.success && locator.data.id === identifier.data) return { ok: true, data: locator.data };
    return { ok: false, error: "invalid_linked_release_summary" };
  }

  async savedDeploymentRequest(release: {id: string; version: number}, includeRequester = false): Promise<ApiResult<DeploymentRequestSummary | null>> {
    const exact = savedReleaseLocatorSchema.safeParse(release);
    if (!exact.success) return { ok: false, error: "invalid_saved_release" };
    const {id, version} = exact.data;
    const query = new URLSearchParams({ savedReleaseId: id, savedReleaseVersion: String(version) });
    if (includeRequester) query.set("includeRequester", "1");
    const result = await this.get<unknown>(`/api/desktop/deployments?${query}`);
    if (!result.ok) return result;
    if (Array.isArray(result.data)) {
      if (result.data.length === 0) return { ok: true, data: null };
      if (result.data.length === 1) {
        const summary = deploymentRequestSummarySchema.safeParse(result.data[0]);
        if (summary.success && summary.data.id === id && summary.data.version === version) {
          return { ok: true, data: summary.data };
        }
      }
    }
    return { ok: false, error: "invalid_saved_release_summary" };
  }

  createReleaseResolutionDraft(draft: Record<string, unknown>, idempotencyId: string): Promise<ApiResult<{
    id: string; title: string; status: string; version: number; correlationId: string; submittedAt: null; replayed: boolean;
  }>> {
    return this.post("/api/desktop/deployments/drafts", draft, { "x-correlation-id": idempotencyId });
  }

  createDeploymentRequest(
    intake: Record<string, unknown>,
    idempotencyId: string,
  ): Promise<ApiResult<{
    id: string;
    title: string;
    status: string;
    version: number;
    correlationId: string;
    submittedAt: string | null;
    replayed: boolean;
  }>> {
    return this.post(
      "/api/desktop/deployments",
      intake,
      { "x-correlation-id": idempotencyId },
    );
  }

  serviceNowTicketRecovery(requestId:string,actionId:string,input:{expectedVersion:number;clientRequestId:string;issue?:{sysId:string;number:string}},mode:'propose'|'approve'|'verify'|'cancel',signal?:AbortSignal):Promise<ReleasePlanResult<ServiceNowTicketLifecycleState>>{
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST',`/api/desktop/deployments/${requestId}/servicenow-actions/${actionId}/recovery${mode==='propose'?'':mode==='approve'?'/approval':'/'+mode}`,input,(v):v is ServiceNowTicketLifecycleState=>isServiceNowTicketLifecycleState(v,requestId)&&v.actions.length===1&&v.actions[0].id===actionId&&v.actions[0].status==='unknown'&&v.actions[0].version>input.expectedVersion&&v.actions[0].recovery?.status===(mode==='propose'?'requested':mode==='approve'?'approved':mode==='verify'?'verified':'cancelled'),signal);
  }
  recordedServiceNowChange(requestId:string,requestVersion:number,signal?:AbortSignal):Promise<ReleasePlanResult<RecordedServiceNowChange>> {
    if(!validOperationRelease(requestId,requestVersion)||requestId.length>160)return Promise.resolve({ok:false,error:'Reload the exact release before reading its change.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${encodeURIComponent(requestId)}/servicenow-actions?recordedReleaseVersion=${requestVersion}`,undefined,(value):value is RecordedServiceNowChange=>{
      const parsed=recordedServiceNowChangeSchema.safeParse(value);
      return parsed.success&&parsed.data.releaseId===requestId&&parsed.data.releaseVersion===requestVersion;
    },signal);
  }
  serviceNowTicketActions(requestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<ServiceNowTicketLifecycleState>> {
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${requestId}/servicenow-actions`,undefined,(v):v is ServiceNowTicketLifecycleState=>isServiceNowTicketLifecycleState(v,requestId),signal);
  }
  serviceNowTicketMetadata(requestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<ServiceNowMetadata>> {
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${requestId}/servicenow-actions/metadata`,undefined,(v):v is ServiceNowMetadata=>isServiceNowMetadata(v,requestId),signal);
  }
  saveServiceNowTicketAction(requestId:string,input:{processId:string;values:{shortDescription:string;description?:string};clientRequestId:string},signal?:AbortSignal,amendment?:{actionId:string;expectedVersion:number}):Promise<ReleasePlanResult<ServiceNowTicketLifecycleState>> {
    return releaseOperationPlanRequest(this.savedTaskContext(),amendment?'PATCH':'POST',`/api/desktop/deployments/${requestId}/servicenow-actions${amendment?'/'+amendment.actionId:''}`,{...input,...(amendment?{expectedVersion:amendment.expectedVersion}:{})},(v):v is ServiceNowTicketLifecycleState=>isServiceNowTicketLifecycleState(v,requestId)&&v.actions.length===1&&v.actions[0].kind==='publish'&&v.actions[0].status==='awaiting_approval'&&(!amendment||v.actions[0].id===amendment.actionId&&v.actions[0].version>amendment.expectedVersion),signal);
  }
  mutateServiceNowTicketAction(requestId:string,actionId:string,input:{expectedVersion:number;clientRequestId:string},mode:'approve'|'cancel'|'dispatch'|'recover',signal?:AbortSignal):Promise<ReleasePlanResult<ServiceNowTicketLifecycleState>> {
    return releaseOperationPlanRequest(this.savedTaskContext(),mode==='cancel'?'DELETE':'POST',`/api/desktop/deployments/${requestId}/servicenow-actions/${actionId}${mode==='cancel'?'':mode==='approve'?'/approval':'/'+mode}`,input,(v):v is ServiceNowTicketLifecycleState=>isServiceNowTicketLifecycleState(v,requestId)&&v.actions.length===1&&v.actions[0].id===actionId&&(mode==='approve'?v.actions[0].status==='approved':mode==='cancel'?v.actions[0].status==='cancelled':['confirmed','refused','unknown','dispatching'].includes(v.actions[0].status))&&(mode==='recover'?v.actions[0].version>=input.expectedVersion:v.actions[0].version>input.expectedVersion),signal);
  }
  serviceNowTicketCloseOptions(requestId:string,publishActionId:string,signal?:AbortSignal):Promise<ReleasePlanResult<ServiceNowCloseOptions>> {
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${requestId}/servicenow-actions/${publishActionId}/close-options`,undefined,(v):v is ServiceNowCloseOptions=>isServiceNowCloseOptions(v,requestId,publishActionId),signal);
  }
  refreshServiceNowTicketCloseOptions(requestId:string,actionId:string,expectedVersion:number,signal?:AbortSignal):Promise<ReleasePlanResult<ServiceNowCloseOptions>> {
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${requestId}/servicenow-actions/${actionId}/close-options`,undefined,(v):v is ServiceNowCloseOptions=>isServiceNowCloseOptions(v,requestId,actionId,expectedVersion),signal);
  }
  prepareServiceNowTicketClose(requestId:string,publishActionId:string,input:{transitionId:string;closeCode?:string;closeNotes?:string;clientRequestId:string;expectedVersion?:number},signal?:AbortSignal):Promise<ReleasePlanResult<ServiceNowTicketLifecycleState>> {
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST',`/api/desktop/deployments/${requestId}/servicenow-actions/${publishActionId}/close-options`,input,(v):v is ServiceNowTicketLifecycleState=>isServiceNowTicketLifecycleState(v,requestId)&&v.actions.length===1&&v.actions[0].kind==='close'&&v.actions[0].status==='awaiting_approval'&&(input.expectedVersion===undefined||v.actions[0].id===publishActionId&&v.actions[0].version>input.expectedVersion),signal);
  }
  jiraTicketCloseOptions(requestId:string,publishActionId:string,signal?:AbortSignal):Promise<ReleasePlanResult<JiraCloseOptions>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^jira_action_[a-f0-9]{64}$/.test(publishActionId))return Promise.resolve({ok:false,error:'Reload saved Jira actions.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${requestId}/jira-actions/${publishActionId}/close-options`,undefined,(v):v is JiraCloseOptions=>isJiraCloseOptions(v,requestId,publishActionId),signal);
  }
  refreshJiraTicketCloseOptions(requestId:string,actionId:string,expectedVersion:number,signal?:AbortSignal):Promise<ReleasePlanResult<JiraCloseOptions>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^jira_action_[a-f0-9]{64}$/.test(actionId)||!Number.isInteger(expectedVersion)||expectedVersion<0)return Promise.resolve({ok:false,error:'Reload saved Jira actions.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${requestId}/jira-actions/${actionId}/close-options`,undefined,(v):v is JiraCloseOptions=>isJiraCloseOptions(v,requestId,actionId,expectedVersion),signal);
  }
  prepareJiraTicketClose(requestId:string,publishActionId:string,input:{transitionId:string;clientRequestId:string;expectedVersion?:number},signal?:AbortSignal):Promise<ReleasePlanResult<JiraTicketLifecycleState>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^jira_action_[a-f0-9]{64}$/.test(publishActionId)||!/^[0-9]{1,20}$/.test(input.transitionId)||!validOperationUuid(input.clientRequestId)||(input.expectedVersion!==undefined&&(!Number.isInteger(input.expectedVersion)||input.expectedVersion<0))||Object.keys(input).some(k=>!['transitionId','clientRequestId','expectedVersion'].includes(k)))return Promise.resolve({ok:false,error:'Reload saved Jira actions.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST',`/api/desktop/deployments/${requestId}/jira-actions/${publishActionId}/close-options`,input,(v):v is JiraTicketLifecycleState=>isJiraTicketLifecycleState(v,requestId)&&v.actions.length===1&&v.actions[0].kind==='close'&&v.actions[0].status==='awaiting_approval'&&(input.expectedVersion===undefined||v.actions[0].id===publishActionId&&v.actions[0].version>input.expectedVersion),signal);
  }
  recoverServiceNowTerminalPolicy(clientRequestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<TicketGovernanceReview>> {
    if(!ticketReviewNonce.safeParse(clientRequestId).success)return Promise.resolve({ok:false,error:'Use the original unconfirmed policy request ID.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/ticket-governance/lookup',{clientRequestId},(v):v is TicketGovernanceReview=>isTicketGovernanceReview(v)&&v.binding.kind==='servicenow_terminal_policy',signal);
  }
  serviceNowTerminalPolicyOptions(signal?:AbortSignal):Promise<ReleasePlanResult<ServiceNowTerminalPolicyOptions>> {
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET','/api/desktop/ticket-governance/servicenow-policy-options',undefined,(v):v is ServiceNowTerminalPolicyOptions=>serviceNowTerminalPolicyOptionsSchema.safeParse(v).success,signal);
  }
  prepareServiceNowTerminalPolicy(input:ServiceNowTerminalPolicyRequest,clientRequestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<TicketGovernanceReview>> {
    const parsed=serviceNowTerminalPolicyRequestSchema.safeParse(input);if(!parsed.success||!ticketReviewNonce.safeParse(clientRequestId).success)return Promise.resolve({ok:false,error:'Review the administrator-declared policy fields and source evidence.',outcomeUnconfirmed:false});
    const selected=parsed.data;return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/ticket-governance',{binding:selected,clientRequestId},(v):v is TicketGovernanceReview=>isTicketGovernanceReview(v)&&v.binding.kind==='servicenow_terminal_policy'&&v.binding.nativeProcess.kind==='model'&&v.binding.nativeProcess.modelSysId===selected.modelSysId&&JSON.stringify(v.binding.sourceReferences)===JSON.stringify(selected.sourceReferences)&&JSON.stringify(v.binding.terminalStates)===JSON.stringify(selected.terminalStates)&&JSON.stringify(v.binding.fields)===JSON.stringify(selected.fields),signal);
  }
  platformTemplateClient(){return createPlatformTemplateClient(this.savedTaskContext())}
  platformDeploymentClient(){return createPlatformDeploymentClient(this.savedTaskContext())}
  platformSourceClient(){return createPlatformSourceClient(this.savedTaskContext())}
  platformHistoryClient(){return createPlatformHistoryClient(this.savedTaskContext())}
  platformPreparationClient(){return createPlatformPreparationClient(this.savedTaskContext())}
  platformExecutionClient(){return createPlatformExecutionClient(this.savedTaskContext())}
  platformReviewClient(){return createPlatformReviewClient(this.savedTaskContext())}
  governanceCollectionSources(signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceSourceDirectory>> {
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/read',{operation:'list_collection_sources'},(v):v is GovernanceSourceDirectory=>governanceSourceDirectorySchema.safeParse(v).success,signal);
  }
  governanceCollect(raw:unknown,requestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceEvidenceArtifact>> {
    const parsed=governanceCollectionSchema.safeParse(raw);if(!parsed.success||!ticketReviewNonce.safeParse(requestId).success)return Promise.resolve({ok:false,error:'Select an exact existing connection, scope and supported read profile.',outcomeUnconfirmed:false});
    const selected=parsed.data;return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/collect',{operation:'collect',selection:selected,requestId},(v):v is GovernanceEvidenceArtifact=>{const checked=governanceEvidenceArtifactSchema.safeParse(v);if(!checked.success)return false;const e=checked.data.snapshot;return e.source===selected.source&&e.connectionId===selected.connectionId&&e.connectionRevision===selected.connectionRevision&&e.collectorVersion==='governance-discovery-read-v1'&&JSON.stringify(e.selection)===JSON.stringify(selected.selection)&&JSON.stringify(e.collectionOperations)===JSON.stringify(selected.operations)},signal);
  }
  governanceLookupCollection(raw:unknown,requestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceDocumentLookup>> {
    const parsed=governanceCollectionSchema.safeParse(raw);if(!parsed.success||!ticketReviewNonce.safeParse(requestId).success)return Promise.resolve({ok:false,error:'Keep the exact original collection request for read-only recovery.',outcomeUnconfirmed:false});
    const selected=parsed.data;return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/read',{operation:'lookup_collection',requestId},(v):v is GovernanceDocumentLookup=>{const checked=governanceDocumentLookupSchema.safeParse(v);if(!checked.success)return false;if(!checked.data.found)return true;const e=checked.data.artifact.snapshot;return e.source===selected.source&&e.connectionId===selected.connectionId&&e.connectionRevision===selected.connectionRevision&&e.collectorVersion==='governance-discovery-read-v1'&&JSON.stringify(e.selection)===JSON.stringify(selected.selection)&&JSON.stringify(e.collectionOperations)===JSON.stringify(selected.operations)},signal);
  }
  governanceDocumentHead(raw:unknown,signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceDocumentHead>> {
    const parsed=governanceEvidenceArtifactSchema.safeParse(raw);
    const fail=()=>Promise.resolve<ReleasePlanResult<GovernanceDocumentHead>>({ok:false,error:'Verify the saved policy source before loading its current version.',outcomeUnconfirmed:false});
    if(!parsed.success||signal?.aborted)return fail();
    const a=parsed.data,s=a.snapshot;
    if(s.source!=='document'||s.collectorVersion!=='governance-document-v2'||s.connectionRevision!==s.sourceDigest||!s.connectionId.startsWith('upload:')||!governanceDocumentUploadSchema.shape.name.safeParse(s.connectionId.slice(7)).success)return fail();
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/read',{operation:'read_document_head',artifactDigest:s.digest},(v):v is GovernanceDocumentHead=>{const checked=governanceDocumentHeadSchema.safeParse(v);if(!checked.success)return false;const h=checked.data;return h.artifactId===a.id&&h.artifactDigest===s.digest&&h.organizationId===s.organizationId&&h.name===s.connectionId.slice(7)&&h.selectedSourceDigest===s.sourceDigest&&JSON.stringify(h.selection)===JSON.stringify(s.selection)},signal);
  }
  async governanceLookupDocument(raw:unknown,signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceDocumentLookup>> {
    const parsed=governanceDocumentUploadSchema.safeParse(raw),owner=this.config,revision=this.getContextRevision();
    const fail=():ReleasePlanResult<GovernanceDocumentLookup>=>({ok:false,error:'Verify the original selected document and workspace before checking its saved record.',outcomeUnconfirmed:false});
    if(!parsed.success||signal?.aborted||!globalThis.crypto?.subtle)return fail();
    try{const selected=parsed.data,bytes=new Uint8Array(selected.utf8Bytes);decodePolicyUploadBytes(bytes);const hashed=await crypto.subtle.digest('SHA-256',bytes),sourceDigest=Array.from(new Uint8Array(hashed),b=>b.toString(16).padStart(2,'0')).join('');
      if(owner!==this.config||revision!==this.getContextRevision()||signal?.aborted)return fail();
      return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/read',{operation:'lookup_document_upload',requestId:selected.requestId},(v):v is GovernanceDocumentLookup=>{const checked=governanceDocumentLookupSchema.safeParse(v);if(!checked.success)return false;if(!checked.data.found)return true;const s=checked.data.artifact.snapshot;return s.source==='document'&&s.connectionId==='upload:'+selected.name&&s.sourceDigest===sourceDigest&&s.connectionRevision===sourceDigest&&s.collectorVersion==='governance-document-v2'&&JSON.stringify(s.selection)===JSON.stringify(selected.selection)},signal);
    }catch{return fail()}
  }
  async governanceUploadDocument(raw:unknown,signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceDocumentReceipt>> {
    const parsed=governanceDocumentUploadSchema.safeParse(raw),owner=this.config,revision=this.getContextRevision();
    const fail=():ReleasePlanResult<GovernanceDocumentReceipt>=>({ok:false,error:'Verify the selected text document and workspace before saving.',outcomeUnconfirmed:false});
    if(!parsed.success||signal?.aborted||!globalThis.crypto?.subtle)return fail();
    try{const selected=parsed.data,bytes=new Uint8Array(selected.utf8Bytes);decodePolicyUploadBytes(bytes);const hashed=await crypto.subtle.digest('SHA-256',bytes),sourceDigest=Array.from(new Uint8Array(hashed),b=>b.toString(16).padStart(2,'0')).join('');
      if(owner!==this.config||revision!==this.getContextRevision()||signal?.aborted)return fail();
      let binary='';for(let i=0;i<bytes.length;i+=4096)binary+=String.fromCharCode(...bytes.subarray(i,i+4096));
      return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/documents',{operation:'upload_document',name:selected.name,selection:selected.selection,base64:btoa(binary),expectedVersion:selected.expectedVersion,requestId:selected.requestId},(v):v is GovernanceDocumentReceipt=>{const checked=governanceDocumentReceiptSchema.safeParse(v);return checked.success&&checked.data.name===selected.name&&checked.data.sourceDigest===sourceDigest&&JSON.stringify(checked.data.selection)===JSON.stringify(selected.selection)&&checked.data.headVersion===(selected.expectedVersion===null?0:selected.expectedVersion+1)},signal);
    }catch{return fail()}
  }
  governanceExecutionPolicies(){return createExecutionPolicyClient(this.savedTaskContext())}
  governancePropose(raw:unknown,requestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceRevision>> {
    const parsed=governanceProposalSchema.safeParse(raw);if(!parsed.success||!ticketReviewNonce.safeParse(requestId).success)return Promise.resolve({ok:false,error:'Review exact source, scope and rules before saving a proposal.',outcomeUnconfirmed:false});
    const selected=parsed.data;
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/review',{operation:'propose',baseline:selected,requestId},(v):v is GovernanceRevision=>{const checked=governanceRevisionSchema.safeParse(v);if(!checked.success)return false;const b=checked.data.baseline;return b.parentDigest===selected.parentDigest&&JSON.stringify(b.scopes)===JSON.stringify(selected.scopes)&&JSON.stringify(b.rules)===JSON.stringify(selected.rules)&&JSON.stringify(b.evidenceDigests)===JSON.stringify(selected.evidenceDigests)},signal);
  }
  governanceApprove(id:string,version:number,digest:string,requestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceRevision>> {
    if(!governanceRevisionId.safeParse(id).success||version!==0||! /^[a-f0-9]{64}$/.test(digest)||!ticketReviewNonce.safeParse(requestId).success)return Promise.resolve({ok:false,error:'Reload the exact proposed baseline before reviewing.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/review',{operation:'approve',id,version,digest,requestId},(v):v is GovernanceRevision=>governanceRevisionSchema.safeParse(v).success&&(v as GovernanceRevision).id===id&&(v as GovernanceRevision).baseline.digest===digest&&(v as GovernanceRevision).status==='approved'&&(v as GovernanceRevision).version===1,signal);
  }
  governanceRevoke(id:string,version:number,requestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceRevision>> {
    if(!governanceRevisionId.safeParse(id).success||![0,1].includes(version)||!ticketReviewNonce.safeParse(requestId).success)return Promise.resolve({ok:false,error:'Reload the exact baseline revision before revoking.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/review',{operation:'revoke',id,version,requestId},(v):v is GovernanceRevision=>governanceRevisionSchema.safeParse(v).success&&(v as GovernanceRevision).id===id&&(v as GovernanceRevision).status==='revoked'&&(v as GovernanceRevision).version===version+1,signal);
  }
  governanceRevisions(signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceRevisionList>> {
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/read',{operation:'list_revisions'},(v):v is GovernanceRevisionList=>governanceRevisionListSchema.safeParse(v).success,signal);
  }
  governanceEvidenceArtifact(digest:string,signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceEvidenceArtifact>> {
    if(! /^[a-f0-9]{64}$/.test(digest))return Promise.resolve({ok:false,error:'Select exact recorded source evidence.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/read',{operation:'read_evidence',digest},(v):v is GovernanceEvidenceArtifact=>governanceEvidenceArtifactSchema.safeParse(v).success&&(v as GovernanceEvidenceArtifact).snapshot.digest===digest,signal);
  }
  governanceEvidence(signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceEvidenceList>> {
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/read',{operation:'list_evidence'},(v):v is GovernanceEvidenceList=>governanceEvidenceListSchema.safeParse(v).success,signal);
  }
  governanceRevision(id:string,signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceRevision>> {
    if(!governanceRevisionId.safeParse(id).success)return Promise.resolve({ok:false,error:'Select an exact saved baseline revision.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/read',{operation:'read_revision',id},(v):v is GovernanceRevision=>governanceRevisionSchema.safeParse(v).success&&(v as GovernanceRevision).id===id,signal);
  }
  governanceDrift(id:string,baselineDigest:string,signal?:AbortSignal):Promise<ReleasePlanResult<GovernanceDrift>> {
    if(!governanceRevisionId.safeParse(id).success||! /^[a-f0-9]{64}$/.test(baselineDigest))return Promise.resolve({ok:false,error:'Reload the exact saved baseline before checking sources.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/governance-intelligence/read',{operation:'read_drift',id},(v):v is GovernanceDrift=>governanceDriftSchema.safeParse(v).success&&(v as GovernanceDrift).baselineDigest===baselineDigest,signal);
  }
  associatedTicketAction(reviewId:string,input:AssociatedTicketActionsRequest,signal?:AbortSignal):Promise<ReleasePlanResult<AssociatedTicketActionsResult>> {
    if(!ticketReviewId.safeParse(reviewId).success||!associatedTicketActionsRequestSchema.safeParse(input).success)return Promise.resolve({ok:false,error:'Reload the exact ticket association and saved actions.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST',`/api/desktop/ticket-governance/${reviewId}/actions`,input,(v):v is AssociatedTicketActionsResult=>isAssociatedTicketActionsResult(v,reviewId,input),signal);
  }
  prepareServiceNowWrittenObservation(input:ServiceNowWrittenObservationRequest,clientRequestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<TicketGovernanceReview>> {
    const parsed=serviceNowWrittenObservationRequestSchema.safeParse(input);if(!parsed.success||!ticketReviewNonce.safeParse(clientRequestId).success)return Promise.resolve({ok:false,error:'Reload the exact unknown note and its current association.',outcomeUnconfirmed:false});
    const selected=parsed.data;return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/ticket-governance',{binding:selected,clientRequestId},(v):v is TicketGovernanceReview=>isTicketGovernanceReview(v)&&v.binding.kind==='servicenow_written_link_observation_v1'&&v.binding.originalActionId===selected.actionId&&v.binding.originalVersion===selected.expectedVersion&&v.binding.association.reviewId===selected.association.reviewId&&v.binding.association.bindingDigest===selected.association.bindingDigest,signal);
  }
  lookupServiceNowWrittenObservation(clientRequestId:string,input:ServiceNowWrittenObservationRequest,signal?:AbortSignal):Promise<ReleasePlanResult<TicketGovernanceReview>> {
    const parsed=serviceNowWrittenObservationRequestSchema.safeParse(input);if(!parsed.success||!ticketReviewNonce.safeParse(clientRequestId).success)return Promise.resolve({ok:false,error:'Use the saved observation request ID.',outcomeUnconfirmed:false});
    const selected=parsed.data;return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/ticket-governance/lookup',{clientRequestId},(v):v is TicketGovernanceReview=>isTicketGovernanceReview(v)&&v.binding.kind==='servicenow_written_link_observation_v1'&&v.binding.originalActionId===selected.actionId&&v.binding.originalVersion===selected.expectedVersion&&v.binding.association.reviewId===selected.association.reviewId&&v.binding.association.bindingDigest===selected.association.bindingDigest,signal);
  }
  prepareTicketAssociation(input:TicketAssociationSelection,clientRequestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<TicketGovernanceReview>> {
    if(!ticketAssociationSelectionSchema.safeParse(input).success||!ticketReviewNonce.safeParse(clientRequestId).success)return Promise.resolve({ok:false,error:'Choose an existing ticket and saved deployment evidence.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST','/api/desktop/ticket-governance',{binding:input,clientRequestId},(v):v is TicketGovernanceReview=>isTicketGovernanceReview(v)&&v.binding.kind==='ticket_release_association'&&v.binding.original.actionId===input.originalActionId&&v.binding.ticket.provider===input.provider&&v.binding.deployment.evidenceId===input.evidenceId&&v.binding.deployment.headReleaseVersion===input.expectedHeadVersion,signal);
  }
  ticketGovernanceReview(id:string,signal?:AbortSignal):Promise<ReleasePlanResult<TicketGovernanceReview>> {
    if(!ticketReviewId.safeParse(id).success)return Promise.resolve({ok:false,error:'Enter the saved ticket review ID.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/ticket-governance/${id}`,undefined,(v):v is TicketGovernanceReview=>isTicketGovernanceReview(v)&&v.id===id,signal);
  }
  mutateTicketGovernanceReview(id:string,expectedVersion:number,clientRequestId:string,mode:'approve'|'cancel',signal?:AbortSignal):Promise<ReleasePlanResult<TicketGovernanceReview>> {
    if(!ticketReviewId.safeParse(id).success||!Number.isInteger(expectedVersion)||expectedVersion<0||expectedVersion>1||!ticketReviewNonce.safeParse(clientRequestId).success||!['approve','cancel'].includes(mode))return Promise.resolve({ok:false,error:'Reload the exact saved ticket review.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST',`/api/desktop/ticket-governance/${id}/${mode==='approve'?'approval':'cancel'}`,{expectedVersion,clientRequestId},(v):v is TicketGovernanceReview=>isTicketGovernanceReview(v)&&v.id===id&&v.version===expectedVersion+1&&(mode==='approve'?v.status==='approved':['cancelled','revoked'].includes(v.status)),signal);
  }
  jiraTicketActions(requestId:string,signal?:AbortSignal):Promise<ReleasePlanResult<JiraTicketLifecycleState>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId))return Promise.resolve({ok:false,error:'Reload saved Jira actions.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${requestId}/jira-actions`,undefined,(v):v is JiraTicketLifecycleState=>isJiraTicketLifecycleState(v,requestId),signal);
  }
  saveJiraTicketAction(requestId:string,input:JiraCreatePreviewInput,payloadDigest:string,clientRequestId:string,signal?:AbortSignal,amendment?:{actionId:string;expectedVersion:number}):Promise<ReleasePlanResult<JiraTicketLifecycleState>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^[a-f0-9]{64}$/.test(payloadDigest)||!validOperationUuid(clientRequestId)||amendment&&(!/^jira_action_[a-f0-9]{64}$/.test(amendment.actionId)||!validOperationVersion(amendment.expectedVersion)))return Promise.resolve({ok:false,error:'Reload saved Jira actions.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),amendment?'PATCH':'POST',`/api/desktop/deployments/${requestId}/jira-actions${amendment?'/'+amendment.actionId:''}`,input,(v):v is JiraTicketLifecycleState=>isJiraTicketLifecycleState(v,requestId)&&v.actions.length===1&&v.actions[0].kind==='publish'&&v.actions[0].payloadDigest===payloadDigest&&(!amendment||v.actions[0].id===amendment.actionId&&v.actions[0].version>amendment.expectedVersion),signal,clientRequestId,amendment?.expectedVersion);
  }
  mutateJiraTicketAction(requestId:string,actionId:string,input:{expectedVersion:number;clientRequestId:string},approve:boolean|'dispatch'|'recover',signal?:AbortSignal):Promise<ReleasePlanResult<JiraTicketLifecycleState>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^jira_action_[a-f0-9]{64}$/.test(actionId)||!validOperationVersion(input.expectedVersion)||!validOperationUuid(input.clientRequestId)||Object.keys(input).some(k=>!['expectedVersion','clientRequestId'].includes(k)))return Promise.resolve({ok:false,error:'Reload saved Jira actions.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),approve?'POST':'DELETE',`/api/desktop/deployments/${requestId}/jira-actions/${actionId}${approve==='dispatch'?'/dispatch':approve==='recover'?'/recover':approve?'/approval':''}`,input,(v):v is JiraTicketLifecycleState=>isJiraTicketLifecycleState(v,requestId)&&v.actions.length===1&&v.actions[0].id===actionId&&(approve==='dispatch'||approve==='recover'?['confirmed','refused','unknown','dispatching'].includes(v.actions[0].status):v.actions[0].status===(approve?'approved':'cancelled'))&&(approve==='recover'?v.actions[0].version>=input.expectedVersion:v.actions[0].version>input.expectedVersion),signal);
  }
  releaseWorkflowEvidence(requestId:string,planId:string,digest:string,signal?:AbortSignal):Promise<ReleasePlanResult<ReleaseWorkflowEvidenceResponse>> {
    return this.releaseWorkflowEvidenceRequest(requestId,planId,digest,undefined,signal);
  }
  collectReleaseWorkflowEvidence(requestId:string,planId:string,digest:string,signal?:AbortSignal):Promise<ReleasePlanResult<ReleaseWorkflowEvidenceResponse>> {
    return this.releaseWorkflowEvidenceRequest(requestId,planId,digest,{action:'collect'},signal);
  }
  mutateReleaseWorkflowEvidence(requestId:string,planId:string,digest:string,input:{action:'cancel'|'reconcile';id:string;expectedVersion:number},signal?:AbortSignal):Promise<ReleasePlanResult<ReleaseWorkflowEvidenceResponse>> {
    if(!['cancel','reconcile'].includes(input.action)||!/^release_workflow_evidence_[a-f0-9]{64}$/.test(input.id)||!Number.isInteger(input.expectedVersion)||input.expectedVersion<0||input.expectedVersion>7||Object.keys(input).some(k=>!['action','id','expectedVersion'].includes(k)))return Promise.resolve({ok:false,error:'Reload release workflow evidence.',outcomeUnconfirmed:false});
    return this.releaseWorkflowEvidenceRequest(requestId,planId,digest,input,signal);
  }
  private releaseWorkflowEvidenceRequest(requestId:string,planId:string,digest:string,body:unknown,signal?:AbortSignal):Promise<ReleasePlanResult<ReleaseWorkflowEvidenceResponse>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^release_plan_[a-f0-9]{64}$/.test(planId)||!/^[a-f0-9]{64}$/.test(digest))return Promise.resolve({ok:false,error:'Reload release workflow evidence.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),body?'POST':'GET',`/api/desktop/deployments/${requestId}/operation-plans/${planId}/workflow-evidence`,body,(v):v is ReleaseWorkflowEvidenceResponse=>isReleaseWorkflowEvidenceResponse(v,requestId,planId,digest)&&(!body||v.evidence.length===1&&((body as {action:string}).action==='collect'?v.evidence[0].state!=='cancelled':v.evidence[0].id===(body as {id:string}).id&&((body as {action:string}).action==='cancel'?v.evidence[0].state==='cancelled':['observed','unknown'].includes(v.evidence[0].state))&&v.evidence[0].version>(body as {expectedVersion:number}).expectedVersion)),signal);
  }
  async deploymentApprovalPreview(requestId:string,planId:string,signal?:AbortSignal):Promise<ReleasePlanResult<ReleaseDeploymentApprovalPreview>> {
    const revision=this.getContextRevision(),config=this.config;
    const fail={ok:false as const,error:'Reload the release before reviewing deployment.',outcomeUnconfirmed:false};
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^release_plan_[a-f0-9]{64}$/.test(planId))return fail;
    const result=await releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${requestId}/operation-plans/${planId}/deployment-approval`,undefined,(value):value is ReleaseDeploymentApprovalPreview=>{
      const parsed=releaseDeploymentApprovalPreviewSchema.safeParse(value);
      return parsed.success&&parsed.data.plan.releaseId===requestId&&parsed.data.plan.planId===planId;
    },signal);
    if(!result.ok)return result;
    const normalize=(v:unknown):unknown=>Array.isArray(v)?v.map(normalize):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,value])=>[k,normalize(value)])):v;
    try{
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(normalize(result.data.plan))))),b=>b.toString(16).padStart(2,'0')).join('');
      if(digest!==result.data.planDigest||this.config!==config||this.getContextRevision()!==revision||signal?.aborted)return fail;
      return result;
    }catch{return fail}
  }
  async approveDeploymentAction(requestId:string,planId:string,plan:DeploymentPlan,clientRequestId:string,reviewedExactAction:true,signal?:AbortSignal,governanceBaselineDigest?:string):Promise<ReleasePlanResult<{approval:DeploymentApproval;executionAvailable:false}>> {
    const revision=this.getContextRevision(),parsed=deploymentPlanSchema.safeParse(plan);
    const fail={ok:false as const,error:'Review the exact deployment action again.',outcomeUnconfirmed:false};
    if(governanceBaselineDigest!==undefined&&!/^[a-f0-9]{64}$/.test(governanceBaselineDigest)||!parsed.success||reviewedExactAction!==true||!validOperationUuid(clientRequestId)||!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^release_plan_[a-f0-9]{64}$/.test(planId)||parsed.data.releaseId!==requestId||parsed.data.planId!==planId||signal?.aborted)return fail;
    const normalize=(v:unknown):unknown=>Array.isArray(v)?v.map(normalize):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,value])=>[k,normalize(value)])):v;
    let digest:string;try{digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(normalize(parsed.data))))),b=>b.toString(16).padStart(2,'0')).join('')}catch{return fail}
    if(this.getContextRevision()!==revision||signal?.aborted)return fail;
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST',`/api/desktop/deployments/${requestId}/operation-plans/${planId}/deployment-approval`,{plan:parsed.data,clientRequestId,reviewedExactAction,...(governanceBaselineDigest!==undefined?{governanceBaselineDigest}:{})},(value):value is {approval:DeploymentApproval;executionAvailable:false}=>{
      if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['approval','executionAvailable'].includes(k)))return false;
      const data=value as {approval?:unknown;executionAvailable?:unknown},a=deploymentApprovalSchema.safeParse(data.approval);
      return data.executionAvailable===false&&a.success&&a.data.governanceBaselineDigest===governanceBaselineDigest&&a.data.planDigest===digest&&a.data.organizationId===parsed.data.organizationId&&a.data.executorUserId===parsed.data.executorUserId&&a.data.sourcePolicy===parsed.data.sourcePolicy&&![parsed.data.creatorUserId,parsed.data.requesterUserId,parsed.data.executorUserId].includes(a.data.approverUserId)&&Date.parse(a.data.expiresAt)<=Date.parse(parsed.data.expiresAt);
    },signal);
  }
  deploymentExecution(requestId:string,planId:string,signal?:AbortSignal):Promise<ReleasePlanResult<DeploymentExecutionState>> {return this.deploymentExecutionRequest(requestId,planId,undefined,signal)}
  deploymentExecutionHistory(requestId: string, requestVersion: number, planId: string, digest: string, signal?: AbortSignal): Promise<ReleasePlanResult<DeploymentExecutionHistory>> {
    if (!validOperationRelease(requestId, requestVersion) || requestId.length > 160
      || !/^release_plan_[a-f0-9]{64}$/.test(planId) || !/^[a-f0-9]{64}$/.test(digest)) {
      return Promise.resolve({ok: false, error: "Reload the release before reading deployment execution history.", outcomeUnconfirmed: false});
    }
    return releaseOperationPlanRequest(this.savedTaskContext(), "GET",
      `/api/desktop/deployments/${encodeURIComponent(requestId)}/operation-plans/${planId}/deployment-execution?historyVersion=${requestVersion}`,
      undefined, (value): value is DeploymentExecutionHistory => {
        const result = deploymentExecutionHistorySchema.safeParse(value);
        return result.success && result.data.requestId === requestId && result.data.requestVersion === requestVersion
          && result.data.planId === planId && result.data.planDigest === digest;
      }, signal);
  }
  mutateDeploymentExecution(requestId:string,planId:string,input:{action:'prepare'|'execute'|'cancel'|'recover';expectedVersion:0|1|2;clientRequestId:string},signal?:AbortSignal):Promise<ReleasePlanResult<DeploymentExecutionState>> {
    if(!['prepare','execute','cancel','recover'].includes(input.action)||!validOperationUuid(input.clientRequestId)||Object.keys(input).some(k=>!['action','expectedVersion','clientRequestId'].includes(k))||(input.action==='recover'?![1,2].includes(input.expectedVersion):input.expectedVersion!==0))return Promise.resolve({ok:false,error:'Load deployment execution before another action.',outcomeUnconfirmed:false});
    return this.deploymentExecutionRequest(requestId,planId,input,signal);
  }
  private deploymentExecutionRequest(requestId:string,planId:string,body:{action:'prepare'|'execute'|'cancel'|'recover';expectedVersion:number;clientRequestId:string}|undefined,signal?:AbortSignal):Promise<ReleasePlanResult<DeploymentExecutionState>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^release_plan_[a-f0-9]{64}$/.test(planId))return Promise.resolve({ok:false,error:'Load deployment execution.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),body?'POST':'GET',`/api/desktop/deployments/${requestId}/operation-plans/${planId}/deployment-execution`,body,(v):v is DeploymentExecutionState=>{try{const d=parseDeploymentExecutionState(v);return !body||!!d.operation&&(body.action==='prepare'?d.operation.state==='prepared'&&d.operation.version===0:body.action==='cancel'?d.operation.state==='cancelled'&&d.operation.version===1:body.action==='recover'?['dispatching','unknown','accepted','refused'].includes(d.operation.state):['dispatching','unknown','accepted','refused'].includes(d.operation.state))}catch{return false}},signal);
  }
  providerMergeExecution(requestId:string,planId:string,signal?:AbortSignal):Promise<ReleasePlanResult<ProviderMergeExecutionState>> {
    return this.providerMergeExecutionRequest(requestId,planId,undefined,signal);
  }
  mutateProviderMergeExecution(requestId:string,planId:string,input:{action:'prepare'|'execute'|'cancel';expectedVersion:0|1|2;clientRequestId:string},signal?:AbortSignal):Promise<ReleasePlanResult<ProviderMergeExecutionState>> {
    if(!['prepare','execute','cancel'].includes(input.action)||input.expectedVersion!==0||!validOperationUuid(input.clientRequestId)||Object.keys(input).some(k=>!['action','expectedVersion','clientRequestId'].includes(k)))return Promise.resolve({ok:false,error:'Load merge execution before another action.',outcomeUnconfirmed:false});
    return this.providerMergeExecutionRequest(requestId,planId,input,signal);
  }
  private providerMergeExecutionRequest(requestId:string,planId:string,body:{action:'prepare'|'execute'|'cancel';expectedVersion:number;clientRequestId:string}|undefined,signal?:AbortSignal):Promise<ReleasePlanResult<ProviderMergeExecutionState>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^release_plan_[a-f0-9]{64}$/.test(planId))return Promise.resolve({ok:false,error:'Load merge execution.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),body?'POST':'GET',`/api/desktop/deployments/${requestId}/operation-plans/${planId}/provider-execution`,body,(v):v is ProviderMergeExecutionState=>{try{const parsed=parseProviderMergeExecutionState(v);return !body||!!parsed.operation&&(body.action==='prepare'?parsed.operation.state==='prepared'&&parsed.operation.version===0:body.action==='cancel'?parsed.operation.state==='cancelled'&&parsed.operation.version===1:['dispatching','unknown','confirmed','refused'].includes(parsed.operation.state))}catch{return false}},signal);
  }
  providerMergeOperation(requestId:string,planId:string,signal?:AbortSignal):Promise<ReleasePlanResult<ProviderMergeOperationResponse>> {
    return this.providerMergeOperationRequest(requestId,planId,undefined,signal);
  }
  providerMergeHistory(requestId: string, requestVersion: number, planId: string, digest: string, signal?: AbortSignal): Promise<ReleasePlanResult<ProviderMergeHistory>> {
    if (!validOperationRelease(requestId, requestVersion) || requestId.length > 160
      || !/^release_plan_[a-f0-9]{64}$/.test(planId) || !/^[a-f0-9]{64}$/.test(digest)) {
      return Promise.resolve({ok: false, error: "Reload the release before reading provider merge history.", outcomeUnconfirmed: false});
    }
    return releaseOperationPlanRequest(this.savedTaskContext(), "GET",
      `/api/desktop/deployments/${encodeURIComponent(requestId)}/operation-plans/${planId}/provider-operation?historyVersion=${requestVersion}`,
      undefined, (value): value is ProviderMergeHistory => {
        const result = providerMergeHistorySchema.safeParse(value);
        return result.success && result.data.requestId === requestId && result.data.requestVersion === requestVersion
          && result.data.planId === planId && result.data.planDigest === digest;
      }, signal);
  }
  recoverProviderMergeOperation(requestId:string,planId:string,expectedVersion:number,signal?:AbortSignal):Promise<ReleasePlanResult<ProviderMergeOperationResponse>> {
    if(!Number.isInteger(expectedVersion)||expectedVersion<0||expectedVersion>2)return Promise.resolve({ok:false,error:'Reload merge outcome.',outcomeUnconfirmed:false});
    return this.providerMergeOperationRequest(requestId,planId,{action:'recover',expectedVersion},signal);
  }
  private providerMergeOperationRequest(requestId:string,planId:string,body:unknown,signal?:AbortSignal):Promise<ReleasePlanResult<ProviderMergeOperationResponse>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^release_plan_[a-f0-9]{64}$/.test(planId))return Promise.resolve({ok:false,error:'Reload merge outcome.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),body?'POST':'GET',`/api/desktop/deployments/${requestId}/operation-plans/${planId}/provider-operation`,body,(v):v is ProviderMergeOperationResponse=>{try{parseReleaseProviderMergeOperationResponse(v);return true}catch{return false}},signal);
  }
  providerMergeApproval(requestId:string,planId:string,digest:string,signal?:AbortSignal):Promise<ReleasePlanResult<ProviderMergeApprovalState>> {
    return this.providerMergeApprovalRequest('GET',requestId,planId,digest,undefined,signal);
  }
  providerApprovalHistory(requestId: string, requestVersion: number, planId: string, digest: string, signal?: AbortSignal): Promise<ReleasePlanResult<ExactApprovalHistory>> {
    if (!validOperationRelease(requestId, requestVersion) || requestId.length > 160
      || !/^release_plan_[a-f0-9]{64}$/.test(planId) || !/^[a-f0-9]{64}$/.test(digest)) {
      return Promise.resolve({ok: false, error: "Reload the release before reading provider approval history.", outcomeUnconfirmed: false});
    }
    return releaseOperationPlanRequest(this.savedTaskContext(), "GET",
      `/api/desktop/deployments/${encodeURIComponent(requestId)}/operation-plans/${planId}/provider-approval?historyVersion=${requestVersion}`,
      undefined, (value): value is ExactApprovalHistory => {
        const result = exactApprovalHistorySchema.safeParse(value);
        return result.success && result.data.requestId === requestId && result.data.requestVersion === requestVersion
          && result.data.planId === planId && result.data.planDigest === digest;
      }, signal);
  }
  approveProviderMerge(requestId:string,planId:string,digest:string,input:{expectedPlanVersion:1;clientRequestId:string;sourcePolicy:'expected_head_observed_base';governanceBaselineDigest?:string},signal?:AbortSignal):Promise<ReleasePlanResult<ProviderMergeApprovalState>> {
    if(input.governanceBaselineDigest!==undefined&&!/^[a-f0-9]{64}$/.test(input.governanceBaselineDigest)||input.expectedPlanVersion!==1||input.sourcePolicy!=='expected_head_observed_base'||!validOperationUuid(input.clientRequestId)||Object.keys(input).some(k=>!['expectedPlanVersion','clientRequestId','sourcePolicy','governanceBaselineDigest'].includes(k)))return Promise.resolve({ok:false,error:'Reload provider merge approval.',outcomeUnconfirmed:false});
    return this.providerMergeApprovalRequest('POST',requestId,planId,digest,input,signal);
  }
  revokeProviderMergeApproval(requestId:string,planId:string,digest:string,input:{id:string;expectedVersion:0;clientRequestId:string},signal?:AbortSignal):Promise<ReleasePlanResult<ProviderMergeApprovalState>> {
    if(!/^release_provider_approval_[a-f0-9]{64}$/.test(input.id)||input.expectedVersion!==0||!validOperationUuid(input.clientRequestId)||Object.keys(input).some(k=>!['id','expectedVersion','clientRequestId'].includes(k)))return Promise.resolve({ok:false,error:'Reload provider merge approval.',outcomeUnconfirmed:false});
    return this.providerMergeApprovalRequest('DELETE',requestId,planId,digest,input,signal);
  }
  private providerMergeApprovalRequest(method:'GET'|'POST'|'DELETE',requestId:string,planId:string,digest:string,body:unknown,signal?:AbortSignal):Promise<ReleasePlanResult<ProviderMergeApprovalState>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^release_plan_[a-f0-9]{64}$/.test(planId)||!/^[a-f0-9]{64}$/.test(digest))return Promise.resolve({ok:false,error:'Reload provider merge approval.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),method,`/api/desktop/deployments/${encodeURIComponent(requestId)}/operation-plans/${planId}/provider-approval`,body,(v):v is ProviderMergeApprovalState=>isProviderMergeApprovalState(v,planId,digest)&&(method==='GET'||method==='POST'&&v.approval?.status==='approved'&&v.approval.version===0&&v.approval.governanceBaselineDigest===(body as {governanceBaselineDigest?:string}).governanceBaselineDigest||method==='DELETE'&&v.approval?.status==='revoked'&&v.approval.id===(body as {id:string}).id&&v.approval.version===1),signal);
  }
  releaseExecutionApproval(requestId:string,planId:string,digest:string,signal?:AbortSignal):Promise<ReleasePlanResult<ExecutionApprovalState>> {
    return this.executionApprovalRequest('GET',requestId,planId,digest,undefined,signal);
  }
  simulationApprovalHistory(requestId: string, requestVersion: number, planId: string, digest: string, signal?: AbortSignal): Promise<ReleasePlanResult<SimulationApprovalHistory>> {
    if (!validOperationRelease(requestId, requestVersion) || requestId.length > 160
      || !/^release_plan_[a-f0-9]{64}$/.test(planId) || !/^[a-f0-9]{64}$/.test(digest)) {
      return Promise.resolve({ok: false, error: "Reload the release before reading simulation approval history.", outcomeUnconfirmed: false});
    }
    return releaseOperationPlanRequest(this.savedTaskContext(), "GET",
      `/api/desktop/deployments/${encodeURIComponent(requestId)}/operation-plans/${planId}/execution-approval?historyVersion=${requestVersion}`,
      undefined, (value): value is SimulationApprovalHistory => {
        const result = simulationApprovalHistorySchema.safeParse(value);
        return result.success && result.data.requestId === requestId && result.data.requestVersion === requestVersion
          && result.data.planId === planId && result.data.planDigest === digest;
      }, signal);
  }
  approveReleaseExecution(requestId:string,planId:string,digest:string,input:{expectedPlanVersion:1;clientRequestId:string},signal?:AbortSignal):Promise<ReleasePlanResult<ExecutionApprovalState>> {
    if(input.expectedPlanVersion!==1||!validOperationUuid(input.clientRequestId)||Object.keys(input).some(k=>!['expectedPlanVersion','clientRequestId'].includes(k)))return Promise.resolve({ok:false,error:'Reload execution approval.',outcomeUnconfirmed:false});
    return this.executionApprovalRequest('POST',requestId,planId,digest,input,signal);
  }
  revokeReleaseExecutionApproval(requestId:string,planId:string,digest:string,input:{id:string;expectedVersion:0;clientRequestId:string},signal?:AbortSignal):Promise<ReleasePlanResult<ExecutionApprovalState>> {
    if(!/^release_approval_[a-f0-9]{64}$/.test(input.id)||input.expectedVersion!==0||!validOperationUuid(input.clientRequestId)||Object.keys(input).some(k=>!['id','expectedVersion','clientRequestId'].includes(k)))return Promise.resolve({ok:false,error:'Reload execution approval.',outcomeUnconfirmed:false});
    return this.executionApprovalRequest('DELETE',requestId,planId,digest,input,signal);
  }
  private executionApprovalRequest(method:'GET'|'POST'|'DELETE',requestId:string,planId:string,digest:string,body:unknown,signal?:AbortSignal):Promise<ReleasePlanResult<ExecutionApprovalState>> {
    if(!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)||!/^release_plan_[a-f0-9]{64}$/.test(planId)||!/^[a-f0-9]{64}$/.test(digest))return Promise.resolve({ok:false,error:'Reload execution approval.',outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),method,`/api/desktop/deployments/${encodeURIComponent(requestId)}/operation-plans/${planId}/execution-approval`,body,(v):v is ExecutionApprovalState=>isExecutionApprovalState(v,planId,digest)&&(method==='GET'||method==='POST'&&v.approval?.status==='approved'&&v.approval.version===0||method==='DELETE'&&v.approval?.status==='revoked'&&v.approval.id===(body as {id:string}).id&&v.approval.version===1),signal);
  }
  releaseOperationPlans(requestId:string,version:number,signal?:AbortSignal):Promise<ReleasePlanResult<OperationPlanList>> {
    if(!validOperationRelease(requestId,version))return Promise.resolve({ok:false,error:"Reload saved plans and read a fresh preview.",outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${encodeURIComponent(requestId)}/operation-plans?expectedVersion=${version}`,undefined,(v):v is OperationPlanList=>isOperationPlanList(v,requestId,version),signal);
  }
  releaseOperationTargets(requestId:string,version:number,signal?:AbortSignal):Promise<ReleasePlanResult<ReleaseMergeTargets>> {
    if(!validOperationRelease(requestId,version))return Promise.resolve({ok:false,error:"Reload saved plans and read a fresh preview.",outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${encodeURIComponent(requestId)}/merge-targets?expectedVersion=${version}`,undefined,(v):v is ReleaseMergeTargets=>isReleaseMergeTargets(v,requestId,version),signal);
  }
  previewReleaseOperationPlan(requestId:string,version:number,number:number,method:ReleaseMergeMethod,signal?:AbortSignal):Promise<ReleasePlanResult<OperationPlanPreview>> {
    if(!validOperationRelease(requestId,version)||!Number.isSafeInteger(number)||number<1||number>2147483647||!['merge','squash','rebase'].includes(method))return Promise.resolve({ok:false,error:"Reload saved plans and read a fresh preview.",outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'GET',`/api/desktop/deployments/${encodeURIComponent(requestId)}/operation-plans/preview?expectedVersion=${version}&pullRequestNumber=${number}&method=${method}`,undefined,(v):v is OperationPlanPreview=>isOperationPlanPreview(v,requestId,version,number,method),signal);
  }
  saveReleaseOperationPlan(requestId:string,input:{expectedVersion:number;previewToken:string},signal?:AbortSignal):Promise<ReleasePlanResult<OperationPlanMutation>> {
    if(!validOperationRelease(requestId,input.expectedVersion)||!validOperationToken(input.previewToken)||Object.keys(input).some(k=>!['expectedVersion','previewToken'].includes(k)))return Promise.resolve({ok:false,error:"Reload saved plans and read a fresh preview.",outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST',`/api/desktop/deployments/${encodeURIComponent(requestId)}/operation-plans`,input,(v):v is OperationPlanMutation=>isOperationPlanMutation(v,requestId,input.expectedVersion),signal);
  }
  reviewReleaseOperationPlan(requestId:string,releaseVersion:number,planId:string,input:{expectedPlanVersion:number;previewToken:string;decision:'reviewed'|'rejected';clientRequestId:string},signal?:AbortSignal):Promise<ReleasePlanResult<OperationPlanMutation>> {
    if(!validOperationRelease(requestId,releaseVersion)||!/^release_plan_[a-f0-9]{64}$/.test(planId)||!validOperationVersion(input.expectedPlanVersion)||!validOperationToken(input.previewToken)||!validOperationUuid(input.clientRequestId)||!['reviewed','rejected'].includes(input.decision)||Object.keys(input).some(k=>!['expectedPlanVersion','previewToken','decision','clientRequestId'].includes(k)))return Promise.resolve({ok:false,error:"Reload saved plans and read a fresh preview.",outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'POST',`/api/desktop/deployments/${encodeURIComponent(requestId)}/operation-plans/${encodeURIComponent(planId)}/review`,input,(v):v is OperationPlanMutation=>isOperationPlanMutation(v,requestId,releaseVersion,planId)&&v.plan.version>input.expectedPlanVersion,signal);
  }
  cancelReleaseOperationPlan(requestId:string,releaseVersion:number,planId:string,input:{expectedPlanVersion:number;clientRequestId:string},signal?:AbortSignal):Promise<ReleasePlanResult<OperationPlanMutation>> {
    if(!validOperationRelease(requestId,releaseVersion)||!/^release_plan_[a-f0-9]{64}$/.test(planId)||!validOperationVersion(input.expectedPlanVersion)||!validOperationUuid(input.clientRequestId)||Object.keys(input).some(k=>!['expectedPlanVersion','clientRequestId'].includes(k)))return Promise.resolve({ok:false,error:"Reload saved plans and read a fresh preview.",outcomeUnconfirmed:false});
    return releaseOperationPlanRequest(this.savedTaskContext(),'DELETE',`/api/desktop/deployments/${encodeURIComponent(requestId)}/operation-plans/${encodeURIComponent(planId)}`,input,(v):v is OperationPlanMutation=>isOperationPlanMutation(v,requestId,releaseVersion,planId,true)&&v.plan.version>input.expectedPlanVersion,signal);
  }
  releaseMergeTargets(requestId: string, version: number): Promise<ApiResult<ReleaseMergeTargets>> {
    return this.pairedValidatedRequest("GET", `/api/desktop/deployments/${encodeURIComponent(requestId)}/merge-targets?expectedVersion=${version}`, undefined,
      (value): value is ReleaseMergeTargets => isReleaseMergeTargets(value, requestId, version), "Merge review");
  }
  releaseMergePlan(requestId: string, version: number, number: number, method: ReleaseMergeMethod, repository: string): Promise<ApiResult<ReleaseMergePlanEvidence>> {
    return this.pairedValidatedRequest("GET", `/api/desktop/deployments/${encodeURIComponent(requestId)}/merge-plan?expectedVersion=${version}&pullRequestNumber=${number}&method=${encodeURIComponent(method)}`, undefined,
      (value): value is ReleaseMergePlanEvidence => isReleaseMergePlanEvidence(value, requestId, version, number, method, repository), "Merge review");
  }
  releaseBatchWait(requestId: string, version: number): Promise<ApiResult<ReleaseBatchWaitState>> {
    return this.pairedValidatedRequest("GET", `/api/desktop/deployments/${encodeURIComponent(requestId)}/batch-wait?expectedVersion=${version}`, undefined,
      (value): value is ReleaseBatchWaitState => isReleaseBatchWaitState(value, version, requestId));
  }
  startReleaseBatchWait(requestId: string, version: number, deadlineAt: number): Promise<ApiResult<ReleaseBatchWait>> {
    return this.pairedValidatedRequest("POST", `/api/desktop/deployments/${encodeURIComponent(requestId)}/batch-wait`, { expectedVersion: version, deadlineAt }, isReleaseBatchWait);
  }
  cancelReleaseBatchWait(requestId: string, waitId: string, waitVersion: number): Promise<ApiResult<ReleaseBatchWait>> {
    return this.pairedValidatedRequest("DELETE", `/api/desktop/deployments/${encodeURIComponent(requestId)}/batch-wait`, { waitId, expectedWaitVersion: waitVersion }, isReleaseBatchWait);
  }
  private async pairedValidatedRequest<T>(method: "GET" | "POST" | "DELETE", path: string, body: unknown, validate: (value: unknown) => value is T, label = "Batch monitoring"): Promise<ApiResult<T>> {
    if (!this.config.sessionToken?.startsWith("axm.desk.")) return { ok: false, error: "A paired desktop session is required." };
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const operation = (async (): Promise<ApiResult<T>> => {
        const response = await fetch(`${this.config.apiBase}${path}`, { method, credentials: "omit", cache: "no-store", signal: controller.signal,
          headers: { ...this.headers(), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
        const payload = await response.json().catch(() => null) as { ok?: boolean; data?: unknown } | null;
        if (!controller.signal.aborted && response.ok && payload?.ok === true && validate(payload.data)) return { ok: true, data: payload.data };
        return { ok: false, error: `${label} could not be confirmed. Refresh its status.` };
      })();
      return await Promise.race([operation, new Promise<ApiResult<T>>(resolve => { timer = setTimeout(() => { controller.abort(); resolve({ ok: false, error: `${label} timed out. Refresh its status before trying again.` }); }, 25_000); })]);
    } catch { return { ok: false, error: `${label} could not be confirmed. Refresh its status.` }; }
    finally { if (timer !== undefined) clearTimeout(timer); controller.abort(); }
  }

  releaseBatchDeclarations(requestId: string, version: number): Promise<ApiResult<ReleaseBatchDeclarations>> {
    return this.pairedValidatedRequest("GET", `/api/desktop/deployments/${encodeURIComponent(requestId)}/batch-declarations?expectedVersion=${version}`, undefined,
      (value): value is ReleaseBatchDeclarations => isReleaseBatchDeclarations(value, requestId, version), "Saved batch declarations");
  }

  releaseBatchReadiness(requestId: string, version: number, includeSavedRuns = false): Promise<ApiResult<ReleaseBatchReadiness>> {
    return this.pairedValidatedRequest("GET", `/api/desktop/deployments/${encodeURIComponent(requestId)}/batch-readiness?expectedVersion=${version}&includeTiming=1${includeSavedRuns ? "&includeSavedRuns=1" : ""}`, undefined,
      (value): value is ReleaseBatchReadiness => isReleaseBatchReadiness(value, version, requestId) && (includeSavedRuns || value.declarations === undefined), "Batch readiness");
  }

  releaseBatchTasks(requestId: string, version: number, dagId: string, dagRunId: string, offset: number): Promise<ApiResult<ReleaseBatchTaskPage>> {
    const query = new URLSearchParams({ expectedVersion: String(version), dagId, dagRunId, offset: String(offset) });
    return this.pairedValidatedRequest("GET", `/api/desktop/deployments/${encodeURIComponent(requestId)}/batch-tasks?${query}`, undefined,
      (value): value is ReleaseBatchTaskPage => isReleaseBatchTaskPage(value, { requestId, version, dagId, dagRunId, offset }), "Batch task evidence");
  }

  deploymentRequestForRevision(requestId: string, version: number): Promise<ApiResult<{
    id: string;
    version: number;
    intake: Record<string, unknown>;
  }>> {
    return this.get(`/api/desktop/deployments/${encodeURIComponent(requestId)}?expectedVersion=${version}`);
  }

  reviseDeploymentRequest(
    requestId: string,
    expectedVersion: number,
    intake: Record<string, unknown>,
  ): Promise<ApiResult<{
    id: string;
    title: string;
    status: string;
    version: number;
    changed: boolean;
  }>> {
    return this.put(
      `/api/desktop/deployments/${encodeURIComponent(requestId)}`,
      { ...intake, expectedVersion },
    );
  }

  releaseClosureEvidence(id: string, version: number): Promise<ApiResult<ReleaseClosureEvidence>> {
    return this.pairedValidatedRequest("GET", `/api/desktop/deployments/${encodeURIComponent(id)}/close?expectedVersion=${version}`, undefined,
      (value): value is ReleaseClosureEvidence => {
        const receipt = releaseClosureEvidenceSchema.safeParse(value);
        return receipt.success && receipt.data.id === id && receipt.data.version === version;
      }, "Recorded closure evidence");
  }

  closeDeploymentRequest(
    requestId: string,
    expectedVersion: number,
    closureEvidenceId: string,
    closureSummary: string,
  ): Promise<ApiResult<{ id: string; version: number; status: string; closedAt: string | null }>> {
    return this.post(
      `/api/desktop/deployments/${encodeURIComponent(requestId)}/close`,
      { expectedVersion, closureEvidenceId, closureSummary },
    );
  }

  deploymentRequestHistory(requestId: string, version: number): Promise<ApiResult<Array<{
    version: number;
    createdAt: string;
    author: "You" | "Workspace member";
    changes: string[];
  }>>> {
    return this.get(`/api/desktop/deployments/${encodeURIComponent(requestId)}/history?throughVersion=${version}`);
  }

  deploymentOperations(requestId: string): Promise<ApiResult<Array<{
    kind: string;
    status: string;
    attemptCount: number;
    createdAt: string;
    lastAttemptAt: string | null;
    lastReconciledAt: string | null;
    externallyReferenced: boolean;
  }>>> {
    return this.get(`/api/desktop/deployments/${encodeURIComponent(requestId)}/operations`);
  }

  collectGitHubReleaseEvidence(requestId: string, version: number): Promise<ApiResult<{
    mode: "read_only_evidence";
    requestId: string;
    requestVersion: number;
    repositories: Array<{
      repository: string;
      state: "observed" | "unavailable";
      branchProtection: "protected" | "not_protected" | "unavailable";
      repositoryEnabled: boolean | null;
      latestWorkflow: "passed" | "failed" | "in_progress" | "not_reported" | "unavailable";
    }>;
    pullRequests: Array<{
      repository: string;
      number: number;
      state: "observed" | "unavailable";
      pullRequestState: "open" | "closed" | "merged" | "draft" | "unknown";
      targetBranchMatches: boolean | null;
      checks: "passed" | "failed" | "in_progress" | "not_reported" | "unavailable";
    }>;
  }>> {
    return this.post(`/api/desktop/deployments/${encodeURIComponent(requestId)}/github-evidence?expectedVersion=${version}`, {});
  }

  generateDeploymentPlaybook(requestId: string, requestVersion: number, attemptId: string): Promise<ApiResult<{
    id: string;
    requestId: string;
    requestVersion: number;
    attemptId: string;
    version: number;
    status: string;
    contentHash: string;
    generatedAtUtc: string;
    scope: string;
    stepCount: number;
    steps: Array<{
      id: string;
      order: number;
      type: string;
      title: string;
      requiredRole: string;
      requiresHumanConfirmation: boolean;
      evidenceRequired: boolean;
      instructions: string;
      validationInstruction?: string;
      activation: "always" | "on_success" | "on_failure";
      status: string;
    }>;
  }>> {
    return this.post(
      `/api/desktop/deployments/${encodeURIComponent(requestId)}/playbooks/generate?expectedVersion=${requestVersion}`,
      {},
      {"x-playbook-attempt-id": attemptId},
    );
  }

  latestDeploymentPlaybook(requestId: string): Promise<ApiResult<{
    id: string;
    requestId: string;
    version: number;
    status: string;
    contentHash: string;
    generatedAtUtc: string;
    scope: string;
    stepCount: number;
    steps: Array<{
      id: string;
      order: number;
      title: string;
      requiredRole: string;
      activation: "always" | "on_success" | "on_failure";
      evidenceRequired: boolean;
      validationInstruction?: string;
    }>;
  }>> {
    return this.get(`/api/desktop/deployments/${encodeURIComponent(requestId)}/playbooks`);
  }

  // ── Release manifest ──────────────────────────────────────────────
  releaseManifest(): Promise<ApiResult<{ source: string; tag?: string; assets: Record<string, unknown> }>> {
    return this.get("/api/desktop/release-manifest");
  }

  // ── Release workspace (paired session; never dashboard cookie auth) ──
  releaseWorkspaceList(): Promise<ApiResult<{ releases: Array<{ id: string; releaseTag: string | null; applicationId: string }> }>> {
    return this.get("/api/desktop/release-workspace");
  }

  releaseWorkspaceDetail(releaseId: string): Promise<ApiResult<unknown>> {
    return this.get(`/api/desktop/release-workspace/${encodeURIComponent(releaseId)}`);
  }

  releaseWorkspaceActivity(releaseId: string): Promise<ApiResult<{ releaseId: string; events: Array<{ kind: string; atIso: string; actorUserId: string | null; summary: string; tone: "info" | "success" | "warning" | "danger" }> }>> {
    return this.get(`/api/desktop/release-workspace/${encodeURIComponent(releaseId)}/activity`);
  }

  transitionReleaseWorkspace(input: { releaseId: string; action: "finalize_scope" | "start_deploy" | "complete_deploy" | "mark_rolled_back" | "mark_failed" }): Promise<ApiResult<{ previousStatus: string; status: string }>> {
    return this.post("/api/desktop/release-workspace/lifecycle", input);
  }

  // ── Applications (paired session; never dashboard cookie auth) ──
  applications(): Promise<ApiResult<{ generatedAt: string; applications: Array<{ id: string; slug: string; name: string; ownerTeamLabel: string | null; businessTier: string | null; description: string | null; componentCount: number; releaseCount: number; releasesDeployed: number; createdAtIso: string }>; summary: { total: number; withReleases: number; totalComponents: number } }>> {
    return this.get("/api/desktop/applications");
  }

  createApplication(input: { slug: string; name: string; ownerTeamLabel?: string; businessTier?: string; description?: string }): Promise<ApiResult<{ created: boolean; slug: string }>> {
    return this.post("/api/desktop/applications", input);
  }

  /** The setup guide's four steps for this workspace, with the same done states and summaries as the cockpit's /control/setup. */
  setupProgress(): Promise<ApiResult<{ steps: Array<{ id: "connect" | "environments" | "deploy" | "team"; title?: string; done: boolean; summary: string | null }>; done: number; total: number; approverCandidates?: Array<{ userId: string; name: string }>; canLetApprove?: boolean; member?: MemberStart | null; signedUpAt?: string | null }>> {
    return this.get("/api/desktop/setup");
  }

  /** Let a member who joined as an approver approve Production (owners only). Audited. */
  letApproveProduction(userId: string): Promise<ApiResult<{ groupName: string; approvers: number; changed: boolean }>> {
    return this.post("/api/desktop/approvers/production", { userId });
  }

  /** Records once that this person finished the sample first deploy (an audit note; nothing is deployed). */
  recordSampleDeploy(headHash: string): Promise<ApiResult<{ recorded: boolean }>> {
    return this.post("/api/desktop/onboarding/sample-deploy", { headHash });
  }

  // -------------------------------------------------------------------------
  // HTTP helpers
  // -------------------------------------------------------------------------

  private async get<T>(path: string, credential?: string): Promise<ApiResult<T>> {
    try {
      const res = await fetch(`${this.config.apiBase}${path}`, {
        headers: credential ? { ...this.headers(), Authorization: `Bearer ${credential}` } : this.headers(),
        credentials: "include",
      });
      const json = (await res.json().catch(() => ({}))) as LegacyApiErrorBody & { ok?: boolean; data?: unknown };
      if (res.ok && json.ok && json.data !== undefined) return { ok: true, data: json.data as T };
      return { ok: false, error: legacyApiError(json, res.status) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * v1 envelope: { ok, ...payload } on success, { ok: false, error, message?, retryAfterSeconds? }
   * on failure. Different shape from the legacy { ok, data } wrap — the v1
   * routes return the payload at the top level (see app/api/v1/*).
   */
  private async getV1<T>(path: string): Promise<ApiResult<T>> {
    return this.executeV1<T>("GET", path);
  }

  /**
   * POST variant of getV1. Accepts a JSON body + optional extra headers
   * (e.g. `Idempotency-Key` for Phase 402's deduplication).
   */
  private async postV1<T>(
    path: string,
    body: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
  ): Promise<ApiResult<T>> {
    return this.executeV1<T>("POST", path, JSON.stringify(body), extraHeaders);
  }

  private async executeV1<T>(
    method: "GET" | "POST",
    path: string,
    body?: string,
    extraHeaders?: Record<string, string>,
  ): Promise<ApiResult<T>> {
    try {
      const res = await fetch(`${this.config.apiBase}${path}`, {
        method,
        headers: {
          ...this.headers(),
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(extraHeaders ?? {}),
        },
        body,
      });
      const text = await res.text();
      let parsed: Record<string, unknown> = {};
      try { parsed = text.length > 0 ? JSON.parse(text) : {}; } catch { /* leave empty */ }
      if (res.ok && parsed.ok === true) {
        return { ok: true, data: parsed as unknown as T };
      }
      return { ok: false, error: v1ApiError(parsed, res.status) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private async post<T>(
    path: string,
    body: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<ApiResult<T>> {
    try {
      const res = await fetch(`${this.config.apiBase}${path}`, {
        method: "POST",
        headers: {
          ...this.headers(),
          "Content-Type": "application/json",
          ...(extraHeaders ?? {}),
        },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as LegacyApiErrorBody & { ok?: boolean; data?: unknown };
      if (json.ok && json.data !== undefined) return { ok: true, data: json.data as T };
      return { ok: false, error: legacyApiError(json, res.status) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private async put<T>(path: string, body: unknown): Promise<ApiResult<T>> {
    try {
      const res = await fetch(`${this.config.apiBase}${path}`, {
        method: "PUT",
        headers: { ...this.headers(), "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as LegacyApiErrorBody & { ok?: boolean; data?: unknown };
      if (json.ok && json.data !== undefined) return { ok: true, data: json.data as T };
      return { ok: false, error: legacyApiError(json, res.status) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private async patch<T>(path: string, body: unknown): Promise<ApiResult<T>> {
    try {
      const res = await fetch(`${this.config.apiBase}${path}`, {
        method: "PATCH",
        headers: { ...this.headers(), "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as LegacyApiErrorBody & { ok?: boolean; data?: unknown };
      if (json.ok && json.data !== undefined) return { ok: true, data: json.data as T };
      return { ok: false, error: legacyApiError(json, res.status) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private async delete<T>(path: string): Promise<ApiResult<T>> {
    try {
      const res = await fetch(`${this.config.apiBase}${path}`, { method: "DELETE", headers: this.headers(), credentials: "include" });
      const json = (await res.json().catch(() => ({}))) as LegacyApiErrorBody & { ok?: boolean; data?: unknown };
      // A delete often answers just { ok: true }: that is success, not "HTTP 200".
      if (json.ok && (json.data !== undefined || res.ok)) return { ok: true, data: (json.data ?? null) as T };
      return { ok: false, error: legacyApiError(json, res.status) };
    } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
  }

  private async deleteWithBody<T>(path: string, body: unknown): Promise<ApiResult<T>> {
    try {
      const res = await fetch(`${this.config.apiBase}${path}`, { method: "DELETE", headers: { ...this.headers(), "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify(body) });
      const json = (await res.json().catch(() => ({}))) as LegacyApiErrorBody & { ok?: boolean; data?: unknown };
      if (json.ok && (json.data !== undefined || res.ok)) return { ok: true, data: (json.data ?? null) as T };
      return { ok: false, error: legacyApiError(json, res.status) };
    } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { Accept: "application/json" };
    if (this.config.sessionToken) h["Authorization"] = `Bearer ${this.config.sessionToken}`;
    return h;
  }
}

/** Module-level singleton (most desktop code wants one client). */
export const desktopClient = new DesktopClient();

function validOperationVersion(value:number){return Number.isSafeInteger(value)&&value>=0&&value<=2147483647}
function validOperationRelease(id:string,version:number){return typeof id==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(id)&&validOperationVersion(version)&&version>0}
function validOperationToken(value:string){return typeof value==='string'&&/^\S{1,256}$/.test(value)}
function validOperationUuid(value:string){return typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)}


export type BatchProviderId = "prefect" | "dagster" | "argo_workflows" | "control_m" | "databricks" | "kubernetes_cronjobs";
export type BatchSchedulerAction = "trigger" | "pause" | "resume" | "cancel";
export interface BatchSchedulerJob { id: string; name: string; paused: boolean | null; canTrigger: boolean; canPause: boolean; detail: string | null; /** Newest run seen with the job list: null = none recently; absent = couldn't be read. */ lastRun?: BatchSchedulerRun | null }
export interface BatchSchedulerRun { id: string; state: string; normalized: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "unknown"; startedAt: string | null; endedAt: string | null }
export interface BatchEvidenceEntry { id: string; at: string; provider: string; providerLabel: string; jobId: string; action: BatchSchedulerAction; reason: string | null; actor: string | null; status: "requested" | "completed" | "failed" | "refused" | "unknown"; runId: string | null; errorCode: string | null }
export interface ReleaseSignalsDto {
  release: string;
  incidents: { pagerduty: number | null; opsgenie: number | null; incidentio?: number | null; rootly?: number | null; splunk_oncall?: number | null; firehydrant?: number | null; grafana_oncall?: number | null };
  newIssues: Array<{ title: string; level: string | null; count: number | null; url: string | null }> | null;
  monitors: { alerting: number; warning: number; ok: number; noData: number } | null;
  staleFlags: string[] | null;
  /** V19 Watch verdicts for the services this commit is live on (V19's own checks; older servers omit it). */
  watch?: Array<{ serviceId: string; service: string; verdict: "healthy" | "degraded" | "failing" | "unknown"; reasons: string[]; probes: { runs: number; failed: number; p95Ms: number | null }; traffic: { requests: number; errors: number; p95Ms: number | null } | null }> | null;
  unavailable: string[];
  verification: { verdict: "healthy" | "investigate" | "unhealthy" | "no_signals"; reasons: string[]; missing: string[] };
}
import type { SignalProviderId } from "./signalProviderForms";
export type { SignalProviderId };
export interface SignalConnectionState { provider: SignalProviderId; label?: string; connected?: boolean; status: string; settings?: Record<string, string | number>; inventoryCount?: number | null; lastValidatedAt?: string | null; authority: "observation_only" }
export interface BatchConnectionState { provider: BatchProviderId; label?: string; connected?: boolean; status: string; baseUrl?: string | null; namespace?: string | null; inventoryCount?: number | null; lastValidatedAt?: string | null; customCa?: boolean; pageOnFailure?: boolean; authority: "observation_only" | "governed_actions" }

/** Whether an environment's change window allows a deployment right now (advisory; the gate runs again at dispatch). */
export interface DeploymentWindowNow { environment?: string; status: "open" | "outside_window" | "frozen" | "refused_unreadable_rule"; closesAt?: string; freezeReason?: string; until?: string; nextOpen?: string | null }


/** A per-repository deploy target: deploys of that repository roll out an exact image digest. */
export interface HostingTargetView {
  id: string; repositoryFullName: string; slot: string; port: number; healthPath: string; domains: string[];
  server: { id: string; name: string; health: "waiting_for_agent" | "online" | "offline" | "revoked"; lastSeenAt: string | null } | null;
  rollouts: Array<{ id: string; image: string; commitSha: string; status: string; reason: string | null; createdAt: string; finishedAt: string | null }>;
}
export interface ServiceDeploymentTarget { id: string; repositoryFullName: string; roleArn: string; region: string; ecsCluster: string; ecsService: string; containerName: string; imageRepository: string }

/** What a deploy changes in the software bill of materials (advisory). */
export type SbomChange =
  | { status: "ready"; runningDigest: string; added: number; removed: number; changed: number; unchanged: number; detail: { added: Array<{ name: string; version: string; ecosystem: string | null }>; removed: Array<{ name: string; version: string; ecosystem: string | null }>; changed: Array<{ name: string; ecosystem: string | null; from: string; to: string }> } }
  | { status: "first_release" | "not_reported" | "unavailable" };

/** Mirrors lib/pipelineRuns/pipelineSpeed.ts and pipelineSpeedReader.ts (server). Minutes, one decimal. */
export interface PipelineSpeedStat { median: number; p90: number; count: number }
export interface PipelineSpeedReport {
  repository: string;
  generatedAt: string;
  truncated: boolean;
  approvalWait: PipelineSpeedStat | null;
  cancelledByV19: number;
  /** Measured fixes for the workflow files (older servers omit it). */
  advice?: PipelineAdvice[];
  /** The repository's tests on the workspace's own V19 runners, in milliseconds (older servers omit it). */
  v19Runner?: { jobs: number; toResultMs: number; waitMs: number; runMs: number; paired: { jobs: number; v19Ms: number; githubMs: number; label: string; faster: boolean } | null } | null;
  summary: {
    windowDays: number; runsSeen: number; runsMeasured: number;
    toResult: PipelineSpeedStat | null; waitingToStart: PipelineSpeedStat | null; running: PipelineSpeedStat | null; waitingShare: number | null;
    superseded: { runs: number; runnerMinutes: number }; repeatBuilds: { runs: number; runnerMinutes: number }; recoverableRunnerMinutesPerDay: number; recoverableRunnerMinutes?: number; measuredSpanHours?: number | null;
    workflows: Array<{ workflowName: string; runs: number; toResultMedian: number; waitingMedian: number; runningMedian: number }>;
    cancelCandidates: Array<{ runId: number; runNumber: number | null; workflowName: string; branch: string | null; status: string; replacedByRunId: number; url: string | null }>;
  };
}
export interface PipelineAdvice {
  kind: "add_concurrency" | "cache_dependencies" | "limit_push_trigger" | "slow_runner_start" | "flaky_job";
  workflowName: string; workflowPath: string | null; title: string; measured: string; fix: string; snippet: string | null; minutes: number;
  /** flaky_job: tests the failed attempts' logs named (older servers omit it). */
  flakyTests?: Array<{ name: string; failures: number }>;
  /** Cockpit page where the fix is made, when it is not a workflow file. */
  link?: { label: string; href: string };
}
export type RepositoryChoiceReason = "requested" | "only" | "running" | "preferred" | "recent" | "newest";
export interface PipelineSpeedData { repositories: string[]; repository: string | null; chosenBecause?: RepositoryChoiceReason | null; report: PipelineSpeedReport | null; autoCancel?: boolean }

/** Mirrors lib/pipelineRuns/runGraph.ts (server). Rendered as-is; the server lays out the map. */
export type PipelineNodeStatus = "pending" | "queued" | "running" | "waiting" | "success" | "failed" | "cancelled" | "skipped";
export interface PipelineRunListItem { id: number; title: string; workflowName: string; runNumber: number | null; status: PipelineNodeStatus; branch: string | null; event: string | null; createdAt: string | null; url: string | null }
export interface PipelineRunList { repositories: string[]; repository: string | null; chosenBecause?: RepositoryChoiceReason | null; runs: PipelineRunListItem[] }
export interface PipelineGate { kind: "v19_approval" | "github_environment"; environment: string; state: "pending" | "approved" | "rejected" | "expired" | "other"; requestId?: string; summary?: string; awaitingSecondApprover?: boolean; reviewers?: string[]; waitingSince?: string | null; decidedAt?: string | null; note?: string | null }
export type PipelineRunAction = "rerun_failed" | "rerun" | "cancel";
export type PipelineEvidenceKind = "tests" | "scan" | "sbom" | "signature" | "provenance";
export interface PipelineEvidence { kind: PipelineEvidenceKind; state: "passed" | "failed" | "running" | "pending"; source: string }
export interface PipelineStep { number: number; name: string; status: PipelineNodeStatus; durationMs: number | null; startedAt: string | null; completedAt: string | null }
export interface PipelineAnnotation { level: "failure" | "warning" | "notice"; message: string; title: string | null; path: string | null; line: number | null }
export interface PipelineGroup { id: string; title: string; workflow: string }
export interface PipelineJob { id: number; name: string; status: PipelineNodeStatus; durationMs: number | null; url: string | null; failedStep: string | null; queuedMs: number | null; startedAt: string | null; completedAt: string | null; steps?: PipelineStep[]; currentStep?: string | null; labels?: string[]; runner?: string | null; waitReason?: string | null; annotations?: PipelineAnnotation[] }
export interface PipelineJobLog { jobId: number; jobName: string; failedStep: string | null; url: string | null; lines: string[]; errors: string[]; warnings?: string[]; truncated: boolean; step?: { number: number; name: string } | null; live?: boolean }
export interface PipelineNode { id: string; title: string; status: PipelineNodeStatus; column: number; row: number; environment: string | null; matrix: boolean; durationMs: number | null; startedAt: string | null; jobs: PipelineJob[]; failedStep: string | null; gates: PipelineGate[]; unplaced: boolean; queuedMs: number | null; startOffsetMs: number | null; endOffsetMs: number | null; baselineMs: number | null; evidence: PipelineEvidence[]; group?: PipelineGroup | null; waitReason?: string | null }
export interface PipelineRunGraph {
  provider: "github_actions"; repository: string; layoutFromWorkflow: boolean; observedAt: string;
  run: { id: number; title: string; workflowName: string; workflowPath: string | null; runNumber: number | null; attempt: number | null; event: string | null; status: PipelineNodeStatus; branch: string | null; commit: string | null; actor: string | null; url: string | null; createdAt: string | null; startedAt: string | null; durationMs: number | null; artifacts: number | null; baselineMs: number | null; actions: PipelineRunAction[]; artifactList: Array<{ name: string; sizeBytes: number | null; expired: boolean }>; evidence: PipelineEvidence[]; canRerunJobs?: boolean };
  nodes: PipelineNode[]; edges: Array<{ from: string; to: string }>; runGates: PipelineGate[];
  insights: { criticalPath: string[]; criticalPathMs: number; slowestNodeId: string | null; approvalWaitMs: number; pendingGates: number; failedNodes: string[]; longestQueueMs: number; regressions: Array<{ nodeId: string; durationMs: number; baselineMs: number; deltaMs: number }>; baselineRuns: number; annotations?: { failure: number; warning: number; notice: number } };
}

function repositoryQuery(repository?: string | null, preferred?: string | null): string {
  if (repository) return `?repository=${encodeURIComponent(repository)}`;
  return preferred ? `?preferred=${encodeURIComponent(preferred)}` : "";
}

export type GuardRuleStatus = "met" | "broken" | "unknown" | "not_applicable";
/** The production guard report a deploy readiness check returns when the environment has the guard on. */
export interface GuardReportView { verdict: "clear" | "blocked" | "unknown"; rules: Array<{ rule: string; status: GuardRuleStatus; why: string; fix: string | null }> }
/** One production environment and its production guard (`on` false: the guard is off there; report null then). */
export interface GuardEnvironmentView { environmentId: string; name: string; on: boolean; soakMinutes: number; report: GuardReportView | null }
