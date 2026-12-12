// Package visionxixlabs — Phase 399.
//
// Drop-in Go client for the VisionXIXLabs v1 API.
// Zero external dependencies — uses only crypto/hmac, crypto/sha256,
// encoding/hex, encoding/json, net/http. Works on Go 1.21+.
//
// Usage:
//
//	client := visionxixlabs.New("vxlk_live_...")
//
//	// 1. 3-line integration test:
//	me, err := client.Whoami(ctx)
//	if err != nil { log.Fatal(err) }
//	log.Printf("Signed in as %s on %s\n", me.Organization.ID, me.Organization.PlanTier)
//
//	// 2. CI deploy gate:
//	gate, err := client.ReleaseGate(ctx)
//	if err != nil || gate.Gate == nil || !gate.Gate.Passed { os.Exit(1) }
//
//	// 3. Trigger a coding run:
//	run, err := client.StartCodingRun(ctx, visionxixlabs.StartCodingRunInput{
//	    Instruction: "Add a /healthz route",
//	    RepoRef:     "acme/example",
//	    BranchHint:  "main",
//	})
//
//	// 4. Verify a webhook (in your receiver):
//	ok := visionxixlabs.VerifyWebhookSignature(
//	    rawBody, sigHex, tsSec, endpointSecret, 300,
//	)
package visionxixlabs

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// ============================ client ============================

const defaultBaseURL = "https://visionxixlabs.com"

type Client struct {
	APIKey  string
	BaseURL string
	HTTP    *http.Client
}

func New(apiKey string) *Client {
	return &Client{
		APIKey:  apiKey,
		BaseURL: defaultBaseURL,
		HTTP:    &http.Client{Timeout: 30 * time.Second},
	}
}

// ============================ response types ============================

type WhoamiResponse struct {
	OK            bool       `json:"ok"`
	APIKey        APIKeyInfo `json:"apiKey"`
	Organization  OrgInfo    `json:"organization"`
	Quota         QuotaInfo  `json:"quota"`
	ServerTimeSec int64      `json:"serverTimeSec"`
}

type APIKeyInfo struct {
	ID     string   `json:"id"`
	Env    string   `json:"env"`
	Scopes []string `json:"scopes"`
}

type OrgInfo struct {
	ID       string `json:"id"`
	PlanTier string `json:"planTier"`
}

type QuotaInfo struct {
	MonthlyLimit *int     `json:"monthlyLimit"`
	CurrentCalls int      `json:"currentCalls"`
	Remaining    *int     `json:"remaining"`
	Ratio        *float64 `json:"ratio"`
	NearLimit    bool     `json:"nearLimit"`
}

// EnvironmentVariablesResponse is the resolved configuration for one environment.
type EnvironmentVariablesResponse struct {
	OK          bool `json:"ok"`
	Environment struct {
		Slug string `json:"slug"`
		Name string `json:"name"`
	} `json:"environment"`
	Variables map[string]string `json:"variables"`
	// Sources is "workspace", "set" or "environment" per key.
	Sources map[string]string `json:"sources"`
	Digest  string            `json:"digest"`
	Count   int               `json:"count"`
	// Conflicts lists keys that matching variable sets define differently; empty when none.
	Conflicts []struct {
		Key  string   `json:"key"`
		Sets []string `json:"sets"`
	} `json:"conflicts,omitempty"`
	// SecretRefs lists variables whose value is a secret reference; V19 never resolves them.
	SecretRefs map[string]struct {
		Provider string  `json:"provider"`
		Path     string  `json:"path"`
		Field    *string `json:"field"`
	} `json:"secretRefs,omitempty"`
}

// CheckResultInput is one deployment check run reported from CI.
type CheckResultInput struct {
	CheckKey        string `json:"checkKey"`
	CheckVersion    int    `json:"checkVersion"`
	Stage           string `json:"stage"`
	Status          string `json:"status"`
	DurationMs      *int   `json:"durationMs,omitempty"`
	RunURL          string `json:"runUrl,omitempty"`
	EnvironmentSlug string `json:"environmentSlug,omitempty"`
	ReleaseRef      string `json:"releaseRef,omitempty"`
	IdempotencyKey  string `json:"idempotencyKey"`

	// MonthlyCostUSD is for cost estimate checks only; V19 decides pass or fail against the check's limit.
	MonthlyCostUSD *float64 `json:"monthlyCostUsd,omitempty"`

	// Findings is for security scan checks only; V19 fails a result over the check's critical or high limit.
	Findings *FindingCounts `json:"findings,omitempty"`

	// Sarif is for security scan checks only, instead of Findings: the scanner's SARIF 2.1.0 log (up to 4 MB). V19 reads the findings itself.
	Sarif json.RawMessage `json:"sarif,omitempty"`

	// Coverage is for code coverage checks only; V19 fails a result under the check's minimum or past its allowed drop.
	Coverage *CoverageReport `json:"coverage,omitempty"`
}

// CoverageReport is the coverage CI measured, in percent (0 to 100).
type CoverageReport struct {
	LinePercent   float64  `json:"linePercent"`
	BranchPercent *float64 `json:"branchPercent,omitempty"`
}

// FindingCounts are a security scan's findings by severity.
type FindingCounts struct {
	Critical int  `json:"critical"`
	High     int  `json:"high"`
	Medium   *int `json:"medium,omitempty"`
	Low      *int `json:"low,omitempty"`
}

// CheckResultResponse reports whether the result was recorded or was a duplicate.
type CheckResultResponse struct {
	OK             bool `json:"ok"`
	Recorded       bool `json:"recorded"`
	Duplicate      bool `json:"duplicate,omitempty"`
	CurrentVersion int  `json:"currentVersion,omitempty"`
	Stale          bool `json:"stale,omitempty"`

	// Cost estimate checks: the status V19 recorded, why it differs from CI's, and the change from the previous estimate.
	RecordedStatus        string  `json:"recordedStatus,omitempty"`
	StatusReason          *string `json:"statusReason,omitempty"`
	MonthlyCostDeltaCents *int64  `json:"monthlyCostDeltaCents,omitempty"`
}

type ReleaseGateResponse struct {
	OK               bool  `json:"ok"`
	HasRun           bool  `json:"hasRun"`
	Gate             *Gate `json:"gate"`
	RegressionCount  *int  `json:"regressionCount"`
	ImprovementCount *int  `json:"improvementCount"`
}

type Gate struct {
	Passed       bool      `json:"passed"`
	PassRate     float64   `json:"passRate"`
	AverageScore float64   `json:"averageScore"`
	Summary      string    `json:"summary"`
	Blockers     []Blocker `json:"blockers"`
}

type Blocker struct {
	Kind    string `json:"kind"`
	Message string `json:"message"`
}

type StartRunResponse struct {
	OK            bool   `json:"ok"`
	RunID         string `json:"runId"`
	CorrelationID string `json:"correlationId"`
	Status        string `json:"status"`
	PollURL       string `json:"pollUrl"`
}

type StartCodingRunInput struct {
	Instruction string
	RepoRef     string
	BranchHint  string
	Metadata    map[string]string
}

type PipelineRunResponse struct {
	OK  bool        `json:"ok"`
	Run PipelineRun `json:"run"`
}

type PipelineRun struct {
	ID            string  `json:"id"`
	PipelineID    string  `json:"pipelineId"`
	Status        string  `json:"status"`
	TriggeredBy   string  `json:"triggeredBy"`
	CorrelationID string  `json:"correlationId"`
	StartedAt     string  `json:"startedAt"`
	CompletedAt   *string `json:"completedAt"`
	ErrorSummary  *string `json:"errorSummary"`
	Stages        []Stage `json:"stages"`
}

type DecideApprovalInput struct {
	Decision       string // "approved" | "rejected"
	Reason         string
	ApproverUserID string // optional override; defaults to api_key:<id>
}

type DecideApprovalResponse struct {
	OK                bool    `json:"ok"`
	RunID             string  `json:"runId"`
	ApprovalID        string  `json:"approvalId"`
	Vote              string  `json:"vote"`
	SnapshotStatus    string  `json:"snapshotStatus"`
	ApprovedCount     int     `json:"approvedCount"`
	RejectedCount     int     `json:"rejectedCount"`
	RequiredApprovers int     `json:"requiredApprovers"`
	IsTerminal        bool    `json:"isTerminal"`
	DecidedAt         *string `json:"decidedAt"`
	StageTransitioned bool    `json:"stageTransitioned"`
}

type Stage struct {
	ID           string  `json:"id"`
	StageID      string  `json:"stageId"`
	StageKind    string  `json:"stageKind"`
	Ordering     int     `json:"ordering"`
	Status       string  `json:"status"`
	CompletedAt  *string `json:"completedAt"`
	ErrorMessage *string `json:"errorMessage"`
}

// ============================ errors ============================

type APIError struct {
	Status            int
	Code              string
	Message           string
	RetryAfterSeconds int // 0 when not present
}

func (e *APIError) Error() string {
	return fmt.Sprintf("visionxixlabs: HTTP %d · %s · %s", e.Status, e.Code, e.Message)
}

// ============================ endpoints ============================

