//
//  VisionXIXLabs.swift — Phase 399.
//
//  Drop-in Swift client for the VisionXIXLabs v1 API. Single file, zero
//  external dependencies — copy this into your Xcode project and you're
//  integrating in under a minute.
//
//  Works on iOS 13+, macOS 10.15+, watchOS 6+, tvOS 13+, visionOS 1+.
//  Uses only Foundation + CryptoKit (both Apple-standard).
//
//  Usage:
//
//      let client = VisionXIXLabs(apiKey: "vxlk_live_…")
//
//      // 1. Verify the key works (3-line integration test):
//      let me = try await client.whoami()
//      print("Signed in as \(me.organization.id) on \(me.organization.planTier)")
//
//      // 2. Read the release-gate verdict:
//      let gate = try await client.releaseGate()
//      if gate.gate?.passed != true { /* refuse to deploy */ }
//
//      // 3. Trigger a coding-pipeline run:
//      let run = try await client.startCodingRun(
//          instruction: "Add a /healthz route",
//          repoRef: "acme/example",
//          branchHint: "main"
//      )
//      print("Run started: \(run.runId)")
//
//      // 4. Verify a webhook delivery (in your receiver):
//      let verified = VisionXIXLabs.verifyWebhookSignature(
//          rawBody: rawBody,
//          signatureHex: req.headers["X-VXL-Signature"]!,
//          timestampSec: Int(req.headers["X-VXL-Timestamp"]!)!,
//          secret: yourEndpointSecret
//      )
//

import Foundation
import CryptoKit

// MARK: - Public entry point

public struct VisionXIXLabs {

    /// Base URL of the VisionXIXLabs API. Override for staging / self-hosted.
    public var baseUrl: URL
    /// Bearer token minted from the admin panel.
    public let apiKey: String
    /// Optional URLSession override (use a custom session for testing).
    public var session: URLSession

    public init(
        apiKey: String,
        baseUrl: URL = URL(string: "https://visionxixlabs.com")!,
        session: URLSession = .shared
    ) {
        self.apiKey = apiKey
        self.baseUrl = baseUrl
        self.session = session
    }

    // MARK: - Endpoints

    /// GET /api/v1/whoami — confirms the key + reports workspace + quota.
    public func whoami() async throws -> WhoamiResponse {
        try await get("/api/v1/whoami")
    }

    /// GET /api/v1/schema-version — latest database migration applied (scope checks:report).
    public struct SchemaVersionResponse: Decodable { public let ok: Bool; public let latestMigration: String? }
    public func schemaVersion() async throws -> SchemaVersionResponse {
        try await get("/api/v1/schema-version")
    }

    /// GET /api/v1/release-gate — current release-gate verdict.
    public func releaseGate() async throws -> ReleaseGateResponse {
        try await get("/api/v1/release-gate")
    }

    /// GET /api/v1/environments/{slug}/variables — resolved configuration and fingerprint.
    /// Required scope: `pipeline:read`.
    /// GET /api/v1/config — environments, variable sets, variables and checks as code. Scope: config:read.
    public func workspaceConfig() async throws -> WorkspaceConfigResponse {
        try await get("/api/v1/config")
    }

    /// POST /api/v1/policy/requests — propose a policy file (JSON object). A different owner or admin must
    /// approve it in Governance before it applies. Required scope: `policy:propose`.
    public func proposePolicy(document: [String: Any]) async throws -> PolicyProposalResponse {
        try await post("/api/v1/policy/requests", body: ["document": document])
    }

    /// GET /api/v1/policy/requests/{id} — pending, applied, rejected or stale. Required scope: `policy:propose`.
    public func policyRequest(id: String) async throws -> PolicyRequestResponse {
        try await get("/api/v1/policy/requests/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)")
    }

    public func environmentVariables(slug: String) async throws -> EnvironmentVariablesResponse {
        try await get("/api/v1/environments/\(slug.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? slug)/variables")
    }

    /// POST /api/v1/environments/freeze — stop deployments now, e.g. from an incident workflow.
    /// Required scope: `freeze:start`. `scope` is "production" or "all"; `hours` is 1 to 24.
    public func freezeDeployments(scope: String, hours: Int, reason: String, idempotencyKey: String? = nil) async throws -> FreezeDeploymentsResponse {
        var body: [String: Any] = ["scope": scope, "hours": hours, "reason": reason]
        if let idempotencyKey { body["idempotencyKey"] = idempotencyKey }
        return try await post("/api/v1/environments/freeze", body: body)
    }

    /// POST /api/v1/deployments — start a governed deployment from CI, acting as the key's owner. Every
    /// deployment gate applies; reuse `idempotencyKey` to retry safely. Required scope: `deploy:request`.
    public func createDeployment(repository: String, environment: String, idempotencyKey: String, ref: String? = nil, refKind: String? = nil, pullRequestNumber: Int? = nil, promotedFromExecutionId: String? = nil, changeTicket: String? = nil, stabilityReason: String? = nil) async throws -> CreateDeploymentResponse {
        var body: [String: Any] = ["repository": repository, "environment": environment]
        if let ref { body["ref"] = ref }
        if let refKind { body["refKind"] = refKind }
        if let pullRequestNumber { body["pullRequestNumber"] = pullRequestNumber }
        if let promotedFromExecutionId { body["promotedFromExecutionId"] = promotedFromExecutionId }
        if let changeTicket { body["changeTicket"] = changeTicket }
        if let stabilityReason { body["stabilityReason"] = stabilityReason }
        return try await post("/api/v1/deployments", body: body, extraHeaders: ["Idempotency-Key": idempotencyKey])
    }

    /// POST /api/v1/deployments/{id}/cancel — stop a running deployment. Scope: `deploy:request`.
    public func cancelDeployment(id: String) async throws -> DeploymentControlResponse {
        return try await post("/api/v1/deployments/\(id)/cancel", body: [:])
    }

    /// POST /api/v1/deployments/{id}/retry — re-run a failed deployment's failed jobs (same commit, within 24 hours).
    /// Pass `idempotencyKey` (e.g. the CI run id) so a timed-out call sent again gets the first answer back.
    public func retryDeployment(id: String, idempotencyKey: String? = nil) async throws -> DeploymentControlResponse {
        if let idempotencyKey { return try await post("/api/v1/deployments/\(id)/retry", body: [:], extraHeaders: ["Idempotency-Key": idempotencyKey]) }
        return try await post("/api/v1/deployments/\(id)/retry", body: [:])
    }

    /// POST /api/v1/slo/samples — hourly request counts per service (up to 720). `hourStart` is ISO 8601 on the hour. Scope: `slo:report`.
    public func reportSloSamples(environment: String, samples: [(service: String, hourStart: String, good: Int, total: Int)]) async throws -> SloReportResponse {
        return try await post("/api/v1/slo/samples", body: ["environment": environment, "samples": samples.map { ["service": $0.service, "hourStart": $0.hourStart, "good": $0.good, "total": $0.total] }])
    }

    /// GET /api/v1/compliance/regulator-pack — evidence mapped to `dora`, `sox`, `soc2`, `pci` or `iso27001` controls. Dates are YYYY-MM-DD. Scope: `audit:read`.
    public func getRegulatorPack(framework: String, from: String, to: String) async throws -> RegulatorPackResponse {
        try await get("/api/v1/compliance/regulator-pack", query: ["framework": framework, "from": from, "to": to])
    }

    /// POST /api/v1/deploy-credentials/token — a 10-minute OIDC token to exchange for cloud credentials. Refused during a freeze, outside the change window, for an archived tenant or (production) a spent error budget. Scope: `deploy:request`.
    public func getDeployCredentials(environment: String, audience: String? = nil, deploymentId: String? = nil, workflowRunId: String? = nil) async throws -> DeployCredentialsResponse {
        var body: [String: Any] = ["environment": environment]
        if let audience { body["audience"] = audience }
        if let deploymentId { body["deploymentId"] = deploymentId }
        if let workflowRunId { body["workflowRunId"] = workflowRunId }
        return try await post("/api/v1/deploy-credentials/token", body: body)
    }

    /// GET /api/v1/insights/downtime-avoided — what the gates saved, valued with your cost of an hour of downtime. Recovery time and failure rate are measured unless supplied. Scope: `audit:read`.
    public func getDowntimeAvoided(from: String, to: String, costPerHour: Double, outageHours: Double? = nil, changeFailureRate: Double? = nil) async throws -> DowntimeAvoidedResponse {
        var query = ["from": from, "to": to, "costPerHour": String(costPerHour)]
        if let outageHours { query["outageHours"] = String(outageHours) }
        if let changeFailureRate { query["changeFailureRate"] = String(changeFailureRate) }
        return try await get("/api/v1/insights/downtime-avoided", query: query)
    }

    /// GET /api/v1/usage?view=records — AI usage records, 50 per page (provider, model, tokens, settled cost in cents). No prompts, people or provider costs. Scope: `usage:read`.
    public func getUsageRecords(month: String? = nil, offset: Int = 0) async throws -> UsageRecordsResponse {
        var query = ["view": "records", "offset": String(offset)]
        if let month { query["month"] = month }
        return try await get("/api/v1/usage", query: query)
    }

    /// GET /api/v1/environments/{slug}/slo — the error budget, and whether production deploys are blocked. Scope: `slo:report`.
    public func getErrorBudget(environment: String) async throws -> ErrorBudgetResponse {
        try await get("/api/v1/environments/\(environment.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? environment)/slo")
    }

    /// GET /api/v1/slo — error budget health for every environment with an SLO, worst first. Scope: `slo:report`.
    public func listErrorBudgets() async throws -> SloHealthResponse {
        try await get("/api/v1/slo")
    }

    /// GET /api/v1/watch/signal — V19 Watch's release-health verdict per watched service (worst first) and `overall`.
    /// Verdicts: healthy, degraded, failing, unknown ("unknown" means too little data, never healthy). Scope: `release_gate:read`.
    public func getWatchSignal(service: String? = nil, environment: String? = nil, repository: String? = nil) async throws -> WatchSignalResponse {
        var query: [String: String] = [:]
        if let service { query["service"] = service }
        if let environment { query["environment"] = environment }
        if let repository { query["repository"] = repository }
        return try await get("/api/v1/watch/signal", query: query)
    }

    /// GET /api/v1/watch — services with their verdict, checks, status pages, page incidents and heartbeats. Scope: `watch:read`.
    public func getWatch() async throws -> WatchJSON {
        try await get("/api/v1/watch")
    }

    /// POST /api/v1/watch — change V19 Watch as the key's owner (who must be allowed to apply changes).
    /// Actions: save_service, delete_service, save_check, delete_check, save_heartbeat, rotate_heartbeat, delete_heartbeat, save_status_page, delete_status_page, post_incident, update_incident, mute_service, run_check.
    /// save_heartbeat and rotate_heartbeat return the ping address once. Scope: `watch:manage`.
    public func manageWatch(action: String, fields: [String: Any] = [:]) async throws -> WatchJSON {
        var body = fields
        body["action"] = action
        return try await post("/api/v1/watch", body: body)
    }

    /// POST /api/v1/environments/{slug}/slo/reset — a fresh budget for a service ("*" for all) after its cause is fixed.
    /// The reason is 10 to 500 characters; once a day per service; audited. Scope: `slo:manage` with an owner or admin key.
    public func resetErrorBudget(environment: String, service: String, reason: String) async throws -> ErrorBudgetResetResponse {
        try await post("/api/v1/environments/\(environment.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? environment)/slo/reset", body: ["service": service, "reason": reason])
    }