func (c *Client) Whoami(ctx context.Context) (*WhoamiResponse, error) {
	var out WhoamiResponse
	if err := c.do(ctx, "GET", "/api/v1/whoami", nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// SchemaVersionResponse is the latest database migration the installation has applied.
type SchemaVersionResponse struct {
	OK              bool    `json:"ok"`
	LatestMigration *string `json:"latestMigration"`
}

// SchemaVersion calls GET /api/v1/schema-version (scope checks:report).
func (c *Client) SchemaVersion(ctx context.Context) (*SchemaVersionResponse, error) {
	var out SchemaVersionResponse
	if err := c.do(ctx, "GET", "/api/v1/schema-version", nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) ReleaseGate(ctx context.Context) (*ReleaseGateResponse, error) {
	var out ReleaseGateResponse
	if err := c.do(ctx, "GET", "/api/v1/release-gate", nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// EnvironmentVariables reads GET /api/v1/environments/{slug}/variables. Required scope: pipeline:read.
func (c *Client) EnvironmentVariables(ctx context.Context, slug string) (*EnvironmentVariablesResponse, error) {
	var out EnvironmentVariablesResponse
	if err := c.do(ctx, "GET", "/api/v1/environments/"+url.PathEscape(slug)+"/variables", nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// WorkspaceConfig reads GET /api/v1/config: environments, variable sets, variables and checks as code.
// Required scope: config:read. The response is returned as raw JSON fields for forward compatibility.
func (c *Client) WorkspaceConfig(ctx context.Context) (map[string]any, error) {
	var out map[string]any
	if err := c.do(ctx, "GET", "/api/v1/config", nil, &out); err != nil {
		return nil, err
	}
	return out, nil
}

// GetPolicy returns the policy file (rules and release autopilot) and its digest. Required scope: policy:propose.
func (c *Client) GetPolicy(ctx context.Context) (map[string]any, error) {
	var out map[string]any
	if err := c.do(ctx, "GET", "/api/v1/policy", nil, &out); err != nil {
		return nil, err
	}
	return out, nil
}

// ProposePolicy submits a policy file for review. A different owner or admin must approve it before it
// applies. Required scope: policy:propose.
func (c *Client) ProposePolicy(ctx context.Context, document map[string]any) (map[string]any, error) {
	var out map[string]any
	if err := c.do(ctx, "POST", "/api/v1/policy/requests", map[string]any{"document": document}, &out); err != nil {
		return nil, err
	}
	return out, nil
}

// GetPolicyRequest reads a proposal's status: pending, applied, rejected or stale. Required scope: policy:propose.
func (c *Client) GetPolicyRequest(ctx context.Context, id string) (map[string]any, error) {
	var out map[string]any
	if err := c.do(ctx, "GET", "/api/v1/policy/requests/"+url.PathEscape(id), nil, &out); err != nil {
		return nil, err
	}
	return out, nil
}

// FreezeDeploymentsInput is the body for FreezeDeployments.
type FreezeDeploymentsInput struct {
	Scope          string `json:"scope"` // "production" or "all"
	Hours          int    `json:"hours"` // 1 to 24
	Reason         string `json:"reason"`
	IdempotencyKey string `json:"idempotencyKey,omitempty"`
}

// FreezeDeploymentsResponse is the result of FreezeDeployments.
type FreezeDeploymentsResponse struct {
	OK           bool     `json:"ok"`
	Environments []string `json:"environments,omitempty"`
	Skipped      []string `json:"skipped,omitempty"`
	EndsAt       string   `json:"endsAt,omitempty"`
	Duplicate    bool     `json:"duplicate,omitempty"`
}

// ChangeTicketInput records a Jira or ServiceNow change ticket's state.
type ChangeTicketInput struct {
	Provider    string `json:"provider"` // "jira" or "servicenow"
	TicketKey   string `json:"ticketKey"`
	State       string `json:"state"` // approved, rejected, cancelled or closed
	Environment string `json:"environment,omitempty"`
	Commit      string `json:"commit,omitempty"`
	WindowStart string `json:"windowStart,omitempty"`
	WindowEnd   string `json:"windowEnd,omitempty"`
	ApprovedBy  string `json:"approvedBy,omitempty"`
	URL         string `json:"url,omitempty"`
	UpdatedAt   string `json:"updatedAt,omitempty"` // when it changed in the source system (RFC 3339)
}

// ChangeTicketResponse is the result of RecordChangeTicket.
type ChangeTicketResponse struct {
	OK   bool `json:"ok"`
	Data struct {
		ID         string `json:"id"`
		RecordedAt string `json:"recordedAt"`
	} `json:"data"`
}

// RecordChangeTicket records a change ticket's state via /api/v1/change-tickets. Required scope: change:record.
// Environments that require a change ticket deploy only under an approved one.
func (c *Client) RecordChangeTicket(ctx context.Context, in ChangeTicketInput) (*ChangeTicketResponse, error) {
	var out ChangeTicketResponse
	if err := c.do(ctx, "POST", "/api/v1/change-tickets", in, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// SubmitChangeInput is a non-code change submitted for the same gates as a deployment.
type SubmitChangeInput struct {
	Environment        string `json:"environment"`
	Kind               string `json:"kind"` // config, feature_flag, policy, database, iam, network, infrastructure, other
	Target             string `json:"target"`
	Summary            string `json:"summary"`
	ContentHash        string `json:"contentHash"` // sha256 hex of the exact change content
	BlastRadiusPercent int    `json:"blastRadiusPercent"`
	Destructive        bool   `json:"destructive,omitempty"`
	RollbackPlan       string `json:"rollbackPlan,omitempty"`
	ExecutorIdentity   string `json:"executorIdentity,omitempty"`
	ChangeTicket       string `json:"changeTicket,omitempty"`
	DeclaredRisk       string `json:"declaredRisk,omitempty"` // raises the computed risk, never lowers it
	AgentID            string `json:"agentId,omitempty"`
	Emergency          bool   `json:"emergency,omitempty"`
	EmergencyReason    string `json:"emergencyReason,omitempty"`
	// Content is the exact content (up to 1 MiB). Required when the target has a config contract;
	// its sha256 must be ContentHash.
	Content string `json:"content,omitempty"`
}

// SubmitChangeResponse is the gate decision for a submitted change.
type SubmitChangeResponse struct {
	OK   bool `json:"ok"`
	Data struct {
		ID                string   `json:"id"`
		Decision          string   `json:"decision"` // allowed, awaiting_approval, blocked
		Risk              string   `json:"risk"`
		RiskReasons       []string `json:"riskReasons"`
		RequiredApprovals int      `json:"requiredApprovals"`
		Stage             string   `json:"stage"`
		Reason            string   `json:"reason,omitempty"`
		Detail            string   `json:"detail,omitempty"`
		ApprovalRequestID string   `json:"approvalRequestId,omitempty"`
	} `json:"data"`
}

// CreateDeploymentInput starts a governed deployment from CI.
type CreateDeploymentInput struct {
	Repository              string `json:"repository"`
	Environment             string `json:"environment"`
	Ref                     string `json:"ref,omitempty"`
	RefKind                 string `json:"refKind,omitempty"`
	PullRequestNumber       int    `json:"pullRequestNumber,omitempty"`
	PromotedFromExecutionID string `json:"promotedFromExecutionId,omitempty"`
	ChangeTicket            string `json:"changeTicket,omitempty"`
	StabilityReason         string `json:"stabilityReason,omitempty"`
}

// DeploymentStatus is a deployment's observed state; terminal when Status is "completed".
type DeploymentStatus struct {
	ID                 string  `json:"id"`
	EnvironmentID      string  `json:"environmentId"`
	RepositoryFullName string  `json:"repositoryFullName"`
	SourceRef          string  `json:"sourceRef"`
	SourceCommitSha    string  `json:"sourceCommitSha"`
	WorkflowURL        *string `json:"workflowUrl"`
	Source             string  `json:"source"`
	Status             string  `json:"status"`
	Conclusion         *string `json:"conclusion"`
	RollbackStatus     *string `json:"rollbackStatus"`
	AutoRetries        int     `json:"autoRetries"` // re-runs V19 started on its own (auto-retry:N tag)
	CompletedAt        *string `json:"completedAt"`
	CreatedAt          string  `json:"createdAt"`
}

// CreateDeploymentResponse is returned by CreateDeployment.
type CreateDeploymentResponse struct {
	OK   bool `json:"ok"`
	Data struct {
		Dispatched        bool              `json:"dispatched"`
		Execution         *DeploymentStatus `json:"execution"`
		TrackingAvailable bool              `json:"trackingAvailable"`
		GovernanceMode    string            `json:"governanceMode"`
		Replayed          bool              `json:"replayed"`
	} `json:"data"`
}

// CreateDeployment starts a governed deployment via /api/v1/deployments, acting as the key's owner.
// Every deployment gate applies; reuse idempotencyKey to retry safely. Required scope: deploy:request.
func (c *Client) CreateDeployment(ctx context.Context, in CreateDeploymentInput, idempotencyKey string) (*CreateDeploymentResponse, error) {
	var out CreateDeploymentResponse
	if err := c.doWithHeaders(ctx, "POST", "/api/v1/deployments", in, &out, map[string]string{"Idempotency-Key": idempotencyKey}); err != nil {
		return nil, err
	}
	return &out, nil
}

// CancelDeployment stops a running deployment. Required scope: deploy:request.
func (c *Client) CancelDeployment(ctx context.Context, id string) error {
	return c.do(ctx, "POST", "/api/v1/deployments/"+url.PathEscape(id)+"/cancel", map[string]any{}, nil)
}

// RetryDeployment re-runs a failed deployment's failed jobs (same commit, within 24 hours).
// Required scope: deploy:request.
func (c *Client) RetryDeployment(ctx context.Context, id string) error {
	return c.RetryDeploymentIdempotent(ctx, id, "")
}

// RetryDeploymentIdempotent is RetryDeployment with an Idempotency-Key (for example the CI run id):
// a timed-out call sent again gets the first answer back. An empty key sends none.
func (c *Client) RetryDeploymentIdempotent(ctx context.Context, id string, idempotencyKey string) error {
	return c.doWithHeaders(ctx, "POST", "/api/v1/deployments/"+url.PathEscape(id)+"/retry", map[string]any{}, nil, idempotencyHeader(idempotencyKey))
}

// SloSample is one hour of request counts for one service. HourStart is RFC 3339, on the hour.
type SloSample struct {
	Service   string `json:"service"`
	HourStart string `json:"hourStart"`
	Good      int64  `json:"good"`
	Total     int64  `json:"total"`
}

// SloReportResult says how many samples were stored and, after a fast burn right after a deployment,
// which deployment to roll back.
type SloReportResult struct {
	Recorded            int `json:"recorded"`
	RollbackRecommended *struct {
		DeploymentExecutionID string   `json:"deploymentExecutionId"`
		Services              []string `json:"services"`
	} `json:"rollbackRecommended"`
}

// ErrorBudget is an environment's error budget. Production deploys stop while DeploysBlocked is true.
type ErrorBudget struct {
	Environment    string   `json:"environment"`
	Target         float64  `json:"target"`
	WindowDays     int      `json:"windowDays"`
	Gate           bool     `json:"gate"`
	Verdict        string   `json:"verdict"`
	DeploysBlocked bool     `json:"deploysBlocked"`
	Exhausted      []string `json:"exhausted"`
	FastBurning    []string `json:"fastBurning"`
	Services       []struct {
		Service          string   `json:"service"`
		Availability     float64  `json:"availability"`
		RemainingBudget  float64  `json:"remainingBudget"`
		LastHourBurnRate *float64 `json:"lastHourBurnRate"`
		Verdict          string   `json:"verdict"`
	} `json:"services"`
}

// ReportSloSamples stores hourly request counts (up to 720). Required scope: slo:report.
func (c *Client) ReportSloSamples(ctx context.Context, environment string, samples []SloSample) (*SloReportResult, error) {
	var out struct {
		Data SloReportResult `json:"data"`
	}
	if err := c.do(ctx, "POST", "/api/v1/slo/samples", map[string]any{"environment": environment, "samples": samples}, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// RegulatorPack is change-management evidence mapped to one framework's controls.
type RegulatorPack struct {
	Framework     string `json:"framework"`
	FrameworkName string `json:"frameworkName"`
	From          string `json:"from"`
	To            string `json:"to"`
	Controls      []struct {
		Key         string   `json:"key"`
		Reference   string   `json:"reference"`
		Requirement string   `json:"requirement"`
		Covered     int      `json:"covered"`
		Population  int      `json:"population"`
		Percent     *float64 `json:"percent"`
		Exceptions  []string `json:"exceptions"`
	} `json:"controls"`
	Digest     string `json:"digest"`
	Truncated  bool   `json:"truncated"`
	Disclaimer string `json:"disclaimer"`
}

// GetRegulatorPack reads evidence for framework (dora, sox, soc2, pci, iso27001) between two
// YYYY-MM-DD dates, at most 366 days apart. Required scope: audit:read.
func (c *Client) GetRegulatorPack(ctx context.Context, framework, from, to string) (*RegulatorPack, error) {
	q := url.Values{"framework": {framework}, "from": {from}, "to": {to}}
	var out struct {
		Data RegulatorPack `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/compliance/regulator-pack?"+q.Encode(), nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// DeployCredentialsInput asks for a deploy-credential token. DeploymentID or WorkflowRunID is
// required in an environment tagged credentials:governed.
type DeployCredentialsInput struct {
	Environment   string `json:"environment"`
	Audience      string `json:"audience,omitempty"`
	DeploymentID  string `json:"deploymentId,omitempty"`
	WorkflowRunID string `json:"workflowRunId,omitempty"`
}

// DeployCredentials is a short-lived OpenID Connect token for cloud credential exchange.
type DeployCredentials struct {
	Token        string `json:"token"`
	ExpiresAt    string `json:"expiresAt"`
	Subject      string `json:"subject"`
	Audience     string `json:"audience"`
	Issuer       string `json:"issuer"`
	DeploymentID string `json:"deploymentId,omitempty"`
}

// GetDeployCredentials returns a 10-minute OIDC token to exchange for cloud credentials. Refused
// during a freeze, outside the change window, for an archived tenant or (production) a spent error
// budget. Required scope: deploy:request.
func (c *Client) GetDeployCredentials(ctx context.Context, in DeployCredentialsInput) (*DeployCredentials, error) {
	var out struct {
		Data DeployCredentials `json:"data"`
	}
	if err := c.do(ctx, "POST", "/api/v1/deploy-credentials/token", in, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// DowntimeAvoided is what the gates saved in a period, valued with the workspace's own numbers.
type DowntimeAvoided struct {
	CostPerHour       float64 `json:"costPerHour"`
	OutageHours       float64 `json:"outageHours"`
	ChangeFailureRate float64 `json:"changeFailureRate"`
	Stopped           struct {
		Count   int     `json:"count"`
		Value   float64 `json:"value"`
		Formula string  `json:"formula"`
	} `json:"stopped"`
	Contained struct {
		Count   int     `json:"count"`
		Value   float64 `json:"value"`
		Formula string  `json:"formula"`
	} `json:"contained"`
	RefusedDeployments struct {
		Count int `json:"count"`
	} `json:"refusedDeployments"`
	Total      float64 `json:"total"`
	Disclaimer string  `json:"disclaimer"`
}

// GetDowntimeAvoided values what the gates saved between two YYYY-MM-DD dates at costPerHour. Pass 0
// for outageHours or a negative changeFailureRate to use the measured figures. Required scope: audit:read.
func (c *Client) GetDowntimeAvoided(ctx context.Context, from, to string, costPerHour, outageHours, changeFailureRate float64) (*DowntimeAvoided, error) {
	q := url.Values{"from": {from}, "to": {to}, "costPerHour": {strconv.FormatFloat(costPerHour, 'f', -1, 64)}}
	if outageHours > 0 {
		q.Set("outageHours", strconv.FormatFloat(outageHours, 'f', -1, 64))
	}
	if changeFailureRate >= 0 {
		q.Set("changeFailureRate", strconv.FormatFloat(changeFailureRate, 'f', -1, 64))
	}
	var out struct {
		Data DowntimeAvoided `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/insights/downtime-avoided?"+q.Encode(), nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// GetErrorBudget reads an environment's error budget. Required scope: slo:report.
func (c *Client) GetErrorBudget(ctx context.Context, environment string) (*ErrorBudget, error) {
	var out struct {
		Data ErrorBudget `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/environments/"+url.PathEscape(environment)+"/slo", nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// WatchSignal is one watched service's V19 Watch verdict for the release live now.
// Verdict is "healthy", "degraded", "failing" or "unknown" (too little data, never healthy).
type WatchSignal struct {
	ServiceID          string   `json:"serviceId"`
	Service            string   `json:"service"`
	EnvironmentID      string   `json:"environmentId"`
	RepositoryFullName string   `json:"repositoryFullName"`
	Verdict            string   `json:"verdict"`
	Reasons            []string `json:"reasons"`
	Release            *struct {
		ExecutionID string  `json:"executionId"`
		CommitSha   *string `json:"commitSha"`
		LiveSince   string  `json:"liveSince"`
	} `json:"release"`
	Probes struct {
		Runs   int  `json:"runs"`
		Failed int  `json:"failed"`
		P95Ms  *int `json:"p95Ms"`
	} `json:"probes"`
	Traffic *struct {
		Requests int  `json:"requests"`
		Errors   int  `json:"errors"`
		P95Ms    *int `json:"p95Ms"`
	} `json:"traffic"`
	CheckedAt string `json:"checkedAt"`
}

// WatchSignals is the result of GetWatchSignal: every matching service (worst first) and the worst verdict.
type WatchSignals struct {
	Overall  string        `json:"overall"`
	Services []WatchSignal `json:"services"`
}

// GetWatchSignal reads V19 Watch's release-health verdict. Each filter is optional ("" leaves it out):
// service id, environment slug, repository (owner/name). Required scope: release_gate:read.
func (c *Client) GetWatchSignal(ctx context.Context, service, environment, repository string) (*WatchSignals, error) {
	q := url.Values{}
	if service != "" {
		q.Set("service", service)
	}
	if environment != "" {
		q.Set("environment", environment)
	}
	if repository != "" {
		q.Set("repository", repository)
	}
	path := "/api/v1/watch/signal"
	if len(q) > 0 {
		path += "?" + q.Encode()
	}
	var out struct {
		Data WatchSignals `json:"data"`
	}
	if err := c.do(ctx, "GET", path, nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// GetWatch reads V19 Watch: services with their verdict, checks, status pages, page incidents and heartbeats
// (never a heartbeat address or alert destination). Required scope: watch:read.
func (c *Client) GetWatch(ctx context.Context) (map[string]any, error) {
	var out struct {
		Data map[string]any `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/watch", nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// ManageWatch changes V19 Watch as the key's owner (who must be allowed to apply changes). Actions:
// save_service | delete_service | save_check | delete_check | save_heartbeat | rotate_heartbeat | delete_heartbeat | save_status_page | delete_status_page | post_incident | update_incident | mute_service | run_check.
// Fields as in cockpit Watch; save_heartbeat and rotate_heartbeat return the ping address once.
// Required scope: watch:manage.
func (c *Client) ManageWatch(ctx context.Context, action string, fields map[string]any) (map[string]any, error) {
	body := map[string]any{}
	for k, v := range fields {
		body[k] = v
	}
	body["action"] = action
	var out map[string]any
	if err := c.do(ctx, "POST", "/api/v1/watch", body, &out); err != nil {
		return nil, err
	}
	return out, nil
}

// SloEnvironmentHealth is one environment's error budget health, from ListErrorBudgets.
type SloEnvironmentHealth struct {
	Environment    string  `json:"environment"`
	Tier           string  `json:"tier"`
	Target         float64 `json:"target"`
	WindowDays     int     `json:"windowDays"`
	Gate           bool    `json:"gate"`
	Verdict        string  `json:"verdict"`
	DeploysBlocked bool    `json:"deploysBlocked"`
	Services       []struct {
		Service                string   `json:"service"`
		Availability           float64  `json:"availability"`
		RemainingBudgetPercent *float64 `json:"remainingBudgetPercent"`
		BurnRate               *float64 `json:"burnRate"`
		LastHourBurnRate       *float64 `json:"lastHourBurnRate"`
		Verdict                string   `json:"verdict"`
		LastResetAt            *string  `json:"lastResetAt"`
	} `json:"services"`
	Resets []struct {
		Service string `json:"service"`
		ResetAt string `json:"resetAt"`
		Reason  string `json:"reason"`
	} `json:"resets"`
}

// ListErrorBudgets reads every SLO environment's error budget, worst first. Required scope: slo:report.
func (c *Client) ListErrorBudgets(ctx context.Context) ([]SloEnvironmentHealth, error) {
	var out struct {
		Data struct {
			Environments []SloEnvironmentHealth `json:"environments"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/slo", nil, &out); err != nil {
		return nil, err
	}
	return out.Data.Environments, nil
}

// ErrorBudgetReset is the result of ResetErrorBudget.
type ErrorBudgetReset struct {
	Environment    string  `json:"environment"`
	Service        string  `json:"service"`
	ResetAt        string  `json:"resetAt"`
	WasExhausted   bool    `json:"wasExhausted"`
	Verdict        *string `json:"verdict"`
	DeploysBlocked *bool   `json:"deploysBlocked"`
}

// ResetErrorBudget gives a service ("*" for all) a fresh error budget after its cause is fixed. The reason is
// 10 to 500 characters; once a day per service; audited. Required scope: slo:manage with an owner or admin key.
func (c *Client) ResetErrorBudget(ctx context.Context, environment, service, reason string) (*ErrorBudgetReset, error) {
	var out struct {
		Data ErrorBudgetReset `json:"data"`
	}
	body := map[string]string{"service": service, "reason": reason}
	if err := c.do(ctx, "POST", "/api/v1/environments/"+url.PathEscape(environment)+"/slo/reset", body, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// GetDeployment reads a deployment's current status. Required scope: deploy:request.
func (c *Client) GetDeployment(ctx context.Context, id string) (*DeploymentStatus, error) {
	var out struct {
		Data DeploymentStatus `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/deployments/"+url.PathEscape(id), nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// DeploymentOutputs are values a deploy workflow reported, with those of the deployment it promotes from.
type DeploymentOutputs struct {
	ID            string            `json:"id"`
	EnvironmentID string            `json:"environmentId"`
	Outputs       map[string]string `json:"outputs"`
	PromotedFrom  *struct {
		ID            string            `json:"id"`
		EnvironmentID string            `json:"environmentId"`
		Outputs       map[string]string `json:"outputs"`
	} `json:"promotedFrom"`
}

// RecordDeploymentOutputs reports values the deploy workflow produced, while it runs or up to 15 minutes
// after it completes. Values that look like credentials are refused. Required scope: deploy:outputs.
func (c *Client) RecordDeploymentOutputs(ctx context.Context, id string, outputs map[string]string) error {
	return c.do(ctx, "POST", "/api/v1/deployments/"+url.PathEscape(id)+"/outputs", map[string]any{"outputs": outputs}, nil)
}

// GetDeploymentOutputs reads a deployment's outputs and those of the deployment it promotes from.
// Required scope: deploy:outputs.
func (c *Client) GetDeploymentOutputs(ctx context.Context, id string) (*DeploymentOutputs, error) {
	var out struct {
		Data DeploymentOutputs `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/deployments/"+url.PathEscape(id)+"/outputs", nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// DeploymentNote is one append-only note on a deployment.
type DeploymentNote struct {
	ID       string  `json:"id"`
	Kind     string  `json:"kind"`
	Text     string  `json:"text"`
	URL      *string `json:"url"`
	At       string  `json:"at"`
	APIKeyID *string `json:"apiKeyId"`
	UserID   *string `json:"userId"`
}

// DeploymentAnnotations are a deployment's tags and notes.
type DeploymentAnnotations struct {
	ID    string           `json:"id"`
	Tags  []string         `json:"tags"`
	Notes []DeploymentNote `json:"notes"`
}

// DeploymentNoteInput is a note to append. Kind is note, incident, verification or rollback_reason.
type DeploymentNoteInput struct {
	Text string `json:"text"`
	Kind string `json:"kind,omitempty"`
	URL  string `json:"url,omitempty"`
}

// DeploymentAnnotationChange adds or removes tags and appends at most one note.
type DeploymentAnnotationChange struct {
	AddTags    []string             `json:"addTags,omitempty"`
	RemoveTags []string             `json:"removeTags,omitempty"`
	Note       *DeploymentNoteInput `json:"note,omitempty"`
}

// TaggedDeployment is a deployment found by tag.
type TaggedDeployment struct {
	ID                 string   `json:"id"`
	EnvironmentID      string   `json:"environmentId"`
	RepositoryFullName string   `json:"repositoryFullName"`
	SourceRef          *string  `json:"sourceRef"`
	SourceCommitSha    *string  `json:"sourceCommitSha"`
	Status             string   `json:"status"`
	Conclusion         *string  `json:"conclusion"`
	Tags               []string `json:"tags"`
	CreatedAt          string   `json:"createdAt"`
	CompletedAt        *string  `json:"completedAt"`
}

// AnnotateDeployment adds or removes tags and appends a note. Notes are append-only; text that looks like
// a credential is refused. Required scope: deploy:annotate.
func (c *Client) AnnotateDeployment(ctx context.Context, id string, change DeploymentAnnotationChange) (*DeploymentAnnotations, error) {
	return c.AnnotateDeploymentIdempotent(ctx, id, change, "")
}

// AnnotateDeploymentIdempotent is AnnotateDeployment with an Idempotency-Key: a timed-out call sent
// again doesn't add the note twice. An empty key sends none.
func (c *Client) AnnotateDeploymentIdempotent(ctx context.Context, id string, change DeploymentAnnotationChange, idempotencyKey string) (*DeploymentAnnotations, error) {
	var out struct {
		Data DeploymentAnnotations `json:"data"`
	}
	if err := c.doWithHeaders(ctx, "POST", "/api/v1/deployments/"+url.PathEscape(id)+"/annotations", change, &out, idempotencyHeader(idempotencyKey)); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// GetDeploymentAnnotations reads a deployment's tags and notes. Required scope: deploy:annotate.
func (c *Client) GetDeploymentAnnotations(ctx context.Context, id string) (*DeploymentAnnotations, error) {
	var out struct {
		Data DeploymentAnnotations `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/deployments/"+url.PathEscape(id)+"/annotations", nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// FindDeploymentsByTag lists the newest deployments carrying a tag (at most 100). Environment and limit
// are optional (empty, 0). Required scope: deploy:annotate.
func (c *Client) FindDeploymentsByTag(ctx context.Context, tag, environment string, limit int) ([]TaggedDeployment, error) {
	q := url.Values{"tag": {tag}}
	if environment != "" {
		q.Set("environment", environment)
	}
	if limit > 0 {
		q.Set("limit", strconv.Itoa(limit))
	}
	var out struct {
		Data []TaggedDeployment `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/deployments?"+q.Encode(), nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// DeploySlot is a deploy calendar slot as /api/v1/deploy-slots shows it. A deploy in it may start at
// OpensAt (15 minutes before StartsAt).
type DeploySlot struct {
	ID          string  `json:"id"`
	Environment string  `json:"environment"`
	Title       string  `json:"title"`
	Repository  *string `json:"repository"`
	Ref         *string `json:"ref"`
	Note        *string `json:"note"`
	StartsAt    string  `json:"startsAt"`
	EndsAt      string  `json:"endsAt"`
	OpensAt     string  `json:"opensAt"`
	BookedBy    string  `json:"bookedBy"`
	Yours       bool    `json:"yours"`
	OpenNow     bool    `json:"openNow"`
}

// DeploySlotBooking books a slot. StartsAt is "now" (empty means now), "next" (the first clear time in
// 14 days) or an RFC 3339 time; give Minutes (default 30) or EndsAt.
type DeploySlotBooking struct {
	Environment string `json:"environment"`
	Title       string `json:"title"`
	StartsAt    string `json:"startsAt,omitempty"`
	EndsAt      string `json:"endsAt,omitempty"`
	Minutes     int    `json:"minutes,omitempty"`
	Repository  string `json:"repository,omitempty"`
	Ref         string `json:"ref,omitempty"`
	Note        string `json:"note,omitempty"`
}

// DeploySlotsView is where the key's owner stands on one environment, the slots ahead and clear times.
type DeploySlotsView struct {
	Environment struct {
		Slug         string `json:"slug"`
		Name         string `json:"name"`
		SlotRequired bool   `json:"slotRequired"`
	} `json:"environment"`
	Standing struct {
		SlotRequired bool    `json:"slotRequired"`
		MayDeployNow bool    `json:"mayDeployNow"`
		Message      string  `json:"message"`
		YourOpenSlot *string `json:"yourOpenSlot"`
		YourNextSlot *struct {
			ID      string `json:"id"`
			OpensAt string `json:"opensAt"`
		} `json:"yourNextSlot"`
	} `json:"standing"`
	Slots    []DeploySlot `json:"slots"`
	Openings []struct {
		StartsAt string `json:"startsAt"`
		EndsAt   string `json:"endsAt"`
	} `json:"openings"`
	ReadAt string `json:"readAt"`
}

// DeploySlotBooked is the result of BookDeploySlot. Reused is true when an earlier booking with the same
// title on that environment was returned instead of a new one.
type DeploySlotBooked struct {
	Slot     DeploySlot `json:"slot"`
	Verdict  string     `json:"verdict"`
	Warnings []string   `json:"warnings"`
	Reused   bool       `json:"reused"`
}

// DeployLaneRequest asks for a run's turn on an environment that runs one deploy at a time. RunKey names
// the run and must be the same on every retry (a CI run id).
type DeployLaneRequest struct {
	Environment string `json:"environment"`
	RunKey      string `json:"runKey"`
	Repository  string `json:"repository,omitempty"`
	Ref         string `json:"ref,omitempty"`
	Commit      string `json:"commit,omitempty"`
	Rollback    bool   `json:"rollback,omitempty"`
	Result      string `json:"result,omitempty"`
}

// DeployLaneTurn is V19's answer: Status "go" (deploy, then FinishDeployLane) or "wait" (ask again).
type DeployLaneTurn struct {
	Status         string `json:"status"`
	ClaimID        string `json:"claimId"`
	Lane           string `json:"lane"`
	Position       *int   `json:"position"`
	Ahead          int    `json:"ahead"`
	AlreadyHolding bool   `json:"alreadyHolding"`
	Message        string `json:"message"`
	Holder         *struct {
		Actor      string `json:"actor"`
		Repository string `json:"repository"`
		Minutes    int    `json:"minutes"`
	} `json:"holder"`
}

// ClaimDeployLane asks for this run's turn, in the same line as V19 and GitHub deploys. Required
// scope: deploy:lanes.
func (c *Client) ClaimDeployLane(ctx context.Context, in DeployLaneRequest) (*DeployLaneTurn, error) {
	in.Result = ""
	var out struct {
		Data DeployLaneTurn `json:"data"`
	}
	if err := c.do(ctx, "POST", "/api/v1/lanes", in, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// FinishDeployLane says the run is done (result: succeeded, failed, cancelled or ""): its hold ends
// and the next deploy goes. Returns how many places it ended. Required scope: deploy:lanes.
func (c *Client) FinishDeployLane(ctx context.Context, environment, runKey, result string) (int, error) {
	var out struct {
		Data struct {
			Ended int `json:"ended"`
		} `json:"data"`
	}
	if err := c.do(ctx, "POST", "/api/v1/lanes/finished", DeployLaneRequest{Environment: environment, RunKey: runKey, Result: result}, &out); err != nil {
		return 0, err
	}
	return out.Data.Ended, nil
}

// GetDeploySlots reads where this key's owner stands on an environment now, the booked slots in the
// next 7 days and up to three clear times of minutes (0 means 30). Required scope: deploy:slots.
func (c *Client) GetDeploySlots(ctx context.Context, environment string, minutes int) (*DeploySlotsView, error) {
	q := url.Values{"environment": {environment}}
	if minutes > 0 {
		q.Set("minutes", strconv.Itoa(minutes))
	}
	var out struct {
		Data DeploySlotsView `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/deploy-slots?"+q.Encode(), nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// BookDeploySlot books a deploy slot as this key's owner, checked like a person's booking (change
// window, freeze, overlap rule). Required scope: deploy:slots.
func (c *Client) BookDeploySlot(ctx context.Context, in DeploySlotBooking) (*DeploySlotBooked, error) {
	var out struct {
		Data DeploySlotBooked `json:"data"`
	}
	if err := c.do(ctx, "POST", "/api/v1/deploy-slots", in, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// DeploySlotChange is what ChangeDeploySlot may change. Leave a field nil to keep it.
type DeploySlotChange struct {
	Title      *string `json:"title,omitempty"`
	Repository *string `json:"repository,omitempty"`
	Ref        *string `json:"ref,omitempty"`
	Note       *string `json:"note,omitempty"`
	StartsAt   *string `json:"startsAt,omitempty"`
	EndsAt     *string `json:"endsAt,omitempty"`
	Minutes    *int    `json:"minutes,omitempty"`
}

// DeploySlotChanged is the result of ChangeDeploySlot. Verdict is empty when the time didn't change.
type DeploySlotChanged struct {
	Slot     DeploySlot `json:"slot"`
	Changed  []string   `json:"changed"`
	Verdict  string     `json:"verdict"`
	Warnings []string   `json:"warnings"`
}

// DeploySlotEnded is the result of EndDeploySlot.
type DeploySlotEnded struct {
	Slot         DeploySlot `json:"slot"`
	Ended        bool       `json:"ended"`
	FreedMinutes int        `json:"freedMinutes"`
}

// ChangeDeploySlot changes a slot this key's owner booked, in place. A new time is checked like a
// booking; once the slot has started only its end can move. Required scope: deploy:slots.
func (c *Client) ChangeDeploySlot(ctx context.Context, id string, in DeploySlotChange) (*DeploySlotChanged, error) {
	var out struct {
		Data DeploySlotChanged `json:"data"`
	}
	if err := c.do(ctx, "PATCH", "/api/v1/deploy-slots/"+url.PathEscape(id), in, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// EndDeploySlot ends the open slot now, when the deploy is done, and gives the rest of the time back.
// Required scope: deploy:slots.
func (c *Client) EndDeploySlot(ctx context.Context, id string) (*DeploySlotEnded, error) {
	var out struct {
		Data DeploySlotEnded `json:"data"`
	}
	if err := c.do(ctx, "PATCH", "/api/v1/deploy-slots/"+url.PathEscape(id), map[string]string{"end": "now"}, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// CancelDeploySlot cancels a slot this key's owner booked, before it ends. Required scope: deploy:slots.
func (c *Client) CancelDeploySlot(ctx context.Context, id string) error {
	return c.do(ctx, "DELETE", "/api/v1/deploy-slots/"+url.PathEscape(id), nil, nil)
}

// V19ChangeTicket is a V19 change ticket as /api/v1/v19-change-tickets shows it. Deploy under it with
// ChangeTicket set to Key once Standing.MayDeployNow is true.
type V19ChangeTicket struct {
	ID                string   `json:"id"`
	Key               string   `json:"key"`
	Title             string   `json:"title"`
	Environment       string   `json:"environment"`
	State             string   `json:"state"`
	Phase             string   `json:"phase"`
	Risk              string   `json:"risk"`
	RiskReasons       []string `json:"riskReasons"`
	ChangeType        string   `json:"changeType"`
	RequiredApprovals int      `json:"requiredApprovals"`
	Approvals         int      `json:"approvals"`
	WindowStart       string   `json:"windowStart"`
	WindowEnd         string   `json:"windowEnd"`
	Yours             bool     `json:"yours"`
	Standing          struct {
		MayDeployNow bool    `json:"mayDeployNow"`
		WaitingFor   *string `json:"waitingFor"`
		Final        bool    `json:"final"`
		Reason       string  `json:"reason"`
	} `json:"standing"`
	URL string `json:"url"`
}

// V19ChangeTicketRequest raises a ticket. StartsAt is "now" (empty means now), "next" (the first free
// slot in 14 days) or an RFC 3339 time; Minutes defaults to 60.
type V19ChangeTicketRequest struct {
	Environment     string `json:"environment"`
	Title           string `json:"title"`
	StartsAt        string `json:"startsAt,omitempty"`
	Minutes         int    `json:"minutes,omitempty"`
	EndsAt          string `json:"endsAt,omitempty"`
	Summary         string `json:"summary,omitempty"`
	Repository      string `json:"repository,omitempty"`
	Commit          string `json:"commit,omitempty"`
	RollbackPlan    string `json:"rollbackPlan,omitempty"`
	TestPlan        string `json:"testPlan,omitempty"`
	ChangeType      string `json:"changeType,omitempty"`
	StandardChange  string `json:"standardChange,omitempty"`
	EmergencyReason string `json:"emergencyReason,omitempty"`
}

// RaiseChangeTicket raises a V19 change ticket as this key's owner, scored and approved like one raised
// in the apps (the owner can't approve it). The same title again while it is still open returns it
// with reused true. Required scope: change:tickets.
func (c *Client) RaiseChangeTicket(ctx context.Context, in V19ChangeTicketRequest) (*V19ChangeTicket, bool, error) {
	var out struct {
		Data struct {
			Ticket V19ChangeTicket `json:"ticket"`
			Reused bool            `json:"reused"`
		} `json:"data"`
	}
	if err := c.do(ctx, "POST", "/api/v1/v19-change-tickets", in, &out); err != nil {
		return nil, false, err
	}
	return &out.Data.Ticket, out.Data.Reused, nil
}

// GetChangeTicket reads one ticket and its Standing (may a deploy go out under it now). Required scope: change:tickets.
func (c *Client) GetChangeTicket(ctx context.Context, key string) (*V19ChangeTicket, error) {
	var out struct {
		Data struct {
			Ticket V19ChangeTicket `json:"ticket"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/v19-change-tickets?"+url.Values{"key": {key}}.Encode(), nil, &out); err != nil {
		return nil, err
	}
	return &out.Data.Ticket, nil
}

// ListChangeTickets lists this key owner's open tickets on an environment. Required scope: change:tickets.
func (c *Client) ListChangeTickets(ctx context.Context, environment string) ([]V19ChangeTicket, error) {
	var out struct {
		Data struct {
			Tickets []V19ChangeTicket `json:"tickets"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/v19-change-tickets?"+url.Values{"environment": {environment}}.Encode(), nil, &out); err != nil {
		return nil, err
	}
	return out.Data.Tickets, nil
}

// WithdrawChangeTicket withdraws this key owner's own ticket before it closes. Required scope: change:tickets.
func (c *Client) WithdrawChangeTicket(ctx context.Context, key, note string) error {
	q := url.Values{"key": {key}}
	if note != "" {
		q.Set("note", note)
	}
	return c.do(ctx, "DELETE", "/api/v1/v19-change-tickets?"+q.Encode(), nil, nil)
}

// AuditStreamInput creates or updates an audit log stream. Kind is splunk_hec (URL, Token), datadog
// (Site, Token), elastic (URL, API key Token), syslog (URL tls://host:port, CEF, no Token), http (URL, optional bearer Token), or object storage s3, azure_blob or gcs (Config only;
// the cloud trusts V19's OIDC issuer for the returned Subject, so no key is stored).
type AuditStreamInput struct {
	Name         string            `json:"name"`
	Kind         string            `json:"kind"`
	URL          string            `json:"url,omitempty"`
	Site         string            `json:"site,omitempty"`
	Token        string            `json:"token,omitempty"`
	Config       map[string]string `json:"config,omitempty"`
	Enabled      *bool             `json:"enabled,omitempty"`
	BackfillDays *int              `json:"backfillDays,omitempty"`
}

// AuditStream is a stream as listed; its token is never returned.
type AuditStream struct {
	Name                string            `json:"name"`
	Kind                string            `json:"kind"`
	URL                 string            `json:"url"`
	Site                *string           `json:"site"`
	Config              map[string]string `json:"config"`
	Issuer              string            `json:"issuer,omitempty"`
	Subject             string            `json:"subject,omitempty"`
	Label               string            `json:"label"`
	Verification        string            `json:"verification"`
	Enabled             bool              `json:"enabled"`
	HasToken            bool              `json:"hasToken"`
	DeliveredThrough    string            `json:"deliveredThrough"`
	DeliveredCount      int               `json:"deliveredCount"`
	ConsecutiveFailures int               `json:"consecutiveFailures"`
	LastDeliveredAt     *string           `json:"lastDeliveredAt"`
	LastError           *string           `json:"lastError"`
}

// ListAuditStreams lists audit log streams. Required scope: audit:read.
func (c *Client) ListAuditStreams(ctx context.Context) ([]AuditStream, error) {
	var out struct {
		Data []AuditStream `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/audit/streams", nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// SetAuditStream creates or updates a stream. Required scope: audit:streams, on a key owned by an owner or
// admin. Audited.
func (c *Client) SetAuditStream(ctx context.Context, stream AuditStreamInput) error {
	return c.do(ctx, "PUT", "/api/v1/audit/streams", stream, nil)
}

// TestAuditStream sends one labelled test event to a stream now; the delivery cursor does not move.
// Required scope: audit:streams. Audited.
func (c *Client) TestAuditStream(ctx context.Context, name string) error {
	return c.do(ctx, "POST", "/api/v1/audit/streams?action=test&name="+url.QueryEscape(name), nil, nil)
}

// RemoveAuditStream removes a stream. Required scope: audit:streams. Audited.
func (c *Client) RemoveAuditStream(ctx context.Context, name string) error {
	return c.do(ctx, "DELETE", "/api/v1/audit/streams?name="+url.QueryEscape(name), nil, nil)
}

// PrivilegedAccessGrant is one time-limited privileged access grant.
type PrivilegedAccessGrant struct {
	ID               string  `json:"id"`
	UserID           string  `json:"userId"`
	UserLabel        string  `json:"userLabel"`
	Role             string  `json:"role"`
	Reason           string  `json:"reason"`
	Ticket           *string `json:"ticket"`
	Minutes          int     `json:"minutes"`
	Status           string  `json:"status"`
	BreakGlass       bool    `json:"breakGlass"`
	RequestedAt      string  `json:"requestedAt"`
	DecidedByUserID  *string `json:"decidedByUserId"`
	DecidedAt        *string `json:"decidedAt"`
	ActivatedAt      *string `json:"activatedAt"`
	ExpiresAt        *string `json:"expiresAt"`
	EndedAt          *string `json:"endedAt"`
	EndReason        *string `json:"endReason"`
	ReviewedByUserID *string `json:"reviewedByUserId"`
	ReviewedAt       *string `json:"reviewedAt"`
	ReviewNote       *string `json:"reviewNote"`
	NeedsReview      bool    `json:"needsReview"`
}

// ListPrivilegedAccess lists time-limited privileged access grants, newest first. Required scope: audit:read.
func (c *Client) ListPrivilegedAccess(ctx context.Context) ([]PrivilegedAccessGrant, error) {
	var out struct {
		Data struct {
			Grants []PrivilegedAccessGrant `json:"grants"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/privileged-access", nil, &out); err != nil {
		return nil, err
	}
	return out.Data.Grants, nil
}

// AccessReviewCampaign is an access review with its progress.
type AccessReviewCampaign struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Status      string  `json:"status"`
	DueAt       *string `json:"dueAt"`
	CompletedAt *string `json:"completedAt"`
	Digest      *string `json:"digest"`
	Signed      bool    `json:"signed"`
	Scheduled   bool    `json:"scheduled"`
	Progress    struct {
		Total   int `json:"total"`
		Decided int `json:"decided"`
		Keep    int `json:"keep"`
		Revoke  int `json:"revoke"`
		Change  int `json:"change"`
	} `json:"progress"`
}

// AuditLegalHold keeps a date range of audit history from removal while active.
type AuditLegalHold struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Reason      string  `json:"reason"`
	Matter      *string `json:"matter"`
	FromDate    *string `json:"fromDate"`
	ToDate      *string `json:"toDate"`
	CreatedAt   string  `json:"createdAt"`
	ReleasedAt  *string `json:"releasedAt"`
	ReleaseNote *string `json:"releaseNote"`
	Active      bool    `json:"active"`
}

// AuditRetention is the workspace's audit retention policy, legal holds and next run.
type AuditRetention struct {
	Policy struct {
		RetentionDays        *int    `json:"retentionDays"`
		PendingRetentionDays *int    `json:"pendingRetentionDays"`
		PendingEffectiveAt   *string `json:"pendingEffectiveAt"`
		RequireStreamed      bool    `json:"requireStreamed"`
		LastRunAt            *string `json:"lastRunAt"`
		LastRunPurged        int     `json:"lastRunPurged"`
		LastRunStoppedBy     *string `json:"lastRunStoppedBy"`
	} `json:"policy"`
	Holds           []AuditLegalHold `json:"holds"`
	ActiveHoldCount int              `json:"activeHoldCount"`
	Seals           struct {
		Total          int     `json:"total"`
		Purged         int     `json:"purged"`
		OldestKeptFrom *string `json:"oldestKeptFrom"`
	} `json:"seals"`
	Next struct {
		Cutoff    *string `json:"cutoff"`
		Windows   int     `json:"windows"`
		Held      int     `json:"held"`
		StoppedBy string  `json:"stoppedBy"`
	} `json:"next"`
	SigningKeyConfigured bool `json:"signingKeyConfigured"`
}

// GetAuditRetention reads the audit retention policy and legal holds. Read-only. Required scope: audit:read.
func (c *Client) GetAuditRetention(ctx context.Context) (*AuditRetention, error) {
	var out struct {
		Data AuditRetention `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/audit/retention", nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// ListAccessReviews lists access review campaigns. Required scope: audit:read.
func (c *Client) ListAccessReviews(ctx context.Context) ([]AccessReviewCampaign, error) {
	var out struct {
		Data struct {
			Campaigns []AccessReviewCampaign `json:"campaigns"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/access-reviews", nil, &out); err != nil {
		return nil, err
	}
	return out.Data.Campaigns, nil
}

// AccessReviewSchedule is the workspace's recurring access review schedule.
type AccessReviewSchedule struct {
	Enabled        bool    `json:"enabled"`
	Cadence        string  `json:"cadence"` // monthly | quarterly | semiannual | annual
	DueDays        int     `json:"dueDays"`
	UnusedDays     int     `json:"unusedDays"`
	NextRunAt      *string `json:"nextRunAt"`
	LastRunAt      *string `json:"lastRunAt"`
	LastStatus     *string `json:"lastStatus"` // opened | skipped_open_review | failed
	LastCampaignID *string `json:"lastCampaignId"`
	UpdatedAt      string  `json:"updatedAt"`
}

// GetAccessReviewSchedule reads the recurring access review schedule (nil when none was ever set).
// Required scope: audit:read.
func (c *Client) GetAccessReviewSchedule(ctx context.Context) (*AccessReviewSchedule, error) {
	var out struct {
		Data struct {
			Schedule *AccessReviewSchedule `json:"schedule"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/access-reviews", nil, &out); err != nil {
		return nil, err
	}
	return out.Data.Schedule, nil
}

// GetAccessReviewCertification returns a completed review's signed certification report as raw JSON, so
// the digest can be recomputed and the RS256 signature verified at <issuer>/jwks. Required scope: audit:read.
func (c *Client) GetAccessReviewCertification(ctx context.Context, id string) (json.RawMessage, error) {
	var out struct {
		Data json.RawMessage `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/access-reviews?id="+url.QueryEscape(id), nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// ListEvidenceSchedules returns scheduled regulator evidence packs and recent deliveries as raw JSON
// ({ schedules, deliveries, destinations }). Required scope: audit:read. Read-only.
func (c *Client) ListEvidenceSchedules(ctx context.Context) (json.RawMessage, error) {
	var out struct {
		Data json.RawMessage `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/compliance/evidence-schedules", nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// GetEvidenceDelivery returns one delivered pack with V19's RS256 signature over its digest (audience
// v19:evidence-delivery, verify at <issuer>/jwks) as raw JSON. Required scope: audit:read.
func (c *Client) GetEvidenceDelivery(ctx context.Context, deliveryID string) (json.RawMessage, error) {
	var out struct {
		Data json.RawMessage `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/compliance/evidence-schedules?deliveryId="+url.QueryEscape(deliveryID), nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// GetUsage reads AI usage for FinOps tools. view is "records" (50 calls per page, newest first; page with
// offset in steps of 50) or "analytics" (the month's totals by day and by model or provider). month is
// YYYY-MM; empty means the current month. No prompts, people or provider costs. Required scope: usage:read.
func (c *Client) GetUsage(ctx context.Context, view, month string, offset int) (json.RawMessage, error) {
	q := url.Values{}
	if view != "" {
		q.Set("view", view)
	}
	if month != "" {
		q.Set("month", month)
	}
	if offset > 0 {
		q.Set("offset", strconv.Itoa(offset))
	}
	var out struct {
		Data json.RawMessage `json:"data"`
	}
	path := "/api/v1/usage"
	if len(q) > 0 {
		path += "?" + q.Encode()
	}
	if err := c.do(ctx, "GET", path, nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// CertificateInput adds or refreshes a certificate: a public PEM chain, or a Host (and Port) V19 checks
// daily. Private keys are refused.
type CertificateInput struct {
	Name        string  `json:"name"`
	PEM         string  `json:"pem,omitempty"`
	Host        string  `json:"host,omitempty"`
	Port        int     `json:"port,omitempty"`
	Environment *string `json:"environment,omitempty"`
	WarnDays    int     `json:"warnDays,omitempty"`
}

// Certificate is a tracked certificate with its expiry level (ok, expiring, expired).
type Certificate struct {
	Name           string   `json:"name"`
	Source         string   `json:"source"`
	Host           *string  `json:"host"`
	Port           *int     `json:"port"`
	Environment    *string  `json:"environment"`
	WarnDays       int      `json:"warnDays"`
	Subject        string   `json:"subject"`
	Issuer         string   `json:"issuer"`
	SANs           []string `json:"sans"`
	Fingerprint256 string   `json:"fingerprint256"`
	NotAfter       string   `json:"notAfter"`
	ChainComplete  bool     `json:"chainComplete"`
	Trusted        *bool    `json:"trusted"`
	Level          string   `json:"level"`
	DaysLeft       int      `json:"daysLeft"`
	LastError      *string  `json:"lastError"`
}

// ListCertificates lists tracked certificates, soonest expiry first; environment may be empty.
// Required scope: cert:read.
func (c *Client) ListCertificates(ctx context.Context, environment string) ([]Certificate, error) {
	path := "/api/v1/certificates"
	if environment != "" {
		path += "?environment=" + url.QueryEscape(environment)
	}
	var out struct {
		Data []Certificate `json:"data"`
	}
	if err := c.do(ctx, "GET", path, nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// SetCertificate adds or refreshes a certificate. Required scope: cert:manage, on a key owned by an owner or
// admin. Audited.
func (c *Client) SetCertificate(ctx context.Context, cert CertificateInput) (*Certificate, error) {
	var out struct {
		Data Certificate `json:"data"`
	}
	if err := c.do(ctx, "PUT", "/api/v1/certificates", cert, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// ArchiveCertificate archives a certificate. Required scope: cert:manage. Audited.
func (c *Client) ArchiveCertificate(ctx context.Context, name string) error {
	return c.do(ctx, "DELETE", "/api/v1/certificates?name="+url.QueryEscape(name), nil, nil)
}

// RunbookRunRequest asks to run an executable runbook in one environment.
type RunbookRunRequest struct {
	Key          string `json:"key"`
	Environment  string `json:"environment"`
	Reason       string `json:"reason"`
	ChangeTicket string `json:"changeTicket,omitempty"`
	Source       string `json:"source,omitempty"` // what asked, e.g. "pagerduty:INC-42"; audited
}

// RunbookRunStarted is the run a request created.
type RunbookRunStarted struct {
	ID                string `json:"id"`
	Status            string `json:"status"`
	RequiredApprovals int    `json:"requiredApprovals"`
}

// RunbookRun is one runbook run and its state.
type RunbookRun struct {
	ID                string  `json:"id"`
	RunbookKey        string  `json:"runbookKey"`
	RunbookTitle      string  `json:"runbookTitle"`
	Environment       string  `json:"environment"`
	Reason            string  `json:"reason"`
	RequestedBy       string  `json:"requestedBy"`
	RequiredApprovals int     `json:"requiredApprovals"`
	Approvals         int     `json:"approvals"`
	Status            string  `json:"status"`
	Conclusion        *string `json:"conclusion"`
	WorkflowURL       *string `json:"workflowUrl"`
	CreatedAt         string  `json:"createdAt"`
	ExpiresAt         string  `json:"expiresAt"`
}

// RequestRunbookRun asks to run an executable runbook from an alert, ITSM or a script, as the key's
// owner. Every runbook gate applies and the run always waits for at least one approval from someone
// other than the key's owner. Required scope: runbook:request.
func (c *Client) RequestRunbookRun(ctx context.Context, req RunbookRunRequest) (*RunbookRunStarted, error) {
	var out struct {
		Data RunbookRunStarted `json:"data"`
	}
	if err := c.do(ctx, "POST", "/api/v1/runbooks/runs", req, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// RequestRunbookRunIdempotent is RequestRunbookRun with an Idempotency-Key (for example the
// alert's id): a retried webhook returns the first answer instead of asking for a second run.
func (c *Client) RequestRunbookRunIdempotent(ctx context.Context, req RunbookRunRequest, idempotencyKey string) (*RunbookRunStarted, error) {
	var out struct {
		Data RunbookRunStarted `json:"data"`
	}
	if err := c.doWithHeaders(ctx, "POST", "/api/v1/runbooks/runs", req, &out, map[string]string{"Idempotency-Key": idempotencyKey}); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// ListRunbookRuns lists the latest 50 runbook runs. Required scope: runbook:request.
func (c *Client) ListRunbookRuns(ctx context.Context) ([]RunbookRun, error) {
	var out struct {
		Data []RunbookRun `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/runbooks/runs", nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// DeploymentBadge is a public status badge for one repository and environment.
type DeploymentBadge struct {
	Repository  string `json:"repository"`
	Environment string `json:"environment"`
	Label       string `json:"label"`
	URL         string `json:"url"`
	Markdown    string `json:"markdown"`
	CreatedAt   string `json:"createdAt"`
}

// BadgeInput publishes or relabels a badge; Rotate issues a new URL and stops the old one.
type BadgeInput struct {
	Repository  string `json:"repository"`
	Environment string `json:"environment"`
	Label       string `json:"label,omitempty"`
	Rotate      bool   `json:"rotate,omitempty"`
}

// ListBadges lists active deployment status badges. Required scope: badge:manage.
func (c *Client) ListBadges(ctx context.Context) ([]DeploymentBadge, error) {
	var out struct {
		Data []DeploymentBadge `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/badges", nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// SetBadge publishes a public status badge (version and result only) and returns its URL and README
// markdown. Required scope: badge:manage on an owner or admin key. Audited.
func (c *Client) SetBadge(ctx context.Context, badge BadgeInput) (*DeploymentBadge, error) {
	var out struct {
		Data DeploymentBadge `json:"data"`
	}
	if err := c.do(ctx, "PUT", "/api/v1/badges", badge, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// RevokeBadge revokes a badge; its URL stops working. Required scope: badge:manage. Audited.
func (c *Client) RevokeBadge(ctx context.Context, repository, environment string) error {
	q := url.Values{"repository": {repository}, "environment": {environment}}
	return c.do(ctx, "DELETE", "/api/v1/badges?"+q.Encode(), nil, nil)
}

// ConfigContract states what a change target's content must look like.
type ConfigContract struct {
	Target           string   `json:"target"`
	Format           string   `json:"format"` // json | lines | text
	MaxBytes         *int     `json:"maxBytes,omitempty"`
	MaxEntries       *int     `json:"maxEntries,omitempty"`
	FieldCount       *int     `json:"fieldCount,omitempty"`
	FieldDelimiter   string   `json:"fieldDelimiter,omitempty"`
	RequiredKeys     []string `json:"requiredKeys,omitempty"`
	MaxGrowthPercent *int     `json:"maxGrowthPercent,omitempty"`
}

// ListConfigContracts lists config contracts. Required scope: change:submit.
func (c *Client) ListConfigContracts(ctx context.Context) ([]ConfigContract, error) {
	var out struct {
		Data []ConfigContract `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/config-contracts", nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// SetConfigContract creates or replaces a target's contract. A change to that target must then send its
// content and is blocked with contract_violation when the content breaks it. Required scope:
// change:contracts, on a key owned by an owner or admin. Audited.
func (c *Client) SetConfigContract(ctx context.Context, contract ConfigContract) error {
	return c.do(ctx, "PUT", "/api/v1/config-contracts", contract, nil)
}

// RemoveConfigContract removes a contract. Required scope: change:contracts. Audited.
func (c *Client) RemoveConfigContract(ctx context.Context, target string) error {
	return c.do(ctx, "DELETE", "/api/v1/config-contracts?target="+url.QueryEscape(target), nil, nil)
}

// SubmitChange submits a change via /api/v1/changes. Required scope: change:submit.
// Apply the change only when Decision is "allowed".
func (c *Client) SubmitChange(ctx context.Context, in SubmitChangeInput) (*SubmitChangeResponse, error) {
	var out SubmitChangeResponse
	if err := c.do(ctx, "POST", "/api/v1/changes", in, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// SubmitChangeIdempotent is SubmitChange with a run-stable Idempotency-Key: a retry returns
// the first answer instead of filing the change twice.
func (c *Client) SubmitChangeIdempotent(ctx context.Context, in SubmitChangeInput, idempotencyKey string) (*SubmitChangeResponse, error) {
	var out SubmitChangeResponse
	if err := c.doWithHeaders(ctx, "POST", "/api/v1/changes", in, &out, map[string]string{"Idempotency-Key": idempotencyKey}); err != nil {
		return nil, err
	}
	return &out, nil
}

// ChangeHealthSignals compares health now with before the change; a regression halts it.
type ChangeHealthSignals struct {
	P95LatencyNowMs    float64 `json:"p95LatencyNowMs"`
	P95LatencyBeforeMs float64 `json:"p95LatencyBeforeMs"`
	ErrorRateNow       float64 `json:"errorRateNow"`
	ErrorRateBefore    float64 `json:"errorRateBefore"`
	SaturationNow      float64 `json:"saturationNow"`
	SaturationBefore   float64 `json:"saturationBefore"`
	MinutesSinceDeploy float64 `json:"minutesSinceDeploy"`
	AnomalyDetected    bool    `json:"anomalyDetected"`
}

// ChangeOutcomeResponse is the change's status after an outcome is recorded.
type ChangeOutcomeResponse struct {
	OK   bool `json:"ok"`
	Data struct {
		ID           string `json:"id"`
		Status       string `json:"status"`
		Verification *struct {
			Verdict string   `json:"verdict"`
			Reasons []string `json:"reasons"`
		} `json:"verification,omitempty"`
		// Repeated is true when this outcome was already recorded; nothing changed.
		Repeated bool `json:"repeated,omitempty"`
	} `json:"data"`
}

// RecordChangeOutcome reports applied, failed or rolled_back via /api/v1/changes/{id}/outcome.
// Required scope: change:submit. Pass nil signals when you have none.
func (c *Client) RecordChangeOutcome(ctx context.Context, id, outcome string, signals *ChangeHealthSignals) (*ChangeOutcomeResponse, error) {
	body := map[string]any{"outcome": outcome}
	if signals != nil {
		body["signals"] = signals
	}
	var out ChangeOutcomeResponse
	if err := c.do(ctx, "POST", "/api/v1/changes/"+url.PathEscape(id)+"/outcome", body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ObservedChangesInput delivers native audit-log records for bypass detection.
type ObservedChangesInput struct {
	Provider string `json:"provider"` // aws_cloudtrail, azure_activity, gcp_audit, kubernetes_audit, launchdarkly_audit, cloudflare_audit, github_audit
	Records  []any  `json:"records"`
	Cluster  string `json:"cluster,omitempty"` // kubernetes_audit only
}

// ObservedChangesResponse summarizes what V19 matched.
type ObservedChangesResponse struct {
	OK   bool `json:"ok"`
	Data struct {
		Received       int      `json:"received"`
		Changes        int      `json:"changes"`
		Ignored        int      `json:"ignored"`
		Unwatched      int      `json:"unwatched"`
		Duplicates     int      `json:"duplicates"`
		Explained      int      `json:"explained"`
		Unexplained    int      `json:"unexplained"`
		UnexplainedIDs []string `json:"unexplainedIds"`
	} `json:"data"`
}

// ReportObservedChanges delivers audit-log records via /api/v1/changes/observed. Required scope: change:observe.
func (c *Client) ReportObservedChanges(ctx context.Context, in ObservedChangesInput) (*ObservedChangesResponse, error) {
	var out ObservedChangesResponse
	if err := c.do(ctx, "POST", "/api/v1/changes/observed", in, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// FreezeDeployments stops deployments now via /api/v1/environments/freeze. Required scope: freeze:start.
// It only starts a freeze; ending one early stays with workspace owners and admins.
func (c *Client) FreezeDeployments(ctx context.Context, in FreezeDeploymentsInput) (*FreezeDeploymentsResponse, error) {
	var out FreezeDeploymentsResponse
	if err := c.do(ctx, "POST", "/api/v1/environments/freeze", in, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ReportCheckResult posts one deployment check run to /api/v1/checks/results. Required scope: checks:report.
func (c *Client) ReportCheckResult(ctx context.Context, in CheckResultInput) (*CheckResultResponse, error) {
	var out CheckResultResponse
	if err := c.do(ctx, "POST", "/api/v1/checks/results", in, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) PipelineRun(ctx context.Context, runID string) (*PipelineRunResponse, error) {
	var out PipelineRunResponse
	path := "/api/v1/pipelines/runs/" + runID
	if err := c.do(ctx, "GET", path, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// DecideApproval votes on a pipeline run currently paused at an
// awaiting_approval stage. Pipeline gates default to
// requiredApprovers=2 — a single call records ONE vote. The response's
// IsTerminal is true only when this call tipped the projected quorum.
//
// Required scope: pipeline:trigger.
func (c *Client) DecideApproval(ctx context.Context, runID string, in DecideApprovalInput) (*DecideApprovalResponse, error) {
	body := map[string]any{"decision": in.Decision}
	if in.Reason != "" {
		body["reason"] = in.Reason
	}
	if in.ApproverUserID != "" {
		body["approverUserId"] = in.ApproverUserID
	}
	var out DecideApprovalResponse
	path := "/api/v1/pipelines/runs/" + runID + "/decide"
	if err := c.do(ctx, "POST", path, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) StartCodingRun(ctx context.Context, in StartCodingRunInput) (*StartRunResponse, error) {
	body := map[string]any{
		"pipelineId":  "ai_coding",
		"instruction": in.Instruction,
		"repoRef":     in.RepoRef,
	}
	if in.BranchHint != "" {
		body["branchHint"] = in.BranchHint
	}
	if len(in.Metadata) > 0 {
		body["metadata"] = in.Metadata
	}
	var out StartRunResponse
	if err := c.do(ctx, "POST", "/api/v1/pipelines/runs", body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ===================== Agent governance gateway (A10) =====================

// AgentActionInput describes one action an AI agent wants to take.
type AgentActionInput struct {
	ActionKind  string `json:"actionKind"`
	Environment string `json:"environment,omitempty"`
	Target      string `json:"target"`
	Summary     string `json:"summary"`
	AgentName   string `json:"agentName,omitempty"`
	// ChangedFiles lists touched paths; sensitive or wide changes always need approval.
	ChangedFiles []string `json:"changedFiles,omitempty"`
	// Model and Tools are optional change-passport facts; they never change what is approved.
	Model string   `json:"model,omitempty"`
	Tools []string `json:"tools,omitempty"`
}

// AgentPolicyResponse is returned by CheckAgentAction.
type AgentPolicyResponse struct {
	OK     bool   `json:"ok"`
	Error  string `json:"error,omitempty"`
	Policy *struct {
		Decision  string   `json:"decision"`
		RiskLevel string   `json:"riskLevel"`
		Reasons   []string `json:"reasons"`
	} `json:"policy,omitempty"`
}

// AgentRequestResponse is returned by the request, get and outcome calls.
type AgentRequestResponse struct {
	OK      bool   `json:"ok"`
	Error   string `json:"error,omitempty"`
	Request *struct {
		ID             string  `json:"id"`
		Status         string  `json:"status"`
		MayProceed     bool    `json:"mayProceed"`
		Reason         string  `json:"reason"`
		PolicyDecision string  `json:"policyDecision"`
		RiskLevel      string  `json:"riskLevel"`
		ActionDigest   string  `json:"actionDigest"`
		ExpiresAt      string  `json:"expiresAt"`
		Outcome        *string `json:"outcome"`
	} `json:"request,omitempty"`
}

// CheckAgentAction — POST /api/v1/governance/check. Stores nothing. Scope: governance:read.
func (c *Client) CheckAgentAction(ctx context.Context, in AgentActionInput) (*AgentPolicyResponse, error) {
	var out AgentPolicyResponse
	if err := c.do(ctx, "POST", "/api/v1/governance/check", in, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// RequestAgentApproval — POST /api/v1/governance/requests. Scope: governance:request.
func (c *Client) RequestAgentApproval(ctx context.Context, in AgentActionInput) (*AgentRequestResponse, error) {
	var out AgentRequestResponse
	if err := c.do(ctx, "POST", "/api/v1/governance/requests", in, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetAgentApproval — GET /api/v1/governance/requests/{id}. Proceed only when MayProceed. Scope: governance:read.
func (c *Client) GetAgentApproval(ctx context.Context, id string) (*AgentRequestResponse, error) {
	var out AgentRequestResponse
	if err := c.do(ctx, "GET", "/api/v1/governance/requests/"+url.PathEscape(id), nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// RecordAgentOutcome — POST /api/v1/governance/requests/{id}/outcome. outcome: succeeded|failed|abandoned.
func (c *Client) RecordAgentOutcome(ctx context.Context, id, outcome, detail string) (*AgentRequestResponse, error) {
	body := map[string]any{"outcome": outcome}
	if detail != "" {
		body["detail"] = detail
	}
	var out AgentRequestResponse
	if err := c.do(ctx, "POST", "/api/v1/governance/requests/"+url.PathEscape(id)+"/outcome", body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// EmergencyChangeResponse — the emergency change V19 recorded, and any misuse flags.
type EmergencyChangeResponse struct {
	OK        bool     `json:"ok"`
	ID        string   `json:"id"`
	Duplicate bool     `json:"duplicate"`
	Flags     []string `json:"flags"`
}

// ReportEmergencyChange — POST /api/v1/governance/emergency-changes. Reports a release let through under the
// outage fallback rule while V19 could not be reached (the record scripts/v19-gate/gate.sh writes). Scope: governance:request.
func (c *Client) ReportEmergencyChange(ctx context.Context, report map[string]any) (*EmergencyChangeResponse, error) {
	var out EmergencyChangeResponse
	if err := c.do(ctx, "POST", "/api/v1/governance/emergency-changes", report, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// AgentCredentials is one short-lived OpenID Connect token for an approved agent action.
type AgentCredentials struct {
	Token       string `json:"token"`
	ExpiresAt   string `json:"expiresAt"`
	Subject     string `json:"subject"`
	Audience    string `json:"audience"`
	Issuer      string `json:"issuer"`
	Environment string `json:"environment"`
}

// AgentCredentialsResponse is returned by GetAgentCredentials.
type AgentCredentialsResponse struct {
	OK    bool              `json:"ok"`
	Data  *AgentCredentials `json:"data,omitempty"`
	Error string            `json:"error,omitempty"`
}

// GetAgentCredentials gets ONE short-lived OpenID Connect token (subject org:<workspace>:env:<slug>:agent)
// for a person-approved deploy, infra_change, data_migration or run_command in a named environment, via
// /api/v1/governance/requests/{id}/credentials. An empty audience means sts.amazonaws.com. Scope: governance:request.
func (c *Client) GetAgentCredentials(ctx context.Context, id, audience string) (*AgentCredentialsResponse, error) {
	body := map[string]any{}
	if audience != "" {
		body["audience"] = audience
	}
	var out AgentCredentialsResponse
	if err := c.do(ctx, "POST", "/api/v1/governance/requests/"+url.PathEscape(id)+"/credentials", body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ============================ V19 Hosting ============================

// HostingFolderDeployment is one folder deployment made with DeployHostingFolder (`vxl host deploy`).
type HostingFolderDeployment struct {
	ID         string  `json:"id"`
	AppID      string  `json:"appId"`
	AppSlug    string  `json:"appSlug"`
	Slot       string  `json:"slot"`
	Status     string  `json:"status"` // pending | building | pulling | starting | healthy | failed | removed
	Reason     *string `json:"reason"`
	URL        *string `json:"url"`
	SHA256     string  `json:"sha256"`
	Label      string  `json:"label"`
	CreatedAt  string  `json:"createdAt"`
	FinishedAt *string `json:"finishedAt"`
	RemovedAt  *string `json:"removedAt"`
}

// HostingDeploymentLog is one log line of a folder deployment.
type HostingDeploymentLog struct {
	ID     string `json:"id"`
	Stream string `json:"stream"`
	Text   string `json:"text"`
	At     string `json:"at"`
}

// DeployHostingFolder deploys a folder (a gzip'd tar without a top folder, at most 50 MB) to the app's preview
// server at its own HTTPS address. Production still goes through Git and the deploy gates. Scope: deploy:request.
func (c *Client) DeployHostingFolder(ctx context.Context, app string, archive []byte, message string) (*HostingFolderDeployment, error) {
	return c.DeployHostingFolderIdempotent(ctx, app, archive, message, "")
}

// DeployHostingFolderIdempotent is DeployHostingFolder with an Idempotency-Key (8–200 characters, for example
// the CI run id): a retried upload of the same folder returns the first deployment instead of building it twice.
func (c *Client) DeployHostingFolderIdempotent(ctx context.Context, app string, archive []byte, message string, idempotencyKey string) (*HostingFolderDeployment, error) {
	headers := map[string]string{"Content-Type": "application/gzip"}
	if idempotencyKey != "" {
		headers["Idempotency-Key"] = idempotencyKey
	}
	if message != "" {
		if len(message) > 120 {
			message = message[:120]
		}
		headers["X-V19-Message"] = message
	}
	var out struct {
		Data HostingFolderDeployment `json:"data"`
	}
	if err := c.doRaw(ctx, "POST", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/deployments", archive, &out, headers); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// GetHostingDeployment returns one folder deployment and its log lines after `after` (a log line id, or "").
// Scope: deploy:request.
func (c *Client) GetHostingDeployment(ctx context.Context, id string, after string) (*HostingFolderDeployment, []HostingDeploymentLog, error) {
	path := "/api/v1/hosting/deployments/" + url.PathEscape(id)
	if after != "" {
		path += "?after=" + url.QueryEscape(after)
	}
	var out struct {
		Data struct {
			Deployment HostingFolderDeployment `json:"deployment"`
			Logs       []HostingDeploymentLog  `json:"logs"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", path, nil, &out); err != nil {
		return nil, nil, err
	}
	return &out.Data.Deployment, out.Data.Logs, nil
}

// ============================ internal HTTP ============================

// HostingCanaryVersion is one version's requests, server errors and p95 during a gradual rollout.
type HostingCanaryVersion struct {
	Requests  int      `json:"requests"`
	Errors    int      `json:"errors"`
	ErrorRate *float64 `json:"errorRate"`
	P95Ms     *int     `json:"p95Ms"`
}

// HostingCanaryEnvironment is one environment of an app: its gradual-rollout setting and the release rolling
// out there now (nil when none). Steps empty means all traffic at once; StepMinutes nil means moved on by hand.
type HostingCanaryEnvironment struct {
	Environment struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Slug string `json:"slug"`
	} `json:"environment"`
	GradualRollout struct {
		Steps        []int `json:"steps"`
		StepMinutes  *int  `json:"stepMinutes"`
		AutoRollback bool  `json:"autoRollback"`
	} `json:"gradualRollout"`
	Canary *struct {
		RolloutID  string  `json:"rolloutId"`
		CommitSha  string  `json:"commitSha"`
		Percent    int     `json:"percent"`
		Step       int     `json:"step"`
		Steps      []int   `json:"steps"`
		StepEndsAt *string `json:"stepEndsAt"`
		CheckedAt  string  `json:"checkedAt"`
		Summary    struct {
			Canary      HostingCanaryVersion `json:"canary"`
			Stable      HostingCanaryVersion `json:"stable"`
			Minutes     int                  `json:"minutes"`
			ServedShare *float64             `json:"servedShare"`
		} `json:"summary"`
	} `json:"canary"`
}

// GetHostingCanary returns each environment of an app (slug or id) with its gradual-rollout setting and running
// release. Scope: deploy:request.
func (c *Client) GetHostingCanary(ctx context.Context, app string) ([]HostingCanaryEnvironment, error) {
	var out struct {
		Data struct {
			Environments []HostingCanaryEnvironment `json:"environments"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/canary", nil, &out); err != nil {
		return nil, err
	}
	return out.Data.Environments, nil
}

// HostingCanaryResult is the outcome of ActOnHostingCanary: state is running, promoted or rolled_back.
type HostingCanaryResult struct {
	RolloutID string `json:"rolloutId"`
	State     string `json:"state"`
	Percent   int    `json:"percent"`
}

// ActOnHostingCanary moves an environment's running gradual rollout on ("advance"), gives it all traffic
// ("promote") or rolls it back ("rollback"). Audited. Scope: deploy:request (explicit).
func (c *Client) ActOnHostingCanary(ctx context.Context, app, environment, action string) (*HostingCanaryResult, error) {
	var out struct {
		Data HostingCanaryResult `json:"data"`
	}
	body := map[string]string{"environment": environment, "action": action}
	if err := c.do(ctx, "POST", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/canary", body, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// HostingEnvironmentSummary is one environment of a hosted app: its address and the release live there (nil when none).
type HostingEnvironmentSummary struct {
	ID      string   `json:"id"`
	Slug    string   `json:"slug"`
	Name    string   `json:"name"`
	URL     *string  `json:"url"`
	Domains []string `json:"domains"`
	Live    *struct {
		ReleaseID string  `json:"releaseId"`
		CommitSha string  `json:"commitSha"`
		Since     *string `json:"since"`
	} `json:"live"`
}

// HostingAppSummary is one hosted app with its environments (ListHostingApps).
type HostingAppSummary struct {
	ID           string                      `json:"id"`
	Slug         string                      `json:"slug"`
	Name         string                      `json:"name"`
	Repository   string                      `json:"repository"`
	Environments []HostingEnvironmentSummary `json:"environments"`
}

// ListHostingApps returns every hosted app with its environments, their address and the release live in each.
// Scope: hosting:read.
func (c *Client) ListHostingApps(ctx context.Context) ([]HostingAppSummary, error) {
	var out struct {
		Data struct {
			Apps []HostingAppSummary `json:"apps"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/hosting/apps", nil, &out); err != nil {
		return nil, err
	}
	return out.Data.Apps, nil
}

// HostingReleaseHealth is a release's health next to the release before it (Verdict, a short Pill to flag, a Sentence).
type HostingReleaseHealth struct {
	Verdict  string  `json:"verdict"`
	Pill     *string `json:"pill"`
	Sentence string  `json:"sentence"`
}

// HostingRelease is one release of an app. State is live, rolling_out, building, failed, replaced, removed or cancelled.
// StartedBy is a name, never an email address.
type HostingRelease struct {
	ID          string `json:"id"`
	Environment *struct {
		ID   string `json:"id"`
		Slug string `json:"slug"`
		Name string `json:"name"`
	} `json:"environment"`
	State         string                `json:"state"`
	Status        string                `json:"status"`
	CommitSha     string                `json:"commitSha"`
	CommitTitle   *string               `json:"commitTitle"`
	Branch        *string               `json:"branch"`
	StartedBy     *string               `json:"startedBy"`
	Rollback      bool                  `json:"rollback"`
	CanaryPercent *int                  `json:"canaryPercent"`
	CreatedAt     string                `json:"createdAt"`
	FinishedAt    *string               `json:"finishedAt"`
	Reason        *string               `json:"reason"`
	Health        *HostingReleaseHealth `json:"health"`
}

// ListHostingReleases returns an app's releases, newest first, in one environment (slug or id) or all ("").
// limit 1-50; 0 means 20. Scope: hosting:read.
func (c *Client) ListHostingReleases(ctx context.Context, app, environment string, limit int) ([]HostingRelease, error) {
	q := url.Values{}
	if environment != "" {
		q.Set("environment", environment)
	}
	if limit > 0 {
		q.Set("limit", strconv.Itoa(limit))
	}
	path := "/api/v1/hosting/apps/" + url.PathEscape(app) + "/releases"
	if len(q) > 0 {
		path += "?" + q.Encode()
	}
	var out struct {
		Data struct {
			Releases []HostingRelease `json:"releases"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", path, nil, &out); err != nil {
		return nil, err
	}
	return out.Data.Releases, nil
}

// HostingReleaseDetail is one release in full (GetHostingRelease). Changes and Failure are left as raw JSON maps:
// Changes.verdict "not_known" means GitHub couldn't be asked, never that nothing changed.
type HostingReleaseDetail struct {
	HostingRelease
	URL     *string        `json:"url"`
	Changes map[string]any `json:"changes"`
	Failure *struct {
		Title    string  `json:"title"`
		Detail   string  `json:"detail"`
		Evidence *string `json:"evidence"`
	} `json:"failure"`
}

// GetHostingRelease returns one release: state, address, health, what changed since the release before (from
// GitHub) and why it failed. Scope: hosting:read.
func (c *Client) GetHostingRelease(ctx context.Context, app, releaseID string) (*HostingReleaseDetail, error) {
	var out struct {
		Data struct {
			Release HostingReleaseDetail `json:"release"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/releases/"+url.PathEscape(releaseID), nil, &out); err != nil {
		return nil, err
	}
	return &out.Data.Release, nil
}

// HostingLogQuery selects log lines: Kind "runtime" (default) or "requests"; Level error|warn (runtime);
// Status 5xx|4xx|slow (requests); After is the previous page's Cursor, to follow new lines.
type HostingLogQuery struct {
	Kind        string
	Environment string
	Level       string
	Status      string
	Find        string
	After       string
	Lines       int
}

// HostingLogLine is one runtime line (Level, Text, Copy) or one request (Method, Path, Status, Ms, Bytes, Kind).
type HostingLogLine struct {
	ID          string `json:"id"`
	At          string `json:"at"`
	Environment string `json:"environment"`
	Level       string `json:"level,omitempty"`
	Text        string `json:"text,omitempty"`
	Copy        int    `json:"copy,omitempty"`
	Method      string `json:"method,omitempty"`
	Path        string `json:"path,omitempty"`
	Status      int    `json:"status,omitempty"`
	Ms          int    `json:"ms,omitempty"`
	Bytes       int    `json:"bytes,omitempty"`
	Kind        string `json:"kind,omitempty"`
}

// HostingLogPage is lines oldest first; pass Cursor as the next query's After. More means there were more lines.
type HostingLogPage struct {
	Kind   string           `json:"kind"`
	Lines  []HostingLogLine `json:"lines"`
	Cursor *string          `json:"cursor"`
	More   bool             `json:"more"`
}

// ReadHostingLogs returns an app's runtime output or logged requests, oldest first. Scope: hosting:read.
func (c *Client) ReadHostingLogs(ctx context.Context, app string, query HostingLogQuery) (*HostingLogPage, error) {
	kind := query.Kind
	if kind == "" {
		kind = "runtime"
	}
	q := url.Values{"kind": {kind}}
	for key, v := range map[string]string{"environment": query.Environment, "level": query.Level, "status": query.Status, "find": query.Find, "after": query.After} {
		if v != "" {
			q.Set(key, v)
		}
	}
	if query.Lines > 0 {
		q.Set("lines", strconv.Itoa(query.Lines))
	}
	var out struct {
		Data HostingLogPage `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/logs?"+q.Encode(), nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// HostingEnvCell is one variable in one environment. Value is nil for a V19 secret (never sent).
type HostingEnvCell struct {
	Source string  `json:"source"`
	Secret bool    `json:"secret"`
	Value  *string `json:"value"`
}

// HostingEnvVariables is what each environment of an app starts with; Values is keyed by environment id (nil = not set there).
type HostingEnvVariables struct {
	App struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Slug string `json:"slug"`
	} `json:"app"`
	Environments []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Slug string `json:"slug"`
		Tier string `json:"tier"`
	} `json:"environments"`
	Variables []struct {
		Key       string                     `json:"key"`
		MissingIn []string                   `json:"missingIn"`
		Values    map[string]*HostingEnvCell `json:"values"`
	} `json:"variables"`
	// Previews are the app variables only previews get, on top of the first environment's plain values.
	Previews struct {
		All      map[string]string `json:"all"`
		Branches []struct {
			Branch    string            `json:"branch"`
			Variables map[string]string `json:"variables"`
		} `json:"branches"`
	} `json:"previews"`
}

// ListHostingEnv returns an app's variables per environment: plain values, secrets by name only. Scope: hosting:read.
func (c *Client) ListHostingEnv(ctx context.Context, app string) (*HostingEnvVariables, error) {
	var out struct {
		Data HostingEnvVariables `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/env", nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// HostingDomains is what ListHostingDomains returns: each environment's custom domains and the DNS records they need.
type HostingDomains struct {
	App struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Slug string `json:"slug"`
	} `json:"app"`
	Environments []struct {
		ID             string  `json:"id"`
		Name           string  `json:"name"`
		Slug           string  `json:"slug"`
		ServerAddress  *string `json:"serverAddress"`
		DefaultAddress *string `json:"defaultAddress"`
		Domains        []struct {
			Domain   string  `json:"domain"`
			Kind     string  `json:"kind"`
			Step     string  `json:"step"`
			Headline string  `json:"headline"`
			Detail   *string `json:"detail"`
			Zone     string  `json:"zone"`
			Partner  *string `json:"partner"`
			// RedirectsTo is set when every visit to this domain is sent on to another of the app's domains.
			RedirectsTo *string `json:"redirectsTo"`
			Records     []struct {
				Type   string   `json:"type"`
				Name   string   `json:"name"`
				Value  string   `json:"value"`
				Action string   `json:"action"`
				Now    []string `json:"now"`
			} `json:"records"`
			HTTPS *struct {
				OK      bool    `json:"ok"`
				ValidTo *string `json:"validTo"`
				Error   *string `json:"error"`
			} `json:"https"`
		} `json:"domains"`
	} `json:"environments"`
	Count struct {
		Total    int `json:"total"`
		Ready    int `json:"ready"`
		NeedsYou int `json:"needsYou"`
	} `json:"count"`
	Sentence string `json:"sentence"`
}

// ListHostingDomains returns where each environment's custom domains stand and the exact DNS records to add, change
// or remove. Read-only. Scope: hosting:read.
func (c *Client) ListHostingDomains(ctx context.Context, app string) (*HostingDomains, error) {
	var out struct {
		Data HostingDomains `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/domains", nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// HostingVariableChange is what SetHostingVariable and RemoveHostingVariable report; never the value.
type HostingVariableChange struct {
	App struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Slug string `json:"slug"`
	} `json:"app"`
	Key         string `json:"key"`
	Environment *struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Slug string `json:"slug"`
	} `json:"environment"`
	// Preview is set when the variable applies to previews (Branch nil: every preview).
	Preview *struct {
		Branch *string `json:"branch"`
	} `json:"preview"`
	Change  string `json:"change"`
	Message string `json:"message"`
}

// SetHostingVariable adds or changes one app variable in one environment (slug, name or id) or "*" for every
// environment. A credential-looking name or value is refused unless plain is true. Applies from the next deploy.
// Scope: hosting:variables, on a key owned by a workspace owner or admin.
func (c *Client) SetHostingVariable(ctx context.Context, app, key, value, environment string, plain bool) (*HostingVariableChange, error) {
	var out struct {
		Data HostingVariableChange `json:"data"`
	}
	body := map[string]any{"key": key, "value": value, "environment": environment, "plain": plain}
	if err := c.do(ctx, "POST", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/env", body, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// RemoveHostingVariable removes one app variable from one environment or "*". Scope: hosting:variables.
func (c *Client) RemoveHostingVariable(ctx context.Context, app, key, environment string) (*HostingVariableChange, error) {
	var out struct {
		Data HostingVariableChange `json:"data"`
	}
	q := url.Values{"key": {key}, "environment": {environment}}
	if err := c.do(ctx, "DELETE", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/env?"+q.Encode(), nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// SetHostingPreviewVariable adds or changes one app variable only previews get: every preview when branch is "",
// otherwise only pull-request previews from that branch. Plain values; the same credential check applies.
// Scope: hosting:variables, on a key owned by a workspace owner or admin.
func (c *Client) SetHostingPreviewVariable(ctx context.Context, app, key, value, branch string, plain bool) (*HostingVariableChange, error) {
	var out struct {
		Data HostingVariableChange `json:"data"`
	}
	body := map[string]any{"key": key, "value": value, "preview": true, "plain": plain}
	if branch != "" {
		body["branch"] = branch
	}
	if err := c.do(ctx, "POST", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/env", body, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// RemoveHostingPreviewVariable removes one preview variable (branch "" = the one for every preview).
// Scope: hosting:variables.
func (c *Client) RemoveHostingPreviewVariable(ctx context.Context, app, key, branch string) (*HostingVariableChange, error) {
	var out struct {
		Data HostingVariableChange `json:"data"`
	}
	q := url.Values{"key": {key}, "preview": {"1"}}
	if branch != "" {
		q.Set("branch", branch)
	}
	if err := c.do(ctx, "DELETE", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/env?"+q.Encode(), nil, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// HostingSharedVariable is one shared variable: a plain value kept once for the workspace and linked to many apps.
// Environment is "*" (every environment), an environment id, or "preview". Apps and OverriddenIn are app slugs.
type HostingSharedVariable struct {
	Key             string   `json:"key"`
	Value           string   `json:"value"`
	Environment     string   `json:"environment"`
	EnvironmentName string   `json:"environmentName"`
	Apps            []string `json:"apps"`
	OverriddenIn    []string `json:"overriddenIn"`
	UpdatedAt       string   `json:"updatedAt"`
}

// HostingSharedVariableChange is what SetHostingSharedVariable returns (never the value).
type HostingSharedVariableChange struct {
	Key             string   `json:"key"`
	Environment     string   `json:"environment"`
	EnvironmentName string   `json:"environmentName"`
	Apps            []string `json:"apps"`
	OverriddenIn    []string `json:"overriddenIn"`
	Created         bool     `json:"created"`
	Message         string   `json:"message"`
}

// ListHostingSharedVariables calls GET /api/v1/hosting/shared-variables. Scope: hosting:read.
func (c *Client) ListHostingSharedVariables(ctx context.Context) ([]HostingSharedVariable, error) {
	var out struct {
		Data struct {
			Variables []HostingSharedVariable `json:"variables"`
		} `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/hosting/shared-variables", nil, &out); err != nil {
		return nil, err
	}
	return out.Data.Variables, nil
}

// SetHostingSharedVariable calls POST /api/v1/hosting/shared-variables: add or replace one shared variable linked to
// these app slugs. environment is an environment slug, "*" or "preview". Scope: hosting:variables, key of an owner or
// admin. A credential-looking value is refused (looks_like_secret) unless plain is true.
func (c *Client) SetHostingSharedVariable(ctx context.Context, key, value string, apps []string, environment string, plain bool) (*HostingSharedVariableChange, error) {
	if environment == "" {
		environment = "*"
	}
	body := map[string]any{"key": key, "value": value, "apps": apps, "environment": environment}
	if plain {
		body["plain"] = true
	}
	var out struct {
		Data HostingSharedVariableChange `json:"data"`
	}
	if err := c.do(ctx, "POST", "/api/v1/hosting/shared-variables", body, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// RemoveHostingSharedVariable calls DELETE /api/v1/hosting/shared-variables. Scope: hosting:variables.
func (c *Client) RemoveHostingSharedVariable(ctx context.Context, key, environment string) error {
	if environment == "" {
		environment = "*"
	}
	q := url.Values{"key": {key}, "environment": {environment}}
	return c.do(ctx, "DELETE", "/api/v1/hosting/shared-variables?"+q.Encode(), nil, nil)
}

// HostingReleaseStart is the governed deploy PromoteHostingRelease and RedeployHostingApp started. Follow ReleaseID
// with GetHostingRelease.
type HostingReleaseStart struct {
	Kind            string  `json:"kind"`
	Environment     string  `json:"environment"`
	Ref             string  `json:"ref"`
	CommitSha       *string `json:"commitSha"`
	ExecutionID     *string `json:"executionId"`
	ReleaseID       *string `json:"releaseId"`
	FromEnvironment *string `json:"fromEnvironment"`
	Message         string  `json:"message"`
}

func (c *Client) startHostingRelease(ctx context.Context, app string, body map[string]any, idempotencyKey string) (*HostingReleaseStart, error) {
	var out struct {
		Data HostingReleaseStart `json:"data"`
	}
	if err := c.doWithHeaders(ctx, "POST", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/releases", body, &out, map[string]string{"Idempotency-Key": idempotencyKey}); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// PromoteHostingRelease runs the release live in from (empty: the nearest environment below to that has one) in to,
// the same commit, as a governed deploy acting as the key's owner. Every gate applies; no emergency bypass. An error
// with code deploy_approval_required means people were asked to approve: call again with the same idempotencyKey
// once they have. Scope: deploy:request (explicit).
func (c *Client) PromoteHostingRelease(ctx context.Context, app, to, from, changeTicket, idempotencyKey string) (*HostingReleaseStart, error) {
	body := map[string]any{"to": to}
	if from != "" {
		body["from"] = from
	}
	if changeTicket != "" {
		body["changeTicket"] = changeTicket
	}
	return c.startHostingRelease(ctx, app, body, idempotencyKey)
}

// RedeployHostingApp deploys the branch live in environment again (or ref), e.g. so changed variables apply. Same
// rules as PromoteHostingRelease. Scope: deploy:request (explicit).
func (c *Client) RedeployHostingApp(ctx context.Context, app, environment, ref, changeTicket, idempotencyKey string) (*HostingReleaseStart, error) {
	body := map[string]any{"environment": environment}
	if ref != "" {
		body["ref"] = ref
	}
	if changeTicket != "" {
		body["changeTicket"] = changeTicket
	}
	return c.startHostingRelease(ctx, app, body, idempotencyKey)
}

// HostingReleaseCancel is the answer to CancelHostingRelease: the release is cancelled; Effect says what happens on
// the server.
type HostingReleaseCancel struct {
	ReleaseID string `json:"releaseId"`
	State     string `json:"state"`
	Effect    string `json:"effect"`
}

// CancelHostingRelease cancels a release still in progress (queued, building, downloading its image or starting).
// The version serving now keeps serving; a build already running finishes first and nothing it built starts. It never
// starts, approves or rolls back anything. Scope: deploy:request (explicit).
func (c *Client) CancelHostingRelease(ctx context.Context, app, releaseID, note string) (*HostingReleaseCancel, error) {
	body := map[string]any{}
	if note != "" {
		body["note"] = note
	}
	var out struct {
		Data HostingReleaseCancel `json:"data"`
	}
	if err := c.do(ctx, "POST", "/api/v1/hosting/apps/"+url.PathEscape(app)+"/releases/"+url.PathEscape(releaseID)+"/cancel", body, &out); err != nil {
		return nil, err
	}
	return &out.Data, nil
}

// idempotencyHeader returns the Idempotency-Key header, or nil for an empty key.
func idempotencyHeader(key string) map[string]string {
	if key == "" {
		return nil
	}
	return map[string]string{"Idempotency-Key": key}
}

func (c *Client) do(ctx context.Context, method, path string, body any, out any) error {
	return c.doWithHeaders(ctx, method, path, body, out, nil)
}

// doRaw sends raw bytes (headers set the Content-Type) instead of a JSON body.
func (c *Client) doRaw(ctx context.Context, method, path string, raw []byte, out any, headers map[string]string) error {
	return c.doWithHeaders(ctx, method, path, rawBody(raw), out, headers)
}

type rawBody []byte

func (c *Client) doWithHeaders(ctx context.Context, method, path string, body any, out any, headers map[string]string) error {
	url := strings.TrimSuffix(c.BaseURL, "/") + path
	var reqBody io.Reader
	if raw, ok := body.(rawBody); ok {
		reqBody = bytes.NewReader(raw)
	} else if body != nil {
		buf, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reqBody = bytes.NewReader(buf)
	}

	req, err := http.NewRequestWithContext(ctx, method, url, reqBody)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.APIKey)
	req.Header.Set("User-Agent", "VisionXIXLabs-Go/1.0")
	if _, ok := body.(rawBody); !ok && body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}

	resp, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		apiErr := &APIError{
			Status:  resp.StatusCode,
			Code:    "http_error",
			Message: string(respBody),
		}
		// Try to parse the closed-union error envelope.
		var envelope struct {
			Error   string `json:"error"`
			Message string `json:"message"`
		}
		if json.Unmarshal(respBody, &envelope) == nil {
			if envelope.Error != "" {
				apiErr.Code = envelope.Error
			}
			if envelope.Message != "" {
				apiErr.Message = envelope.Message
			}
		}
		if retry := resp.Header.Get("Retry-After"); retry != "" {
			if secs, err := strconv.Atoi(retry); err == nil {
				apiErr.RetryAfterSeconds = secs
			}
		}
		return apiErr
	}

	if out == nil {
		return nil
	}
	return json.Unmarshal(respBody, out)
}

// ============================ webhook signature ============================

// VerifyWebhookSignature checks the HMAC-SHA256 signature on an inbound
// webhook delivery. Returns true only when both the signature matches AND
// the timestamp is within toleranceSec of "now" (use 0 for "now is now()").
func VerifyWebhookSignature(
	rawBody string,
	signatureHex string,
	timestampSec int64,
	secret string,
	toleranceSec int64,
) bool {
	return VerifyWebhookSignatureAt(rawBody, signatureHex, timestampSec, secret, toleranceSec, time.Now())
}

// VerifyWebhookSignatureAt is the testable variant that takes an explicit
// "now". Use VerifyWebhookSignature in production.
func VerifyWebhookSignatureAt(
	rawBody string,
	signatureHex string,
	timestampSec int64,
	secret string,
	toleranceSec int64,
	now time.Time,
) bool {
	if toleranceSec <= 0 {
		toleranceSec = 300
	}
	nowSec := now.Unix()
	skew := nowSec - timestampSec
	if skew < 0 {
		skew = -skew
	}
	if skew > toleranceSec {
		return false
	}

	payload := fmt.Sprintf("%d.%s", timestampSec, rawBody)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(payload))
	expected := hex.EncodeToString(mac.Sum(nil))

	provided := strings.ToLower(signatureHex)
	if len(expected) != len(provided) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(expected), []byte(provided)) == 1
}

// FlagChangeRequest asks to change what a V19 flag serves in one environment (RequestFlagChange).
type FlagChangeRequest struct {
	FlagKey      string `json:"flagKey"`
	Environment  string `json:"environment"`
	Enabled      bool   `json:"enabled"`
	OnVariant    string `json:"onVariant,omitempty"`
	OffVariant   string `json:"offVariant,omitempty"`
	Steps        []int  `json:"steps,omitempty"`
	StepMinutes  *int   `json:"stepMinutes,omitempty"`
	AutoRevert   *bool  `json:"autoRevert,omitempty"`
	ScheduledFor string `json:"scheduledFor,omitempty"`
	Reason       string `json:"reason"`
}

// ListFlags returns every V19 flag with what each environment serves and any change in flight. To read flag
// values in an app, use the OpenFeature OFREP provider. Required scope: flags:read.
func (c *Client) ListFlags(ctx context.Context) (json.RawMessage, error) {
	var out struct {
		Data json.RawMessage `json:"data"`
	}
	if err := c.do(ctx, "GET", "/api/v1/flags", nil, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// RequestFlagChange asks to change what a V19 flag serves, as the key's owner. Each step (e.g. Steps
// []int{10, 50, 100}) passes the environment's freezes, change window, approvals and staged rollout; one
// approval covers every step. Required scope: flags:flip.
func (c *Client) RequestFlagChange(ctx context.Context, req FlagChangeRequest) (json.RawMessage, error) {
	var out struct {
		Data json.RawMessage `json:"data"`
	}
	if err := c.do(ctx, "POST", "/api/v1/flags/flips", req, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// RequestFlagChangeIdempotent is RequestFlagChange with an Idempotency-Key (8–255 characters): a retried
// request returns the first answer instead of asking twice. Required scope: flags:flip.
func (c *Client) RequestFlagChangeIdempotent(ctx context.Context, req FlagChangeRequest, idempotencyKey string) (json.RawMessage, error) {
	var out struct {
		Data json.RawMessage `json:"data"`
	}
	if err := c.doWithHeaders(ctx, "POST", "/api/v1/flags/flips", req, &out, map[string]string{"Idempotency-Key": idempotencyKey}); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// ReportFlagHealth reports release health ("healthy", "degraded" or "unhealthy") for an environment.
// "unhealthy" returns V19 flag changes rolling out there (or finished within the hour) with automatic revert
// on to what they served before; flagKeys limits it to those flags. Required scope: flags:flip.
func (c *Client) ReportFlagHealth(ctx context.Context, environment, verdict string, reasons, flagKeys []string) (json.RawMessage, error) {
	body := map[string]any{"environment": environment, "verdict": verdict}
	if len(reasons) > 0 {
		body["reasons"] = reasons
	}
	if len(flagKeys) > 0 {
		body["flagKeys"] = flagKeys
	}
	var out struct {
		Data json.RawMessage `json:"data"`
	}
	if err := c.do(ctx, "POST", "/api/v1/flags/signals", body, &out); err != nil {
		return nil, err
	}
	return out.Data, nil
}