    /// GET /api/v1/deployments/{id} — current status; terminal when `status` is "completed". Scope: `deploy:request`.
    public func getDeployment(id: String) async throws -> DeploymentStatusResponse {
        return try await get("/api/v1/deployments/\(id)")
    }

    /// POST /api/v1/deployments/{id}/outputs — report values the deploy workflow produced, while it runs or up to 15 minutes after it completes. Values that look like credentials are refused. Scope: `deploy:outputs`.
    public func recordDeploymentOutputs(id: String, outputs: [String: String]) async throws -> DeploymentOutputsResponse {
        return try await post("/api/v1/deployments/\(id)/outputs", body: ["outputs": outputs])
    }

    /// GET /api/v1/deployments/{id}/outputs — its outputs and those of the deployment it promotes from (`promotedFrom`). Scope: `deploy:outputs`.
    public func getDeploymentOutputs(id: String) async throws -> DeploymentOutputsResponse {
        return try await get("/api/v1/deployments/\(id)/outputs")
    }

    /// POST /api/v1/deployments/{id}/annotations — add or remove tags and append a note (`noteKind`: note, incident, verification, rollback_reason). Notes are append-only. Scope: `deploy:annotate`.
    /// Pass `idempotencyKey` so a timed-out call sent again doesn't add the note twice.
    public func annotateDeployment(id: String, addTags: [String] = [], removeTags: [String] = [], note: String? = nil, noteKind: String = "note", noteURL: String? = nil, idempotencyKey: String? = nil) async throws -> DeploymentAnnotationsResponse {
        var body: [String: Any] = [:]
        if !addTags.isEmpty { body["addTags"] = addTags }
        if !removeTags.isEmpty { body["removeTags"] = removeTags }
        if let note {
            var n: [String: Any] = ["text": note, "kind": noteKind]
            if let noteURL { n["url"] = noteURL }
            body["note"] = n
        }
        if let idempotencyKey { return try await post("/api/v1/deployments/\(id)/annotations", body: body, extraHeaders: ["Idempotency-Key": idempotencyKey]) }
        return try await post("/api/v1/deployments/\(id)/annotations", body: body)
    }

    /// GET /api/v1/deployments/{id}/annotations — tags and notes. Scope: `deploy:annotate`.
    public func getDeploymentAnnotations(id: String) async throws -> DeploymentAnnotationsResponse {
        return try await get("/api/v1/deployments/\(id)/annotations")
    }

    /// GET /api/v1/deployments?tag= — the newest deployments carrying a tag (at most 100). Scope: `deploy:annotate`.
    public func findDeploymentsByTag(_ tag: String, environment: String? = nil, limit: Int? = nil) async throws -> TaggedDeploymentsResponse {
        var query = ["tag": tag]
        if let environment { query["environment"] = environment }
        if let limit { query["limit"] = String(limit) }
        return try await get("/api/v1/deployments", query: query)
    }

    /// GET /api/v1/deploy-slots — where this key's owner stands on an environment now (`standing.mayDeployNow`),
    /// the booked slots in the next 7 days and up to three clear times. Scope: `deploy:slots`.
    public func getDeploySlots(environment: String, minutes: Int? = nil) async throws -> DeploySlotsResponse {
        var query = ["environment": environment]
        if let minutes { query["minutes"] = String(minutes) }
        return try await get("/api/v1/deploy-slots", query: query)
    }

    /// POST /api/v1/deploy-slots — book a deploy slot as this key's owner. `startsAt` is "now", "next" (the first
    /// clear time in 14 days) or an ISO 8601 time; give `minutes` (default 30) or `endsAt`. The same title again
    /// while the slot is ahead or open returns it (`reused`). Scope: `deploy:slots`.
    public func bookDeploySlot(environment: String, title: String, startsAt: String = "now", minutes: Int? = nil, endsAt: String? = nil, repository: String? = nil, ref: String? = nil, note: String? = nil) async throws -> DeploySlotBookedResponse {
        var body: [String: Any] = ["environment": environment, "title": title, "startsAt": startsAt]
        if let minutes { body["minutes"] = minutes }
        if let endsAt { body["endsAt"] = endsAt }
        if let repository { body["repository"] = repository }
        if let ref { body["ref"] = ref }
        if let note { body["note"] = note }
        return try await post("/api/v1/deploy-slots", body: body)
    }

    /// PATCH /api/v1/deploy-slots/{id} — change a slot this key's owner booked, in place. Pass only what changes.
    /// A new time is checked like a booking; once the slot has started only its end can move. Scope: `deploy:slots`.
    public func changeDeploySlot(id: String, title: String? = nil, repository: String? = nil, ref: String? = nil, note: String? = nil, startsAt: String? = nil, endsAt: String? = nil, minutes: Int? = nil) async throws -> DeploySlotChangedResponse {
        var body: [String: Any] = [:]
        if let title { body["title"] = title }
        if let repository { body["repository"] = repository }
        if let ref { body["ref"] = ref }
        if let note { body["note"] = note }
        if let startsAt { body["startsAt"] = startsAt }
        if let endsAt { body["endsAt"] = endsAt }
        if let minutes { body["minutes"] = minutes }
        return try await post("/api/v1/deploy-slots/\(id)", body: body, method: "PATCH")
    }

    /// PATCH /api/v1/deploy-slots/{id} `{ "end": "now" }` — the deploy is done: end the open slot now. Scope: `deploy:slots`.
    public func endDeploySlot(id: String) async throws -> DeploySlotEndedResponse {
        return try await post("/api/v1/deploy-slots/\(id)", body: ["end": "now"], method: "PATCH")
    }

    /// DELETE /api/v1/deploy-slots/{id} — cancel a slot this key's owner booked, before it ends. Scope: `deploy:slots`.
    public func cancelDeploySlot(id: String) async throws -> DeploySlotCancelledResponse {
        var req = URLRequest(url: baseUrl.appendingPathComponent("/api/v1/deploy-slots/\(id)"))
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    /// POST /api/v1/lanes — ask for this run's turn on an environment that runs one deploy at a time.
    /// `status` "go": deploy, then `finishDeployLane`. "wait": ask again with the same `runKey`. Scope: `deploy:lanes`.
    public func claimDeployLane(environment: String, runKey: String, repository: String, ref: String? = nil, commit: String? = nil, rollback: Bool = false) async throws -> DeployLaneTurnResponse {
        var body: [String: Any] = ["environment": environment, "runKey": runKey, "repository": repository]
        if let ref { body["ref"] = ref }
        if let commit { body["commit"] = commit }
        if rollback { body["rollback"] = true }
        return try await post("/api/v1/lanes", body: body)
    }

    /// POST /api/v1/lanes/finished — this run is done; its hold ends and the next deploy goes. Scope: `deploy:lanes`.
    public func finishDeployLane(environment: String, runKey: String, result: String? = nil) async throws -> DeployLaneFinishedResponse {
        var body: [String: Any] = ["environment": environment, "runKey": runKey]
        if let result { body["result"] = result }
        return try await post("/api/v1/lanes/finished", body: body)
    }

    /// POST /api/v1/v19-change-tickets — raise a V19 change ticket as this key's owner (they can't approve it).
    /// `startsAt` is "now", "next" (the first free slot in 14 days) or an ISO 8601 time; `minutes` defaults to 60.
    /// The same title again while it is still open returns it (`reused`). Scope: `change:tickets`.
    public func raiseChangeTicket(environment: String, title: String, startsAt: String = "now", minutes: Int? = nil, endsAt: String? = nil, summary: String? = nil, repository: String? = nil, commit: String? = nil, rollbackPlan: String? = nil, testPlan: String? = nil, changeType: String? = nil, standardChange: String? = nil, emergencyReason: String? = nil) async throws -> V19ChangeTicketRaisedResponse {
        var body: [String: Any] = ["environment": environment, "title": title, "startsAt": startsAt]
        if let minutes { body["minutes"] = minutes }
        let optional: [(String, String?)] = [("endsAt", endsAt), ("summary", summary), ("repository", repository), ("commit", commit), ("rollbackPlan", rollbackPlan), ("testPlan", testPlan), ("changeType", changeType), ("standardChange", standardChange), ("emergencyReason", emergencyReason)]
        for (key, value) in optional { if let value { body[key] = value } }
        return try await post("/api/v1/v19-change-tickets", body: body)
    }

    /// GET /api/v1/v19-change-tickets?key= — one ticket and its `standing` (may a deploy go out under it now). Scope: `change:tickets`.
    public func getChangeTicket(key: String) async throws -> V19ChangeTicketResponse {
        return try await get("/api/v1/v19-change-tickets", query: ["key": key])
    }

    /// GET /api/v1/v19-change-tickets?environment= — this key owner's open tickets there. Scope: `change:tickets`.
    public func listChangeTickets(environment: String) async throws -> V19ChangeTicketListResponse {
        return try await get("/api/v1/v19-change-tickets", query: ["environment": environment])
    }

    /// DELETE /api/v1/v19-change-tickets?key= — withdraw this key owner's own ticket before it closes. Scope: `change:tickets`.
    public func withdrawChangeTicket(key: String, note: String? = nil) async throws -> V19ChangeTicketWithdrawnResponse {
        var parts = URLComponents(url: baseUrl.appendingPathComponent("/api/v1/v19-change-tickets"), resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "key", value: key)] + (note.map { [URLQueryItem(name: "note", value: $0)] } ?? [])
        var req = URLRequest(url: parts.url!)
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    /// POST /api/v1/changes — submit a non-code change (config, flag, policy, database, IAM, network,
    /// infrastructure) for the same gates as a deployment. Required scope: `change:submit`.
    /// Apply it only when `decision` is "allowed".
    public func submitChange(environment: String, kind: String, target: String, summary: String, contentHash: String, blastRadiusPercent: Int, destructive: Bool? = nil, rollbackPlan: String? = nil, executorIdentity: String? = nil, changeTicket: String? = nil, declaredRisk: String? = nil, agentId: String? = nil, emergency: Bool? = nil, emergencyReason: String? = nil, content: String? = nil, idempotencyKey: String? = nil) async throws -> SubmitChangeResponse {
        var body: [String: Any] = ["environment": environment, "kind": kind, "target": target, "summary": summary, "contentHash": contentHash, "blastRadiusPercent": blastRadiusPercent]
        if let destructive { body["destructive"] = destructive }
        if let rollbackPlan { body["rollbackPlan"] = rollbackPlan }
        if let executorIdentity { body["executorIdentity"] = executorIdentity }
        if let changeTicket { body["changeTicket"] = changeTicket }
        if let declaredRisk { body["declaredRisk"] = declaredRisk }
        if let agentId { body["agentId"] = agentId }
        if let emergency { body["emergency"] = emergency }
        if let emergencyReason { body["emergencyReason"] = emergencyReason }
        if let content { body["content"] = content }
        if let idempotencyKey { return try await post("/api/v1/changes", body: body, extraHeaders: ["Idempotency-Key": idempotencyKey]) }
        return try await post("/api/v1/changes", body: body)
    }

    /// GET /api/v1/config-contracts — what each change target's content must look like. Scope: `change:submit`.
    public func listConfigContracts() async throws -> ConfigContractsResponse {
        try await get("/api/v1/config-contracts")
    }

    /// PUT /api/v1/config-contracts — create or replace a target's contract (exact, or `prefix/*`); `format` is json, lines or text. Scope: `change:contracts` (owner or admin key). Audited.
    public func setConfigContract(target: String, format: String, maxBytes: Int? = nil, maxEntries: Int? = nil, fieldCount: Int? = nil, fieldDelimiter: String? = nil, requiredKeys: [String]? = nil, maxGrowthPercent: Int? = nil) async throws -> ConfigContractResponse {
        var body: [String: Any] = ["target": target, "format": format]
        if let maxBytes { body["maxBytes"] = maxBytes }
        if let maxEntries { body["maxEntries"] = maxEntries }
        if let fieldCount { body["fieldCount"] = fieldCount }
        if let fieldDelimiter { body["fieldDelimiter"] = fieldDelimiter }
        if let requiredKeys { body["requiredKeys"] = requiredKeys }
        if let maxGrowthPercent { body["maxGrowthPercent"] = maxGrowthPercent }
        return try await post("/api/v1/config-contracts", body: body, method: "PUT")
    }

    /// DELETE /api/v1/config-contracts?target= — remove a contract. Scope: `change:contracts`. Audited.
    public func removeConfigContract(target: String) async throws -> ConfigContractRemovedResponse {
        var components = URLComponents(url: baseUrl.appendingPathComponent("/api/v1/config-contracts"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "target", value: target)]
        guard let url = components?.url else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    /// GET /api/v1/audit/streams — audit log streams and how far each has delivered. Scope: `audit:read`.
    public func listAuditStreams() async throws -> AuditStreamsResponse {
        try await get("/api/v1/audit/streams")
    }

    /// PUT /api/v1/audit/streams — create or update a stream: `kind` splunk_hec (url, token), datadog (site, token), elastic (url, API key token), syslog (url tls://host:port, CEF, no token), http (url, optional bearer token), or s3 / azure_blob / gcs (`config` only; the cloud trusts the returned issuer and subject). Scope: `audit:streams` (owner or admin key). Audited.
    public func setAuditStream(name: String, kind: String, url: String? = nil, site: String? = nil, token: String? = nil, config: [String: String]? = nil, enabled: Bool? = nil, backfillDays: Int? = nil) async throws -> AuditStreamResponse {
        var body: [String: Any] = ["name": name, "kind": kind]
        if let url { body["url"] = url }
        if let site { body["site"] = site }
        if let token { body["token"] = token }
        if let config { body["config"] = config }
        if let enabled { body["enabled"] = enabled }
        if let backfillDays { body["backfillDays"] = backfillDays }
        return try await post("/api/v1/audit/streams", body: body, method: "PUT")
    }

    /// POST /api/v1/audit/streams?action=test&name= — send one labelled test event now; the delivery cursor does not move. Scope: `audit:streams` (owner or admin key). Audited.
    public func testAuditStream(name: String) async throws -> AuditStreamTestResponse {
        var components = URLComponents(url: baseUrl.appendingPathComponent("/api/v1/audit/streams"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "action", value: "test"), URLQueryItem(name: "name", value: name)]
        guard let url = components?.url else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    /// GET /api/v1/privileged-access — time-limited privileged access grants and the policy. Scope: `audit:read`. Read-only.
    public func listPrivilegedAccess() async throws -> PrivilegedAccessResponse {
        try await get("/api/v1/privileged-access")
    }

    /// GET /api/v1/compliance/evidence-schedules — scheduled regulator evidence packs and recent
    /// deliveries. Scope: `audit:read`. Read-only. Download a pack with `?deliveryId=` (signed, RS256).
    public func listEvidenceSchedules() async throws -> EvidenceSchedulesResponse {
        try await get("/api/v1/compliance/evidence-schedules")
    }

    /// GET /api/v1/access-reviews — access review campaigns with progress. Scope: `audit:read`.
    public func listAccessReviews() async throws -> AccessReviewsResponse {
        try await get("/api/v1/access-reviews")
    }

    /// GET /api/v1/audit/retention — audit retention policy, legal holds and the next run. Read-only. Scope: `audit:read`.
    public func getAuditRetention() async throws -> AuditRetentionResponse {
        try await get("/api/v1/audit/retention")
    }

    /// DELETE /api/v1/audit/streams?name= — remove a stream. Scope: `audit:streams`. Audited.
    public func removeAuditStream(name: String) async throws -> AuditStreamRemovedResponse {
        var components = URLComponents(url: baseUrl.appendingPathComponent("/api/v1/audit/streams"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "name", value: name)]
        guard let url = components?.url else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    /// GET /api/v1/certificates — tracked TLS certificates, soonest expiry first. Scope: `cert:read`.
    public func listCertificates(environment: String? = nil) async throws -> CertificatesResponse {
        guard let environment else { return try await get("/api/v1/certificates") }
        return try await get("/api/v1/certificates", query: ["environment": environment])
    }

    /// PUT /api/v1/certificates — add or refresh a certificate: a public `pem` chain (private keys are refused) or a `host` (and `port`) checked daily. Scope: `cert:manage` (owner or admin key). Audited.
    public func setCertificate(name: String, pem: String? = nil, host: String? = nil, port: Int? = nil, environment: String? = nil, warnDays: Int? = nil) async throws -> CertificateResponse {
        var body: [String: Any] = ["name": name]
        if let pem { body["pem"] = pem }
        if let host { body["host"] = host }
        if let port { body["port"] = port }
        if let environment { body["environment"] = environment }
        if let warnDays { body["warnDays"] = warnDays }
        return try await post("/api/v1/certificates", body: body, method: "PUT")
    }

    /// DELETE /api/v1/certificates?name= — archive a certificate. Scope: `cert:manage`. Audited.
    public func archiveCertificate(name: String) async throws -> CertificateArchivedResponse {
        var components = URLComponents(url: baseUrl.appendingPathComponent("/api/v1/certificates"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "name", value: name)]
        guard let url = components?.url else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    /// POST /api/v1/runbooks/runs — ask to run an executable runbook from an alert, ITSM or a script, as the key's owner. Every runbook gate applies and the run always waits for at least one approval from someone other than the key's owner. `source` (for example "pagerduty:INC-42") is audited. Scope: `runbook:request`.
    public func requestRunbookRun(key: String, environment: String, reason: String, changeTicket: String? = nil, source: String? = nil, idempotencyKey: String? = nil) async throws -> RunbookRunStartedResponse {
        var body: [String: Any] = ["key": key, "environment": environment, "reason": reason]
        if let changeTicket { body["changeTicket"] = changeTicket }
        if let source { body["source"] = source }
        if let idempotencyKey { return try await post("/api/v1/runbooks/runs", body: body, extraHeaders: ["Idempotency-Key": idempotencyKey]) }
        return try await post("/api/v1/runbooks/runs", body: body)
    }

    /// GET /api/v1/runbooks/runs — the latest 50 runbook runs and their state. Scope: `runbook:request`.
    public func listRunbookRuns() async throws -> RunbookRunsResponse {
        return try await get("/api/v1/runbooks/runs")
    }

    /// GET /api/v1/badges — active deployment status badges with their URLs. Scope: `badge:manage`.
    public func listBadges() async throws -> BadgesResponse {
        return try await get("/api/v1/badges")
    }

    /// PUT /api/v1/badges — publish a public status badge for a repository and environment (or relabel it; `rotate` issues a new URL). Scope: `badge:manage` (owner or admin key). Audited.
    public func setBadge(repository: String, environment: String, label: String? = nil, rotate: Bool = false) async throws -> BadgeResponse {
        var body: [String: Any] = ["repository": repository, "environment": environment]
        if let label { body["label"] = label }
        if rotate { body["rotate"] = true }
        return try await post("/api/v1/badges", body: body, method: "PUT")
    }

    /// DELETE /api/v1/badges?repository=&environment= — revoke a badge; its URL stops working. Scope: `badge:manage`. Audited.
    public func revokeBadge(repository: String, environment: String) async throws -> BadgeRevokedResponse {
        var components = URLComponents(url: baseUrl.appendingPathComponent("/api/v1/badges"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "repository", value: repository), URLQueryItem(name: "environment", value: environment)]
        guard let url = components?.url else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    /// POST /api/v1/changes/{id}/outcome — "applied", "failed" or "rolled_back". Required scope: `change:submit`.
    /// `signals` keys: p95LatencyNowMs, p95LatencyBeforeMs, errorRateNow, errorRateBefore, saturationNow,
    /// saturationBefore, minutesSinceDeploy, anomalyDetected. A regression halts the change.
    public func recordChangeOutcome(id: String, outcome: String, signals: [String: Any]? = nil) async throws -> ChangeOutcomeResponse {
        var body: [String: Any] = ["outcome": outcome]
        if let signals { body["signals"] = signals }
        let escaped = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await post("/api/v1/changes/\(escaped)/outcome", body: body)
    }

    /// POST /api/v1/changes/observed — deliver audit-log records for bypass detection. Required scope: `change:observe`.
    public func reportObservedChanges(provider: String, records: [[String: Any]], cluster: String? = nil) async throws -> ObservedChangesResponse {
        var body: [String: Any] = ["provider": provider, "records": records]
        if let cluster { body["cluster"] = cluster }
        return try await post("/api/v1/changes/observed", body: body)
    }

    /// POST /api/v1/change-tickets — record a Jira or ServiceNow change ticket's state.
    /// Required scope: `change:record`. Environments that require a change ticket deploy only under an approved one.
    public func recordChangeTicket(provider: String, ticketKey: String, state: String, environment: String? = nil, commit: String? = nil, windowStart: String? = nil, windowEnd: String? = nil, approvedBy: String? = nil, url: String? = nil, updatedAt: String? = nil) async throws -> ChangeTicketResponse {
        var body: [String: Any] = ["provider": provider, "ticketKey": ticketKey, "state": state]
        if let environment { body["environment"] = environment }
        if let commit { body["commit"] = commit }
        if let windowStart { body["windowStart"] = windowStart }
        if let windowEnd { body["windowEnd"] = windowEnd }
        if let approvedBy { body["approvedBy"] = approvedBy }
        if let url { body["url"] = url }
        if let updatedAt { body["updatedAt"] = updatedAt }
        return try await post("/api/v1/change-tickets", body: body)
    }

    /// POST /api/v1/checks/results — report one deployment check run from CI as evidence.
    /// Required scope: `checks:report`. Idempotent on `idempotencyKey`.
    public func reportCheckResult(checkKey: String, checkVersion: Int, stage: String, status: String, idempotencyKey: String, durationMs: Int? = nil, runUrl: String? = nil, monthlyCostUsd: Double? = nil, findings: (critical: Int, high: Int)? = nil, sarif: [String: Any]? = nil, coverageLinePercent: Double? = nil) async throws -> CheckResultResponse {
        var body: [String: Any] = ["checkKey": checkKey, "checkVersion": checkVersion, "stage": stage, "status": status, "idempotencyKey": idempotencyKey]
        if let durationMs { body["durationMs"] = durationMs }
        if let runUrl { body["runUrl"] = runUrl }
        if let monthlyCostUsd { body["monthlyCostUsd"] = monthlyCostUsd }
        if let findings { body["findings"] = ["critical": findings.critical, "high": findings.high] }
        // Security scan checks only, instead of findings: the scanner's SARIF 2.1.0 log. V19 reads the findings itself.
        if let sarif { body["sarif"] = sarif }
        if let coverageLinePercent { body["coverage"] = ["linePercent": coverageLinePercent] }
        return try await post("/api/v1/checks/results", body: body)
    }

    /// GET /api/v1/pipelines/runs/{id} — poll a pipeline run's status.
    public func pipelineRun(id: String) async throws -> PipelineRunResponse {
        try await get("/api/v1/pipelines/runs/\(id)")
    }

    /// POST /api/v1/pipelines/runs/{id}/decide — vote on a paused stage.
    ///
    /// Pipeline gates default to `requiredApprovers=2`. A single call
    /// records ONE vote; `isTerminal` is true only when this call tipped
    /// the projected quorum and the run advanced.
    ///
    /// Required scope: `pipeline:trigger`.
    public func decideApproval(
        runId: String,
        decision: ApprovalDecision,
        reason: String? = nil,
        approverUserId: String? = nil
    ) async throws -> DecideApprovalResponse {
        var body: [String: Any] = ["decision": decision.rawValue]
        if let reason { body["reason"] = reason }
        if let approverUserId { body["approverUserId"] = approverUserId }
        return try await post("/api/v1/pipelines/runs/\(runId)/decide", body: body, extraHeaders: [:])
    }

    /// POST /api/v1/pipelines/runs — trigger a coding pipeline run.
    ///
    /// Pass `idempotencyKey` (UUID or any 8-255 char ASCII id) to make
    /// the call safely retryable: a duplicate call with the same key
    /// and body returns the cached response instead of firing twice.
    public func startCodingRun(
        instruction: String,
        repoRef: String,
        branchHint: String? = nil,
        metadata: [String: String] = [:],
        idempotencyKey: String? = nil
    ) async throws -> StartRunResponse {
        var body: [String: Any] = [
            "pipelineId": "ai_coding",
            "instruction": instruction,
            "repoRef": repoRef,
        ]
        if let branchHint { body["branchHint"] = branchHint }
        if !metadata.isEmpty { body["metadata"] = metadata }
        var extra: [String: String] = [:]
        if let idempotencyKey { extra["Idempotency-Key"] = idempotencyKey }
        return try await post("/api/v1/pipelines/runs", body: body, extraHeaders: extra)
    }

    // MARK: - Agent governance gateway (A10)

    /// POST /api/v1/governance/check — may an agent do this? Stores nothing. Scope: governance:read.
    public func checkAgentAction(actionKind: String, target: String, summary: String, environment: String = "unknown", agentName: String? = nil, changedFiles: [String] = []) async throws -> AgentPolicyResponse {
        try await post("/api/v1/governance/check", body: Self.agentAction(actionKind, target, summary, environment, agentName, changedFiles))
    }

    /// POST /api/v1/governance/requests — request approval for one exact action. Scope: governance:request.
    /// `model` and `tools` are optional change-passport facts; they never change what is approved.
    public func requestAgentApproval(actionKind: String, target: String, summary: String, environment: String = "unknown", agentName: String? = nil, changedFiles: [String] = [], model: String? = nil, tools: [String] = []) async throws -> AgentRequestResponse {
        var body = Self.agentAction(actionKind, target, summary, environment, agentName, changedFiles)
        if let model { body["model"] = model }
        if !tools.isEmpty { body["tools"] = tools }
        return try await post("/api/v1/governance/requests", body: body)
    }

    /// GET /api/v1/governance/requests/{id} — proceed only when `request.mayProceed` is true. Scope: governance:read.
    public func getAgentApproval(id: String) async throws -> AgentRequestResponse {
        try await get("/api/v1/governance/requests/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)")
    }

    /// POST /api/v1/governance/requests/{id}/outcome — outcome: succeeded | failed | abandoned. Scope: governance:request.
    public func recordAgentOutcome(id: String, outcome: String, detail: String? = nil) async throws -> AgentRequestResponse {
        var body: [String: Any] = ["outcome": outcome]
        if let detail { body["detail"] = detail }
        return try await post("/api/v1/governance/requests/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)/outcome", body: body)
    }

    /// POST /api/v1/governance/requests/{id}/credentials — one short-lived OpenID Connect token (subject
    /// `org:<workspace>:env:<slug>:agent`) for a person-approved deploy, infra_change, data_migration or
    /// run_command in a named environment. Scope: `governance:request`.
    public func getAgentCredentials(id: String, audience: String? = nil) async throws -> AgentCredentialsResponse {
        var body: [String: Any] = [:]
        if let audience { body["audience"] = audience }
        return try await post("/api/v1/governance/requests/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)/credentials", body: body)
    }

    private static func agentAction(_ kind: String, _ target: String, _ summary: String, _ env: String, _ agentName: String?, _ changedFiles: [String]) -> [String: Any] {
        var body: [String: Any] = ["actionKind": kind, "target": target, "summary": summary, "environment": env]
        if let agentName { body["agentName"] = agentName }
        if !changedFiles.isEmpty { body["changedFiles"] = changedFiles }
        return body
    }

    // MARK: - Webhook signature verification

    /// Verify an inbound webhook delivery's HMAC-SHA256 signature.
    ///
    /// Canonical signed payload is `"<timestampSec>.<rawBody>"`, matching
    /// the platform's `signWebhookPayload` helper. Returns `true` only
    /// when both the signature matches AND the timestamp is within the
    /// tolerance window (default ±5 minutes — guards against replay).
    public static func verifyWebhookSignature(
        rawBody: String,
        signatureHex: String,
        timestampSec: Int,
        secret: String,
        toleranceSec: Int = 300,
        now: Date = Date()
    ) -> Bool {
        let nowSec = Int(now.timeIntervalSince1970)
        let skew = abs(nowSec - timestampSec)
        guard skew <= toleranceSec else { return false }

        let payload = "\(timestampSec).\(rawBody)"
        guard
            let payloadData = payload.data(using: .utf8),
            let secretData = secret.data(using: .utf8),
            let expectedBytes = hmacSha256Hex(key: secretData, message: payloadData) as String?
        else { return false }

        return constantTimeEqual(expectedBytes, signatureHex)
    }

    // MARK: - V19 Hosting

    /// POST /api/v1/hosting/apps/{app}/deployments — deploy a folder (a gzip'd tar without a top folder, at most
    /// 50 MB) to the app's preview server at its own HTTPS address. Scope: deploy:request. Pass an `idempotencyKey`
    /// (8–200 characters, e.g. the CI run id) so a retried upload of the same folder returns the first deployment.
    public func deployHostingFolder(app: String, archive: Data, message: String? = nil, idempotencyKey: String? = nil) async throws -> HostingFolderDeploymentResponse {
        let escaped = app.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_"))) ?? app
        var req = URLRequest(url: URL(string: "\(baseUrl.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")))/api/v1/hosting/apps/\(escaped)/deployments")!)
        req.httpMethod = "POST"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("application/gzip", forHTTPHeaderField: "Content-Type")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        if let message, !message.isEmpty { req.setValue(String(message.prefix(120)), forHTTPHeaderField: "X-V19-Message") }
        if let idempotencyKey, !idempotencyKey.isEmpty { req.setValue(idempotencyKey, forHTTPHeaderField: "Idempotency-Key") }
        req.httpBody = archive
        return try await execute(req)
    }

    /// GET /api/v1/hosting/deployments/{id} — status, address and log lines after `after` of one folder deployment.
    public func getHostingDeployment(id: String, after: String? = nil) async throws -> HostingDeploymentStatusResponse {
        if let after { return try await get("/api/v1/hosting/deployments/\(id)", query: ["after": after]) }
        return try await get("/api/v1/hosting/deployments/\(id)")
    }

    /// GET /api/v1/hosting/apps/{app}/canary — each environment's gradual-rollout setting and the release rolling
    /// out there now, with its requests, server errors and p95 against the live version. Scope: deploy:request.
    public func getHostingCanary(app: String) async throws -> HostingCanaryStatusResponse {
        return try await get("/api/v1/hosting/apps/\(app)/canary")
    }

    /// POST /api/v1/hosting/apps/{app}/canary — "advance", "promote" or "rollback" the environment's running
    /// gradual rollout. Audited. Scope: deploy:request (explicit).
    public func actOnHostingCanary(app: String, environment: String, action: String) async throws -> HostingCanaryActionResponse {
        return try await post("/api/v1/hosting/apps/\(app)/canary", body: ["environment": environment, "action": action])
    }

    /// GET /api/v1/hosting/apps — every hosted app with its environments, their address and the release live in each. Scope: `hosting:read`.
    public func listHostingApps() async throws -> HostingAppsResponse {
        try await get("/api/v1/hosting/apps")
    }

    /// GET /api/v1/hosting/apps/{app}/releases — releases newest first: state (live, rolling_out, building, failed, replaced, removed), commit, who started it and health. Scope: `hosting:read`.
    public func listHostingReleases(app: String, environment: String? = nil, limit: Int? = nil) async throws -> HostingReleasesResponse {
        var query: [String: String] = [:]
        if let environment { query["environment"] = environment }
        if let limit { query["limit"] = String(limit) }
        return try await get("/api/v1/hosting/apps/\(app)/releases", query: query)
    }

    /// GET /api/v1/hosting/apps/{app}/releases/{id} — one release: state, address, health, what changed (from GitHub) and why it failed. Scope: `hosting:read`.
    public func getHostingRelease(app: String, releaseId: String) async throws -> HostingReleaseDetailResponse {
        try await get("/api/v1/hosting/apps/\(app)/releases/\(releaseId)")
    }

    /// GET /api/v1/hosting/apps/{app}/logs — runtime output (kind "runtime") or logged requests (kind "requests"), oldest first. Pass the previous page's `cursor` as `after` to follow new lines. Scope: `hosting:read`.
    public func readHostingLogs(app: String, kind: String = "runtime", environment: String? = nil, level: String? = nil, status: String? = nil, find: String? = nil, after: String? = nil, lines: Int? = nil) async throws -> HostingLogsResponse {
        var query: [String: String] = ["kind": kind]
        if let environment { query["environment"] = environment }
        if let level { query["level"] = level }
        if let status { query["status"] = status }
        if let find { query["find"] = find }
        if let after { query["after"] = after }
        if let lines { query["lines"] = String(lines) }
        return try await get("/api/v1/hosting/apps/\(app)/logs", query: query)
    }

    /// GET /api/v1/hosting/apps/{app}/env — what each environment of the app starts with: plain values and where they come from; V19 secrets by name only (`secret` true, `value` nil). Scope: `hosting:read`.
    public func listHostingEnv(app: String) async throws -> HostingEnvResponse {
        try await get("/api/v1/hosting/apps/\(app)/env")
    }

    /// GET /api/v1/hosting/apps/{app}/domains — where each environment's custom domains stand: the step, the exact DNS records to add, change or remove, the www/bare partner worth adding and HTTPS. Read-only. Scope: `hosting:read`.
    public func listHostingDomains(app: String) async throws -> HostingDomainsResponse {
        try await get("/api/v1/hosting/apps/\(app)/domains")
    }

    /// POST /api/v1/hosting/apps/{app}/env — add or change one app variable in one environment (slug, name or id) or "*" for every environment. A credential-looking name or value is refused unless `plain` is true (credentials belong in V19 Secrets). Applies from the next deploy. Scope: `hosting:variables`, key of an owner or admin.
    public func setHostingVariable(app: String, key: String, value: String, environment: String, plain: Bool = false) async throws -> HostingVariableChangeResponse {
        try await post("/api/v1/hosting/apps/\(app)/env", body: ["key": key, "value": value, "environment": environment, "plain": plain])
    }

    /// POST /api/v1/hosting/apps/{app}/releases — promote: run the release live in `from` (nil: the nearest environment below `to` that has one) in `to`, the same commit, as a governed deploy acting as the key's owner. Every gate applies; no emergency bypass. A 409 `deploy_approval_required` means people were asked to approve: call again with the same `idempotencyKey` once they have. Scope: `deploy:request` (explicit).
    public func promoteHostingRelease(app: String, to: String, from: String? = nil, changeTicket: String? = nil, idempotencyKey: String) async throws -> HostingReleaseStartResponse {
        var body: [String: Any] = ["to": to]
        if let from { body["from"] = from }
        if let changeTicket { body["changeTicket"] = changeTicket }
        return try await post("/api/v1/hosting/apps/\(app)/releases", body: body, extraHeaders: ["Idempotency-Key": idempotencyKey])
    }

    /// POST /api/v1/hosting/apps/{app}/releases/{id}/cancel — cancel a release still in progress (queued, building, downloading its image or starting). The version serving now keeps serving; a build already running finishes first and nothing it built starts. Never starts, approves or rolls back anything. Scope: `deploy:request` (explicit).
    public func cancelHostingRelease(app: String, releaseId: String, note: String? = nil) async throws -> HostingReleaseCancelResponse {
        var body: [String: Any] = [:]
        if let note { body["note"] = note }
        return try await post("/api/v1/hosting/apps/\(app)/releases/\(releaseId)/cancel", body: body)
    }

    /// POST /api/v1/hosting/apps/{app}/releases — redeploy the branch live in `environment` (or `ref`), e.g. so changed variables apply. Same rules as `promoteHostingRelease`. Scope: `deploy:request` (explicit).
    public func redeployHostingApp(app: String, environment: String, ref: String? = nil, changeTicket: String? = nil, idempotencyKey: String) async throws -> HostingReleaseStartResponse {
        var body: [String: Any] = ["environment": environment]
        if let ref { body["ref"] = ref }
        if let changeTicket { body["changeTicket"] = changeTicket }
        return try await post("/api/v1/hosting/apps/\(app)/releases", body: body, extraHeaders: ["Idempotency-Key": idempotencyKey])
    }

    /// DELETE /api/v1/hosting/apps/{app}/env?key=&environment= — remove one app variable from one environment or "*". Scope: `hosting:variables`.
    public func removeHostingVariable(app: String, key: String, environment: String) async throws -> HostingVariableChangeResponse {
        var components = URLComponents(url: baseUrl.appendingPathComponent("/api/v1/hosting/apps/\(app)/env"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "key", value: key), URLQueryItem(name: "environment", value: environment)]
        guard let url = components?.url else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    /// POST /api/v1/hosting/apps/{app}/env — add or change one app variable only previews get: every preview (`branch` nil) or only pull-request previews from `branch`. Plain values; the same credential check applies. Scope: `hosting:variables`, key of an owner or admin.
    public func setHostingPreviewVariable(app: String, key: String, value: String, branch: String? = nil, plain: Bool = false) async throws -> HostingVariableChangeResponse {
        var body: [String: Any] = ["key": key, "value": value, "preview": true, "plain": plain]
        if let branch { body["branch"] = branch }
        return try await post("/api/v1/hosting/apps/\(app)/env", body: body)
    }

    /// DELETE /api/v1/hosting/apps/{app}/env — remove one preview variable (`branch` nil: the one for every preview). Scope: `hosting:variables`.
    public func removeHostingPreviewVariable(app: String, key: String, branch: String? = nil) async throws -> HostingVariableChangeResponse {
        var components = URLComponents(url: baseUrl.appendingPathComponent("/api/v1/hosting/apps/\(app)/env"), resolvingAgainstBaseURL: false)
        var items = [URLQueryItem(name: "key", value: key), URLQueryItem(name: "preview", value: "1")]
        if let branch { items.append(URLQueryItem(name: "branch", value: branch)) }
        components?.queryItems = items
        guard let url = components?.url else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    /// GET /api/v1/hosting/shared-variables — the workspace's shared variables: one plain value linked to many apps. Scope: `hosting:read`.
    public func listHostingSharedVariables() async throws -> HostingSharedVariablesResponse {
        try await get("/api/v1/hosting/shared-variables")
    }

    /// POST /api/v1/hosting/shared-variables — add or replace one shared variable linked to these app slugs. `environment`: a slug, "*" or "preview". Scope: `hosting:variables`, key of an owner or admin.
    public func setHostingSharedVariable(key: String, value: String, apps: [String], environment: String = "*", plain: Bool = false) async throws -> HostingSharedVariableChangeResponse {
        try await post("/api/v1/hosting/shared-variables", body: ["key": key, "value": value, "apps": apps, "environment": environment, "plain": plain])
    }

    /// DELETE /api/v1/hosting/shared-variables — remove one shared variable. Scope: `hosting:variables`.
    public func removeHostingSharedVariable(key: String, environment: String = "*") async throws -> HostingSharedVariableRemovedResponse {
        var components = URLComponents(url: baseUrl.appendingPathComponent("/api/v1/hosting/shared-variables"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "key", value: key), URLQueryItem(name: "environment", value: environment)]
        guard let url = components?.url else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "DELETE"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    /// GET /api/v1/flags — every V19 flag with what each environment serves and any change in flight. To read flag values in an app, use the OpenFeature OFREP provider. Scope: `flags:read`.
    public func listFlags() async throws -> V19FlagsResponse {
        try await get("/api/v1/flags")
    }

    /// POST /api/v1/flags/flips — ask to change what a V19 flag serves in one environment, as the key's owner. Each step (e.g. steps [10, 50, 100]) passes the environment's freezes, change window, approvals and staged rollout; one approval covers every step. Scope: `flags:flip`.
    public func requestFlagChange(flagKey: String, environment: String, enabled: Bool, reason: String, onVariant: String? = nil, steps: [Int]? = nil, stepMinutes: Int? = nil, autoRevert: Bool? = nil, scheduledFor: String? = nil, idempotencyKey: String? = nil) async throws -> V19FlagChangeResponse {
        var body: [String: Any] = ["flagKey": flagKey, "environment": environment, "enabled": enabled, "reason": reason]
        if let onVariant { body["onVariant"] = onVariant }
        if let steps { body["steps"] = steps }
        if let stepMinutes { body["stepMinutes"] = stepMinutes }
        if let autoRevert { body["autoRevert"] = autoRevert }
        if let scheduledFor { body["scheduledFor"] = scheduledFor }
        if let idempotencyKey { return try await post("/api/v1/flags/flips", body: body, extraHeaders: ["Idempotency-Key": idempotencyKey]) }
        return try await post("/api/v1/flags/flips", body: body)
    }

    /// POST /api/v1/flags/signals — report release health ("healthy", "degraded" or "unhealthy"). "unhealthy" returns V19 flag changes rolling out there (or finished within the hour) with automatic revert on to what they served before. Scope: `flags:flip`.
    public func reportFlagHealth(environment: String, verdict: String, reasons: [String] = [], flagKeys: [String] = []) async throws -> V19FlagHealthResponse {
        var body: [String: Any] = ["environment": environment, "verdict": verdict]
        if !reasons.isEmpty { body["reasons"] = reasons }
        if !flagKeys.isEmpty { body["flagKeys"] = flagKeys }
        return try await post("/api/v1/flags/signals", body: body)
    }

    // MARK: - Internal HTTP

    private func get<T: Decodable>(_ path: String) async throws -> T {
        var req = URLRequest(url: baseUrl.appendingPathComponent(path))
        req.httpMethod = "GET"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    private func get<T: Decodable>(_ path: String, query: [String: String]) async throws -> T {
        var components = URLComponents(url: baseUrl.appendingPathComponent(path), resolvingAgainstBaseURL: false)
        components?.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        guard let url = components?.url else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        return try await execute(req)
    }

    private func post<T: Decodable>(
        _ path: String,
        body: [String: Any],
        extraHeaders: [String: String] = [:],
        method: String = "POST"
    ) async throws -> T {
        var req = URLRequest(url: baseUrl.appendingPathComponent(path))
        req.httpMethod = method
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("VisionXIXLabs-Swift/1.0", forHTTPHeaderField: "User-Agent")
        for (k, v) in extraHeaders { req.setValue(v, forHTTPHeaderField: k) }
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        return try await execute(req)
    }

    private func execute<T: Decodable>(_ req: URLRequest) async throws -> T {
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse else {
            throw VXLError.invalidResponse
        }

        if http.statusCode == 429 {
            let retry = http.value(forHTTPHeaderField: "Retry-After").flatMap(Int.init)
            throw VXLError.rateLimited(retryAfterSeconds: retry)
        }
        guard (200...299).contains(http.statusCode) else {
            // Try to extract the closed-union error code.
            if let envelope = try? JSONDecoder().decode(ErrorEnvelope.self, from: data) {
                throw VXLError.apiError(
                    status: http.statusCode,
                    code: envelope.error,
                    message: envelope.message
                )
            }
            throw VXLError.httpError(status: http.statusCode)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    // MARK: - HMAC helpers

    private static func hmacSha256Hex(key: Data, message: Data) -> String {
        let mac = HMAC<SHA256>.authenticationCode(for: message, using: SymmetricKey(data: key))
        return mac.map { String(format: "%02x", $0) }.joined()
    }

    /// Length-safe + constant-time hex string compare.
    private static func constantTimeEqual(_ a: String, _ b: String) -> Bool {
        let aLower = a.lowercased()
        let bLower = b.lowercased()
        guard aLower.utf8.count == bLower.utf8.count else { return false }
        var diff: UInt8 = 0
        for (x, y) in zip(aLower.utf8, bLower.utf8) {
            diff |= x ^ y
        }
        return diff == 0
    }
}

// MARK: - Response types (closed-union match for the platform)

public struct WhoamiResponse: Decodable {
    public let ok: Bool
    public let apiKey: ApiKeyInfo
    public let organization: OrganizationInfo
    public let quota: QuotaInfo
    public let serverTimeSec: Int

    public struct ApiKeyInfo: Decodable {
        public let id: String
        public let env: String
        public let scopes: [String]
    }
    public struct OrganizationInfo: Decodable {
        public let id: String
        public let planTier: String
    }
    public struct QuotaInfo: Decodable {
        public let monthlyLimit: Int?
        public let currentCalls: Int
        public let remaining: Int?
        public let ratio: Double?
        public let nearLimit: Bool
    }
}

public struct PolicyProposalResponse: Decodable {
    public struct Request: Decodable { public let id: String; public let status: String; public let loosens: Bool; public let existing: Bool }
    public let ok: Bool
    public let unchanged: Bool?
    public let request: Request?
}

public struct PolicyRequestResponse: Decodable {
    public struct Request: Decodable { public let id: String; public let status: String; public let loosens: Bool }
    public let ok: Bool
    public let request: Request
}

public struct WorkspaceConfigResponse: Decodable {
    public struct Environment: Decodable { public let slug: String; public let name: String; public let tier: String; public let tags: [String] }
    public struct VariableSet: Decodable { public let slug: String; public let name: String; public let selector: String; public let version: Int }
    public struct Variable: Decodable { public let key: String; public let value: String; public let version: Int; public let scope: String; public let set: String?; public let environment: String? }
    public let ok: Bool
    public let environments: [Environment]
    public let variableSets: [VariableSet]
    public let variables: [Variable]
}

public struct EnvironmentVariablesResponse: Decodable {
    public struct Environment: Decodable { public let slug: String; public let name: String }
    public let ok: Bool
    public let environment: Environment
    /// Resolved plain configuration. Never secrets.
    public let variables: [String: String]
    /// "workspace", "set" or "environment" per key.
    public let sources: [String: String]
    /// SHA-256 fingerprint of the resolved set.
    public let digest: String
    public let count: Int
    public struct Conflict: Decodable { public let key: String; public let sets: [String] }
    /// Keys that matching variable sets define differently; nil when none.
    public let conflicts: [Conflict]?
    public struct SecretRef: Decodable { public let provider: String; public let path: String; public let field: String? }
    /// Variables whose value is a secret reference; V19 never resolves them.
    public let secretRefs: [String: SecretRef]?
}

public struct FreezeDeploymentsResponse: Decodable {
    public let ok: Bool
    public let environments: [String]?
    public let skipped: [String]?
    public let endsAt: String?
    public let duplicate: Bool?
}

public struct DeploymentStatus: Decodable {
    public let id: String
    public let environmentId: String
    public let repositoryFullName: String
    public let sourceRef: String
    public let sourceCommitSha: String
    public let workflowUrl: String?
    public let source: String
    public let status: String
    public let conclusion: String?
    public let rollbackStatus: String?
    /// Failed-job re-runs V19 started on its own (environment tag `auto-retry:N`).
    public let autoRetries: Int?
    public let completedAt: String?
    public let createdAt: String
}

public struct DeploymentControlResponse: Decodable {
    public struct Data: Decodable {
        public let id: String
        public let action: String
        public let status: String
    }
    public let ok: Bool
    public let data: Data
}

public struct ConfigContractsResponse: Decodable {
    public struct Contract: Decodable { public let target: String; public let format: String; public let maxBytes: Int?; public let maxEntries: Int?; public let fieldCount: Int?; public let fieldDelimiter: String; public let requiredKeys: [String]; public let maxGrowthPercent: Int?; public let updatedAt: String }
    public let ok: Bool
    public let data: [Contract]
}

public struct ConfigContractResponse: Decodable {
    public struct Data: Decodable { public let target: String; public let format: String }
    public let ok: Bool
    public let data: Data
}

public struct ConfigContractRemovedResponse: Decodable {
    public struct Data: Decodable { public let removed: String }
    public let ok: Bool
    public let data: Data
}

public struct PrivilegedAccessResponse: Decodable {
    public struct Grant: Decodable { public let id: String; public let userId: String; public let userLabel: String; public let role: String; public let reason: String; public let ticket: String?; public let minutes: Int; public let status: String; public let breakGlass: Bool; public let requestedAt: String; public let decidedByUserId: String?; public let activatedAt: String?; public let expiresAt: String?; public let endedAt: String?; public let reviewedAt: String?; public let needsReview: Bool }
    public struct Policy: Decodable { public let enabled: Bool; public let maxMinutes: Int; public let allowedRoles: [String]; public let breakGlass: Bool; public let requireTicket: Bool }
    public struct Payload: Decodable { public let policy: Policy; public let grants: [Grant] }
    public let ok: Bool
    public let data: Payload
}

public struct AuditRetentionResponse: Decodable {
    public struct Policy: Decodable { public let retentionDays: Int?; public let pendingRetentionDays: Int?; public let pendingEffectiveAt: String?; public let requireStreamed: Bool; public let lastRunAt: String?; public let lastRunPurged: Int }
    public struct Hold: Decodable { public let id: String; public let name: String; public let reason: String; public let matter: String?; public let fromDate: String?; public let toDate: String?; public let createdAt: String; public let releasedAt: String?; public let active: Bool }
    public struct Seals: Decodable { public let total: Int; public let purged: Int; public let oldestKeptFrom: String? }
    public struct Next: Decodable { public let cutoff: String?; public let windows: Int; public let held: Int; public let stoppedBy: String }
    public struct Payload: Decodable { public let policy: Policy; public let holds: [Hold]; public let activeHoldCount: Int; public let seals: Seals; public let next: Next; public let signingKeyConfigured: Bool }
    public let ok: Bool
    public let data: Payload
}

public struct EvidenceSchedulesResponse: Decodable {
    public struct Schedule: Decodable { public let id: String; public let name: String; public let framework: String; public let cadence: String; public let destinationStream: String?; public let enabled: Bool; public let nextRunAt: String; public let lastRunAt: String?; public let lastStatus: String?; public let lastError: String? }
    public struct Delivery: Decodable { public let id: String; public let scheduleId: String; public let scheduleName: String; public let framework: String; public let period: String; public let from: String; public let to: String; public let digest: String?; public let signed: Bool; public let status: String; public let objectKey: String?; public let error: String?; public let trigger: String; public let createdAt: String }
    public struct Payload: Decodable { public let schedules: [Schedule]; public let deliveries: [Delivery]; public let destinations: [String] }
    public let ok: Bool
    public let data: Payload
}

public struct AccessReviewsResponse: Decodable {
    public struct Progress: Decodable { public let total: Int; public let decided: Int; public let keep: Int; public let revoke: Int; public let change: Int; public let percent: Int }
    public struct Campaign: Decodable { public let id: String; public let name: String; public let status: String; public let dueAt: String?; public let completedAt: String?; public let digest: String?; public let signed: Bool; public let scheduled: Bool?; public let progress: Progress }
    /// The recurring schedule; nil when none was ever set. cadence: monthly | quarterly | semiannual | annual.
    public struct Schedule: Decodable { public let enabled: Bool; public let cadence: String; public let dueDays: Int; public let unusedDays: Int; public let nextRunAt: String?; public let lastRunAt: String?; public let lastStatus: String?; public let lastCampaignId: String? }
    public struct Payload: Decodable { public let campaigns: [Campaign]; public let schedule: Schedule? }
    public let ok: Bool
    public let data: Payload
}

public struct AuditStreamsResponse: Decodable {
    public struct Stream: Decodable { public let name: String; public let kind: String; public let url: String; public let site: String?; public let config: [String: String]?; public let issuer: String?; public let subject: String?; public let label: String?; public let verification: String?; public let enabled: Bool; public let hasToken: Bool; public let deliveredThrough: String; public let deliveredCount: Int; public let consecutiveFailures: Int; public let lastDeliveredAt: String?; public let lastError: String? }
    public let ok: Bool
    public let data: [Stream]
}

public struct AuditStreamResponse: Decodable {
    public struct Data: Decodable { public let name: String; public let kind: String; public let enabled: Bool; public let hasToken: Bool; public let subject: String? }
    public let ok: Bool
    public let data: Data
}

public struct AuditStreamTestResponse: Decodable {
    public struct Data: Decodable { public let accepted: Bool; public let eventId: String }
    public let ok: Bool
    public let data: Data
}

public struct AuditStreamRemovedResponse: Decodable {
    public struct Data: Decodable { public let removed: String }
    public let ok: Bool
    public let data: Data
}

public struct DeploymentOutputsResponse: Decodable {
    public struct Previous: Decodable { public let id: String; public let environmentId: String; public let outputs: [String: String] }
    public struct Data: Decodable { public let id: String; public let environmentId: String?; public let outputs: [String: String]; public let promotedFrom: Previous? }
    public let ok: Bool
    public let data: Data
}

public struct DeploymentAnnotationsResponse: Decodable {
    public struct Note: Decodable { public let id: String; public let kind: String; public let text: String; public let url: String?; public let at: String; public let apiKeyId: String?; public let userId: String? }
    public struct Data: Decodable { public let id: String; public let tags: [String]; public let notes: [Note] }
    public let ok: Bool
    public let data: Data
}

public struct TaggedDeploymentsResponse: Decodable {
    public struct Deployment: Decodable { public let id: String; public let environmentId: String; public let repositoryFullName: String; public let sourceRef: String?; public let sourceCommitSha: String?; public let status: String; public let conclusion: String?; public let tags: [String]; public let createdAt: String; public let completedAt: String? }
    public let ok: Bool
    public let data: [Deployment]
}

public struct V19ChangeTicket: Decodable {
    public struct Standing: Decodable { public let mayDeployNow: Bool; public let waitingFor: String?; public let final: Bool; public let reason: String }
    public let id: String; public let key: String; public let title: String; public let environment: String; public let state: String; public let phase: String
    public let risk: String; public let riskReasons: [String]; public let changeType: String; public let requiredApprovals: Int; public let approvals: Int
    public let windowStart: String; public let windowEnd: String; public let yours: Bool; public let standing: Standing; public let url: String
}

public struct V19ChangeTicketRaisedResponse: Decodable {
    public struct Data: Decodable { public let ticket: V19ChangeTicket; public let reused: Bool }
    public let ok: Bool
    public let data: Data
}

public struct V19ChangeTicketResponse: Decodable {
    public struct Data: Decodable { public let ticket: V19ChangeTicket }
    public let ok: Bool
    public let data: Data
}

public struct V19ChangeTicketListResponse: Decodable {
    public struct Data: Decodable { public let tickets: [V19ChangeTicket] }
    public let ok: Bool
    public let data: Data
}

public struct V19ChangeTicketWithdrawnResponse: Decodable {
    public struct Data: Decodable { public let state: String }
    public let ok: Bool
    public let data: Data
}

public struct DeploySlot: Decodable {
    public let id: String; public let environment: String; public let title: String; public let repository: String?; public let ref: String?; public let note: String?
    public let startsAt: String; public let endsAt: String; public let opensAt: String; public let bookedBy: String; public let yours: Bool; public let openNow: Bool
}

public struct DeploySlotsResponse: Decodable {
    public struct Environment: Decodable { public let slug: String; public let name: String; public let slotRequired: Bool }
    public struct NextSlot: Decodable { public let id: String; public let opensAt: String }
    public struct Standing: Decodable { public let slotRequired: Bool; public let mayDeployNow: Bool; public let message: String; public let yourOpenSlot: String?; public let yourNextSlot: NextSlot? }
    public struct Opening: Decodable { public let startsAt: String; public let endsAt: String }
    public struct Data: Decodable { public let environment: Environment; public let standing: Standing; public let slots: [DeploySlot]; public let openings: [Opening]; public let readAt: String }
    public let ok: Bool
    public let data: Data
}

public struct DeploySlotBookedResponse: Decodable {
    public struct Data: Decodable { public let slot: DeploySlot; public let verdict: String; public let warnings: [String]; public let reused: Bool }
    public let ok: Bool
    public let data: Data
}

public struct DeploySlotChangedResponse: Decodable {
    public struct Data: Decodable { public let slot: DeploySlot; public let changed: [String]; public let verdict: String?; public let warnings: [String] }
    public let ok: Bool
    public let data: Data
}

public struct DeploySlotEndedResponse: Decodable {
    public struct Data: Decodable { public let slot: DeploySlot; public let ended: Bool; public let freedMinutes: Int }
    public let ok: Bool
    public let data: Data
}

public struct DeploySlotCancelledResponse: Decodable {
    public struct Data: Decodable { public let id: String; public let cancelled: Bool }
    public let ok: Bool
    public let data: Data
}

public struct DeployLaneTurnResponse: Decodable {
    public struct Holder: Decodable { public let actor: String; public let repository: String; public let ref: String?; public let source: String; public let minutes: Int }
    public struct Data: Decodable { public let status: String; public let claimId: String?; public let lane: String; public let position: Int?; public let ahead: Int; public let holder: Holder?; public let alreadyHolding: Bool; public let message: String }
    public let ok: Bool
    public let data: Data
}

public struct DeployLaneFinishedResponse: Decodable {
    public struct Data: Decodable { public let ended: Int }
    public let ok: Bool
    public let data: Data
}

public struct CertificatesResponse: Decodable {
    public struct Certificate: Decodable { public let name: String; public let source: String; public let host: String?; public let port: Int?; public let environment: String?; public let warnDays: Int; public let subject: String; public let issuer: String; public let sans: [String]; public let fingerprint256: String; public let notAfter: String; public let chainComplete: Bool; public let trusted: Bool?; public let level: String; public let daysLeft: Int; public let lastError: String? }
    public let ok: Bool
    public let data: [Certificate]
}

public struct CertificateResponse: Decodable {
    public struct Data: Decodable { public let name: String; public let source: String; public let notAfter: String; public let level: String; public let daysLeft: Int }
    public let ok: Bool
    public let data: Data
}

public struct RunbookRunStartedResponse: Decodable {
    public struct Data: Decodable { public let id: String; public let status: String; public let requiredApprovals: Int }
    public let ok: Bool
    public let data: Data
}

public struct RunbookRunsResponse: Decodable {
    public struct Run: Decodable { public let id: String; public let runbookKey: String; public let runbookTitle: String; public let environment: String; public let reason: String; public let requestedBy: String; public let requiredApprovals: Int; public let approvals: Int; public let status: String; public let conclusion: String?; public let workflowUrl: String?; public let createdAt: String; public let expiresAt: String }
    public let ok: Bool
    public let data: [Run]
}

public struct DeploymentBadgeInfo: Decodable { public let repository: String; public let environment: String; public let label: String; public let url: String; public let markdown: String; public let createdAt: String }

public struct UsageRecordInfo: Decodable {
    public let id: String
    public let createdAt: String
    public let provider: String?
    public let model: String?
    public let status: String
    public let inputTokens: Int
    public let outputTokens: Int
    public let settledCents: Int?
}

public struct UsageRecordsPage: Decodable {
    public let month: String
    public let offset: Int
    public let hasMore: Bool
    public let rows: [UsageRecordInfo]
}

public struct UsageRecordsResponse: Decodable {
    public let ok: Bool
    public let data: UsageRecordsPage
}

public struct BadgesResponse: Decodable {
    public let ok: Bool
    public let data: [DeploymentBadgeInfo]
}

public struct BadgeResponse: Decodable {
    public let ok: Bool
    public let data: DeploymentBadgeInfo
}

public struct BadgeRevokedResponse: Decodable {
    public struct Data: Decodable { public let revoked: String }
    public let ok: Bool
    public let data: Data
}

public struct CertificateArchivedResponse: Decodable {
    public struct Data: Decodable { public let archived: String }
    public let ok: Bool
    public let data: Data
}

public struct DowntimeAvoidedResponse: Decodable {
    public struct Part: Decodable { public let count: Int; public let value: Double; public let formula: String }
    public struct Data: Decodable { public let costPerHour: Double; public let outageHours: Double; public let changeFailureRate: Double; public let stopped: Part; public let contained: Part; public let total: Double; public let disclaimer: String }
    public let ok: Bool
    public let data: Data
}

public struct DeployCredentialsResponse: Decodable {
    public struct Data: Decodable { public let token: String; public let expiresAt: String; public let subject: String; public let audience: String; public let issuer: String; public let deploymentId: String? }
    public let ok: Bool
    public let data: Data
}

public struct RegulatorPackResponse: Decodable {
    public struct Control: Decodable { public let key: String; public let reference: String; public let requirement: String; public let covered: Int; public let population: Int; public let percent: Double?; public let exceptions: [String] }
    public struct Data: Decodable { public let framework: String; public let frameworkName: String; public let from: String; public let to: String; public let controls: [Control]; public let digest: String; public let truncated: Bool; public let disclaimer: String }
    public let ok: Bool
    public let data: Data
}

public struct SloReportResponse: Decodable {
    public struct Rollback: Decodable { public let deploymentExecutionId: String; public let services: [String] }
    public struct Data: Decodable { public let recorded: Int; public let rollbackRecommended: Rollback? }
    public let ok: Bool
    public let data: Data
}

public struct ErrorBudgetResponse: Decodable {
    public struct Service: Decodable { public let service: String; public let availability: Double; public let remainingBudget: Double; public let lastHourBurnRate: Double?; public let verdict: String }
    public struct Data: Decodable { public let environment: String; public let target: Double; public let windowDays: Int; public let gate: Bool; public let verdict: String; public let deploysBlocked: Bool; public let exhausted: [String]; public let fastBurning: [String]; public let services: [Service] }
    public let ok: Bool
    public let data: Data
}

/// Any JSON value, as returned by the V19 Watch management endpoints.
public indirect enum WatchJSON: Decodable {
    case null, bool(Bool), number(Double), string(String), array([WatchJSON]), object([String: WatchJSON])
    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([WatchJSON].self) { self = .array(v) }
        else { self = .object(try c.decode([String: WatchJSON].self)) }
    }
}

public struct WatchSignalResponse: Decodable {
    public struct Release: Decodable { public let executionId: String; public let commitSha: String?; public let liveSince: String }
    public struct Probes: Decodable { public let runs: Int; public let failed: Int; public let p95Ms: Int? }
    public struct Traffic: Decodable { public let requests: Int; public let errors: Int; public let p95Ms: Int? }
    public struct Service: Decodable { public let serviceId: String; public let service: String; public let environmentId: String; public let repositoryFullName: String; public let verdict: String; public let reasons: [String]; public let release: Release?; public let probes: Probes; public let traffic: Traffic?; public let checkedAt: String }
    public struct Data: Decodable { public let overall: String; public let services: [Service] }
    public let ok: Bool
    public let data: Data
}

public struct SloHealthResponse: Decodable {
    public struct Service: Decodable { public let service: String; public let availability: Double; public let remainingBudgetPercent: Double?; public let burnRate: Double?; public let lastHourBurnRate: Double?; public let verdict: String; public let lastResetAt: String? }
    public struct Reset: Decodable { public let service: String; public let resetAt: String; public let reason: String }
    public struct Environment: Decodable { public let environment: String; public let tier: String; public let target: Double; public let windowDays: Int; public let gate: Bool; public let verdict: String; public let deploysBlocked: Bool; public let services: [Service]; public let resets: [Reset] }
    public struct Data: Decodable { public let environments: [Environment]; public let truncated: Int }
    public let ok: Bool
    public let data: Data
}

public struct ErrorBudgetResetResponse: Decodable {
    public struct Data: Decodable { public let environment: String; public let service: String; public let resetAt: String; public let wasExhausted: Bool; public let verdict: String?; public let deploysBlocked: Bool? }
    public let ok: Bool
    public let data: Data
}

/// One folder deployment made with deployHostingFolder (`vxl host deploy`).
public struct HostingFolderDeployment: Decodable {
    public let id: String
    public let appId: String
    public let appSlug: String
    public let slot: String
    /// pending | building | pulling | starting | healthy | failed | removed
    public let status: String
    public let reason: String?
    /// Its own HTTPS address, or nil while the server has no public IP.
    public let url: String?
    public let sha256: String
    public let label: String
    public let createdAt: String
    public let finishedAt: String?
    public let removedAt: String?
}

public struct HostingFolderDeploymentResponse: Decodable {
    public let ok: Bool
    public let data: HostingFolderDeployment
}

public struct HostingDeploymentLogLine: Decodable {
    public let id: String
    public let stream: String
    public let text: String
    public let at: String
}

public struct HostingDeploymentStatusResponse: Decodable {
    public struct Payload: Decodable {
        public let deployment: HostingFolderDeployment
        public let logs: [HostingDeploymentLogLine]
    }
    public let ok: Bool
    public let data: Payload
}

public struct HostingCanaryVersion: Decodable {
    public let requests: Int
    public let errors: Int
    public let errorRate: Double?
    public let p95Ms: Int?
}

public struct HostingCanaryStatusResponse: Decodable {
    public struct Named: Decodable { public let id: String; public let name: String; public let slug: String }
    public struct Policy: Decodable { public let steps: [Int]; public let stepMinutes: Int?; public let autoRollback: Bool }
    public struct Summary: Decodable { public let canary: HostingCanaryVersion; public let stable: HostingCanaryVersion; public let minutes: Int; public let servedShare: Double? }
    public struct Canary: Decodable {
        public let rolloutId: String
        public let commitSha: String
        public let percent: Int
        public let step: Int
        public let steps: [Int]
        public let stepEndsAt: String?
        public let checkedAt: String
        public let summary: Summary
    }
    public struct Environment: Decodable { public let environment: Named; public let gradualRollout: Policy; public let canary: Canary? }
    public struct Payload: Decodable { public let app: Named; public let environments: [Environment] }
    public let ok: Bool
    public let data: Payload
}

public struct HostingCanaryActionResponse: Decodable {
    public struct Result: Decodable { public let rolloutId: String; public let state: String; public let percent: Int }
    public let ok: Bool
    public let data: Result
}

public struct HostingAppsResponse: Decodable {
    public struct Live: Decodable { public let releaseId: String; public let commitSha: String; public let since: String? }
    public struct Environment: Decodable { public let id: String; public let slug: String; public let name: String; public let url: String?; public let domains: [String]; public let live: Live? }
    public struct App: Decodable { public let id: String; public let slug: String; public let name: String; public let repository: String; public let environments: [Environment] }
    public struct Payload: Decodable { public let apps: [App] }
    public let ok: Bool
    public let data: Payload
}

/// One release. `state` is live, rolling_out, building, failed, replaced or removed; `startedBy` is a name, never an email address.
public struct HostingRelease: Decodable {
    public struct Named: Decodable { public let id: String; public let slug: String; public let name: String }
    public struct Health: Decodable { public let verdict: String; public let pill: String?; public let sentence: String }
    public let id: String
    public let environment: Named?
    public let state: String
    public let status: String
    public let commitSha: String
    public let commitTitle: String?
    public let branch: String?
    public let startedBy: String?
    public let rollback: Bool
    public let canaryPercent: Int?
    public let createdAt: String
    public let finishedAt: String?
    public let reason: String?
    public let health: Health?
}

public struct HostingReleasesResponse: Decodable {
    public struct Payload: Decodable { public let releases: [HostingRelease] }
    public let ok: Bool
    public let data: Payload
}

/// One release in full. `changes.verdict` "not_known" means GitHub couldn't be asked, never that nothing changed.
public struct HostingReleaseDetailResponse: Decodable {
    public struct Commit: Decodable { public let sha: String; public let title: String; public let author: String? }
    public struct Changes: Decodable { public let verdict: String; public let sentence: String; public let added: [Commit]; public let addedCount: Int; public let removed: [Commit]; public let removedCount: Int; public let compareUrl: String? }
    public struct Failure: Decodable { public let title: String; public let detail: String; public let evidence: String? }
    public struct Release: Decodable {
        public let id: String
        public let environment: HostingRelease.Named?
        public let state: String
        public let commitSha: String
        public let commitTitle: String?
        public let startedBy: String?
        public let createdAt: String
        public let url: String?
        public let health: HostingRelease.Health?
        public let changes: Changes?
        public let failure: Failure?
    }
    public struct Payload: Decodable { public let release: Release }
    public let ok: Bool
    public let data: Payload
}

/// Log lines oldest first: runtime lines carry level/text, request lines method/path/status/ms. Pass `cursor` as the next call's `after`.
public struct HostingLogsResponse: Decodable {
    public struct Line: Decodable {
        public let id: String
        public let at: String
        public let environment: String
        public let level: String?
        public let text: String?
        public let method: String?
        public let path: String?
        public let status: Int?
        public let ms: Int?
    }
    public struct Payload: Decodable { public let kind: String; public let lines: [Line]; public let cursor: String?; public let more: Bool }
    public let ok: Bool
    public let data: Payload
}

public struct HostingEnvResponse: Decodable {
    public struct Cell: Decodable { public let source: String; public let secret: Bool; public let value: String? }
    public struct Environment: Decodable { public let id: String; public let name: String; public let slug: String; public let tier: String }
    public struct Variable: Decodable { public let key: String; public let missingIn: [String]; public let values: [String: Cell?] }
    public struct App: Decodable { public let id: String; public let name: String; public let slug: String }
    public struct PreviewBranch: Decodable { public let branch: String; public let variables: [String: String] }
    /// App variables only previews get, on top of the first environment's plain values.
    public struct Previews: Decodable { public let all: [String: String]; public let branches: [PreviewBranch] }
    public struct Payload: Decodable { public let app: App; public let environments: [Environment]; public let variables: [Variable]; public let previews: Previews? }
    public let ok: Bool
    public let data: Payload
}

public struct HostingDomainsResponse: Decodable {
    public struct Record: Decodable { public let type: String; public let name: String; public let value: String; public let action: String; public let now: [String] }
    public struct Https: Decodable { public let ok: Bool; public let validTo: String?; public let error: String? }
    public struct Domain: Decodable {
        public let domain: String
        public let kind: String
        public let step: String
        public let headline: String
        public let detail: String?
        public let zone: String
        public let records: [Record]
        public let partner: String?
        /// Set when every visit to this domain is sent on to another of the app's domains (www → apex).
        public let redirectsTo: String?
        public let https: Https?
    }
    public struct Environment: Decodable { public let id: String; public let name: String; public let slug: String; public let serverAddress: String?; public let defaultAddress: String?; public let domains: [Domain] }
    public struct Count: Decodable { public let total: Int; public let ready: Int; public let needsYou: Int }
    public struct App: Decodable { public let id: String; public let name: String; public let slug: String }
    public struct Payload: Decodable { public let app: App; public let environments: [Environment]; public let count: Count; public let sentence: String }
    public let ok: Bool
    public let data: Payload
}

public struct HostingSharedVariablesResponse: Decodable {
    public struct Variable: Decodable { public let key: String; public let value: String; public let environment: String; public let environmentName: String; public let apps: [String]; public let overriddenIn: [String]; public let updatedAt: String }
    public struct Payload: Decodable { public let variables: [Variable] }
    public let ok: Bool
    public let data: Payload
}

public struct HostingSharedVariableChangeResponse: Decodable {
    public struct Payload: Decodable { public let key: String; public let environment: String; public let environmentName: String; public let apps: [String]; public let overriddenIn: [String]; public let created: Bool; public let message: String }
    public let ok: Bool
    public let data: Payload
}

public struct HostingSharedVariableRemovedResponse: Decodable {
    public struct Payload: Decodable { public let key: String; public let message: String }
    public let ok: Bool
    public let data: Payload
}

public struct HostingVariableChangeResponse: Decodable {
    public struct Place: Decodable { public let id: String; public let name: String; public let slug: String }
    public struct Preview: Decodable { public let branch: String? }
    public struct Payload: Decodable { public let app: Place; public let key: String; public let environment: Place?; public let preview: Preview?; public let change: String; public let message: String }
    public let ok: Bool
    public let data: Payload
}

public struct HostingReleaseCancelResponse: Decodable {
    public struct Payload: Decodable {
        public let releaseId: String
        public let state: String
        public let effect: String
    }
    public let ok: Bool
    public let data: Payload
}

public struct HostingReleaseStartResponse: Decodable {
    public struct Payload: Decodable {
        public let kind: String
        public let environment: String
        public let ref: String
        public let commitSha: String?
        public let executionId: String?
        public let releaseId: String?
        public let fromEnvironment: String?
        public let message: String
    }
    public let ok: Bool
    public let data: Payload
}

public struct DeploymentStatusResponse: Decodable {
    public let ok: Bool
    public let data: DeploymentStatus
}

public struct CreateDeploymentResponse: Decodable {
    public struct Data: Decodable {
        public let dispatched: Bool
        public let execution: DeploymentStatus?
        public let trackingAvailable: Bool
        public let governanceMode: String
        public let replayed: Bool?
    }
    public let ok: Bool
    public let data: Data
}

public struct SubmitChangeResponse: Decodable {
    public struct Decision: Decodable {
        public let id: String
        public let decision: String
        public let risk: String
        public let riskReasons: [String]
        public let requiredApprovals: Int
        public let stage: String
        public let reason: String?
        public let detail: String?
        public let approvalRequestId: String?
    }
    public let ok: Bool
    public let data: Decision?
}

public struct ChangeOutcomeResponse: Decodable {
    public struct Verification: Decodable { public let verdict: String; public let reasons: [String] }
    public struct Outcome: Decodable {
        public let id: String
        public let status: String
        public let verification: Verification?
        /// True when this outcome was already recorded; nothing changed.
        public let repeated: Bool?
    }
    public let ok: Bool
    public let data: Outcome?
}

public struct ObservedChangesResponse: Decodable {
    public struct Summary: Decodable {
        public let received: Int
        public let changes: Int
        public let ignored: Int
        public let unwatched: Int
        public let duplicates: Int
        public let explained: Int
        public let unexplained: Int
        public let unexplainedIds: [String]
    }
    public let ok: Bool
    public let data: Summary?
}

public struct ChangeTicketResponse: Decodable {
    public struct Recorded: Decodable { public let id: String; public let recordedAt: String }
    public let ok: Bool
    public let data: Recorded?
}

public struct CheckResultResponse: Decodable {
    public let ok: Bool
    public let recorded: Bool
    public let duplicate: Bool?
    public let currentVersion: Int?
    public let stale: Bool?
    /// Cost estimate checks: the status V19 recorded, why it differs from CI's, and the change from the previous estimate.
    public let recordedStatus: String?
    public let statusReason: String?
    public let monthlyCostDeltaCents: Int?
}

public struct ReleaseGateResponse: Decodable {
    public let ok: Bool
    public let hasRun: Bool
    public let gate: Gate?
    public let regressionCount: Int?
    public let improvementCount: Int?

    public struct Gate: Decodable {
        public let passed: Bool
        public let passRate: Double
        public let averageScore: Double
        public let summary: String
    }
}

public struct StartRunResponse: Decodable {
    public let ok: Bool
    public let runId: String
    public let correlationId: String
    public let status: String
    public let pollUrl: String
}

public struct PipelineRunResponse: Decodable {
    public let ok: Bool
    public let run: Run

    public struct Run: Decodable {
        public let id: String
        public let pipelineId: String
        public let status: String
        public let triggeredBy: String
        public let correlationId: String
        public let startedAt: String
        public let completedAt: String?
        public let errorSummary: String?
        public let stages: [Stage]
    }
    public struct Stage: Decodable {
        public let id: String
        public let stageId: String
        public let stageKind: String
        public let ordering: Int
        public let status: String
        public let completedAt: String?
        public let errorMessage: String?
    }
}

public enum ApprovalDecision: String {
    case approved
    case rejected
}

public struct DecideApprovalResponse: Decodable {
    public let ok: Bool
    public let runId: String
    public let approvalId: String
    public let vote: String
    public let snapshotStatus: String
    public let approvedCount: Int
    public let rejectedCount: Int
    public let requiredApprovers: Int
    /// True only when this call's vote tipped the projected quorum to terminal.
    public let isTerminal: Bool
    public let decidedAt: String?
    public let stageTransitioned: Bool
}

private struct ErrorEnvelope: Decodable {
    let error: String
    let message: String?
}

// MARK: - Errors

public enum VXLError: Error, CustomStringConvertible {
    case invalidResponse
    case httpError(status: Int)
    case rateLimited(retryAfterSeconds: Int?)
    case apiError(status: Int, code: String, message: String?)

    public var description: String {
        switch self {
        case .invalidResponse:
            return "VisionXIXLabs: invalid HTTP response."
        case .httpError(let status):
            return "VisionXIXLabs: HTTP \(status)."
        case .rateLimited(let retry):
            return "VisionXIXLabs: rate-limited (retry after \(retry ?? -1)s)."
        case .apiError(let status, let code, let message):
            return "VisionXIXLabs: HTTP \(status) · \(code) · \(message ?? "")"
        }
    }
}


// MARK: - Agent governance gateway types

public struct AgentPolicy: Decodable { public let decision: String; public let riskLevel: String; public let reasons: [String] }
public struct AgentPolicyResponse: Decodable { public let ok: Bool; public let policy: AgentPolicy?; public let error: String? }
public struct AgentRequest: Decodable {
    public let id: String; public let status: String; public let mayProceed: Bool; public let reason: String
    public let policyDecision: String; public let riskLevel: String; public let actionDigest: String; public let expiresAt: String; public let outcome: String?
}
public struct AgentCredentials: Decodable { public let token: String; public let expiresAt: String; public let subject: String; public let audience: String; public let issuer: String; public let environment: String }
public struct AgentCredentialsResponse: Decodable { public let ok: Bool; public let data: AgentCredentials?; public let error: String? }
public struct AgentRequestResponse: Decodable { public let ok: Bool; public let request: AgentRequest?; public let error: String? }

// MARK: - V19 Flags

public struct V19FlagServedState: Decodable {
    public let enabled: Bool
    public let onVariant: String
    public let offVariant: String
    public let rolloutPercent: Int
}

/// One flag change. status: scheduled | awaiting_approval | rolling_out | applied | blocked | reverted | canceled.
public struct V19FlagChange: Decodable {
    public let id: String
    public let environment: String
    public let enabled: Bool
    public let plan: String
    public let status: String
    public let currentPercent: Int?
    public let holdReason: String?
    public let blockedReason: String?
    public let createdAt: String
}

public struct V19FlagEnvironment: Decodable {
    public let environment: String
    public let slug: String
    public let tier: String
    public let state: V19FlagServedState
    public let summary: String
    public let openFlip: V19FlagChange?
}

public struct V19Flag: Decodable {
    public let id: String
    public let key: String
    public let name: String
    public let type: String
    public let environments: [V19FlagEnvironment]
}

public struct V19FlagsResponse: Decodable {
    public struct Payload: Decodable { public let flags: [V19Flag] }
    public let ok: Bool
    public let data: Payload
}

public struct V19FlagChangeResponse: Decodable {
    public let ok: Bool
    public let data: V19FlagChange
}

public struct V19FlagHealthResponse: Decodable {
    public struct Payload: Decodable { public let reverted: [String] }
    public let ok: Bool
    public let data: Payload
}
