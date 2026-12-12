"""
visionxixlabs.py — Phase 399.

Drop-in Python client for the VisionXIXLabs v1 API.
Python 3.9+. Zero external dependencies — uses only the stdlib
(urllib + hmac + hashlib). For higher-throughput integrations,
swap urllib for httpx; the surface stays identical.

Usage:

    from visionxixlabs import VisionXIXLabs, verify_webhook_signature

    client = VisionXIXLabs(api_key=os.environ["VXL_API_KEY"])

    # 1. 3-line integration test:
    me = client.whoami()
    print(f"Signed in as {me['organization']['id']} on {me['organization']['planTier']}")

    # 2. Read the release-gate verdict (CI deploy gate):
    gate = client.release_gate()
    if not gate.get("gate", {}).get("passed"):
        sys.exit(1)

    # 3. Trigger a coding run:
    run = client.start_coding_run(
        instruction="Add a /healthz route",
        repo_ref="acme/example",
        branch_hint="main",
    )

    # 4. Verify a webhook (in your receiver):
    ok = verify_webhook_signature(
        raw_body=request.body,
        signature_hex=request.headers["X-VXL-Signature"],
        timestamp_sec=int(request.headers["X-VXL-Timestamp"]),
        secret=YOUR_ENDPOINT_SECRET,
    )
"""

from __future__ import annotations

import hmac
import hashlib
import json
import time
import urllib.error
import urllib.request
from urllib.parse import quote, urlencode
from typing import Any, Dict, List, Optional


class VXLApiError(Exception):
    """Raised when the API returns a non-2xx status."""

    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        retry_after_seconds: Optional[int] = None,
        server_message: Optional[str] = None,
    ) -> None:
        super().__init__(f"HTTP {status} · {code} · {message}")
        self.status = status
        self.code = code
        self.message = message
        self.retry_after_seconds = retry_after_seconds
        # The human-readable `message` field of a JSON error body, when there was one.
        self.server_message = server_message


class VisionXIXLabs:
    """Synchronous v1 client. Async users: wrap each call in `asyncio.to_thread`."""

    def __init__(
        self,
        api_key: str,
        base_url: str = "https://visionxixlabs.com",
        timeout_seconds: float = 30.0,
    ) -> None:
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.timeout_seconds = timeout_seconds

    # ------------------------------- endpoints

    def whoami(self) -> Dict[str, Any]:
        """GET /api/v1/whoami — verifies the key + reports workspace + quota."""
        return self._get("/api/v1/whoami")

    def schema_version(self) -> Dict[str, Any]:
        """GET /api/v1/schema-version — latest database migration applied (scope checks:report)."""
        return self._get("/api/v1/schema-version")

    def release_gate(self) -> Dict[str, Any]:
        """GET /api/v1/release-gate — current release-gate verdict."""
        return self._get("/api/v1/release-gate")

    def get_policy(self) -> Dict[str, Any]:
        """GET /api/v1/policy — the policy file (rules and release autopilot) and its digest. Scope: policy:propose."""
        return self._get("/api/v1/policy")

    def propose_policy(self, document: Dict[str, Any]) -> Dict[str, Any]:
        """POST /api/v1/policy/requests — propose a policy file. A different owner or admin must approve it
        in Governance before it applies. Returns {"unchanged": True} when it already matches. Scope: policy:propose."""
        return self._post("/api/v1/policy/requests", {"document": document})

    def get_policy_request(self, request_id: str) -> Dict[str, Any]:
        """GET /api/v1/policy/requests/{id} — pending, applied, rejected or stale. Scope: policy:propose."""
        from urllib.parse import quote, urlencode
        return self._get(f"/api/v1/policy/requests/{quote(request_id, safe='')}")

    def workspace_config(self) -> Dict[str, Any]:
        """GET /api/v1/config — environments, variable sets, variables and checks as code.

        Required scope: config:read. Read-only; secret references are returned unresolved.
        """
        return self._get("/api/v1/config")

    def environment_variables(self, slug: str) -> Dict[str, Any]:
        """GET /api/v1/environments/{slug}/variables — resolved configuration and fingerprint.

        Required scope: pipeline:read. Values are plain configuration, never secrets.
        ``sources`` maps each key to "workspace", "set" or "environment"; ``conflicts`` is present when
        two matching variable sets define a key differently. ``secretRefs`` lists variables whose value is a
        secret reference (secret://provider/path#field); V19 never resolves them, so read them in your CI.
        """
        return self._get(f"/api/v1/environments/{quote(slug, safe='')}/variables")

    def freeze_deployments(
        self, scope: str, hours: int, reason: str, idempotency_key: Optional[str] = None
    ) -> Dict[str, Any]:
        """POST /api/v1/environments/freeze — stop deployments now, e.g. from an incident workflow.

        Required scope: freeze:start. ``scope`` is "production" (prod tier) or "all"; ``hours`` is 1 to 24.
        Only starts a freeze; ending one early stays with workspace owners and admins in the cockpit.
        """
        body: Dict[str, Any] = {"scope": scope, "hours": hours, "reason": reason}
        if idempotency_key:
            body["idempotencyKey"] = idempotency_key
        return self._post("/api/v1/environments/freeze", body)

    def record_change_ticket(
        self, provider: str, ticket_key: str, state: str, **scope: Any
    ) -> Dict[str, Any]:
        """POST /api/v1/change-tickets — record a Jira or ServiceNow change ticket's state.

        Required scope: change:record. ``provider`` is "jira" or "servicenow"; ``state`` is "approved",
        "rejected", "cancelled" or "closed". Optional keyword scope: environment, commit, windowStart,
        windowEnd, approvedBy, url, updatedAt. Environments that require a change ticket deploy only under an approved one.
        """
        allowed = {"environment", "commit", "windowStart", "windowEnd", "approvedBy", "url", "updatedAt"}
        unknown = set(scope) - allowed
        if unknown:
            raise ValueError(f"unknown fields: {', '.join(sorted(unknown))}")
        body: Dict[str, Any] = {"provider": provider, "ticketKey": ticket_key, "state": state, **scope}
        return self._post("/api/v1/change-tickets", body)

    def create_deployment(self, repository: str, environment: str, idempotency_key: str, **options: Any) -> Dict[str, Any]:
        """POST /api/v1/deployments — start a governed deployment from CI, acting as the key's owner.

        Required scope: deploy:request. Every deployment gate applies. Reuse the same idempotency_key to
        retry safely (for example after people approve the commit). Optional keyword options: ref, refKind,
        pullRequestNumber, promotedFromExecutionId, changeTicket, stabilityReason.
        """
        allowed = {"ref", "refKind", "pullRequestNumber", "promotedFromExecutionId", "changeTicket", "stabilityReason"}
        unknown = set(options) - allowed
        if unknown:
            raise ValueError(f"unknown fields: {', '.join(sorted(unknown))}")
        body: Dict[str, Any] = {"repository": repository, "environment": environment, **options}
        return self._post("/api/v1/deployments", body, {"Idempotency-Key": idempotency_key})

    def cancel_deployment(self, deployment_id: str) -> Dict[str, Any]:
        """POST /api/v1/deployments/{id}/cancel — stop a running deployment. Scope: deploy:request."""
        return self._post(f"/api/v1/deployments/{quote(deployment_id, safe='')}/cancel", {})

    def retry_deployment(self, deployment_id: str, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/deployments/{id}/retry — re-run a failed deployment's failed jobs (same commit, within 24h).
        Tag an environment ``auto-retry:1`` to ``auto-retry:3`` and V19 does this on its own first; the
        deployment's ``autoRetries`` counts those re-runs. Pass ``idempotency_key`` (e.g. the CI run id) so a
        timed-out call sent again gets the first answer back."""
        return self._post(
            f"/api/v1/deployments/{quote(deployment_id, safe='')}/retry", {},
            {"Idempotency-Key": idempotency_key} if idempotency_key else None,
        )

    def report_slo_samples(self, environment: str, samples: List[Dict[str, Any]]) -> Dict[str, Any]:
        """POST /api/v1/slo/samples — hourly {service, hourStart, good, total} counts (up to 720). Scope: slo:report.

        The environment needs an ``slo:<percent>`` tag. ``data.rollbackRecommended`` names a deployment to
        roll back when a service burns its error budget fast right after it."""
        return self._post("/api/v1/slo/samples", {"environment": environment, "samples": samples})

    def get_regulator_pack(self, framework: str, date_from: str, date_to: str) -> Dict[str, Any]:
        """GET /api/v1/compliance/regulator-pack — evidence mapped to dora | sox | soc2 | pci | iso27001 controls.

        Dates are YYYY-MM-DD, at most 366 days apart. Scope: audit:read."""
        return self._get(f"/api/v1/compliance/regulator-pack?framework={quote(framework, safe='')}&from={quote(date_from, safe='')}&to={quote(date_to, safe='')}")

    def get_deploy_credentials(self, environment: str, audience: Optional[str] = None, deployment_id: Optional[str] = None, workflow_run_id: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/deploy-credentials/token — a 10-minute OIDC token to exchange for cloud credentials.

        Refused during a freeze, outside the change window, for an archived tenant or (production) a spent
        error budget. A ``credentials:governed`` environment issues only for a V19 deployment running now.
        Scope: deploy:request."""
        body: Dict[str, Any] = {"environment": environment}
        if audience:
            body["audience"] = audience
        if deployment_id:
            body["deploymentId"] = deployment_id
        if workflow_run_id:
            body["workflowRunId"] = workflow_run_id
        return self._post("/api/v1/deploy-credentials/token", body)

    def get_usage(self, view: str = "records", month: Optional[str] = None, status: Optional[str] = None, offset: int = 0, group: Optional[str] = None) -> Dict[str, Any]:
        """GET /api/v1/usage — AI usage for FinOps tools.

        view "records": 50 calls per page (provider, model, tokens, settled cost in cents); page with offset in steps of 50.
        view "analytics": the month's totals by day and by model or provider. No prompts, people or provider costs. Scope: usage:read."""
        q = f"view={quote(view, safe='')}&offset={int(offset)}"
        if month:
            q += f"&month={quote(month, safe='')}"
        if status:
            q += f"&status={quote(status, safe='')}"
        if group:
            q += f"&group={quote(group, safe='')}"
        return self._get(f"/api/v1/usage?{q}")

    def get_downtime_avoided(self, date_from: str, date_to: str, cost_per_hour: float, outage_hours: Optional[float] = None, change_failure_rate: Optional[float] = None) -> Dict[str, Any]:
        """GET /api/v1/insights/downtime-avoided — what the gates saved, valued with your own numbers.

        Recovery time and change failure rate are measured from your history unless supplied. Scope: audit:read."""
        q = f"from={quote(date_from, safe='')}&to={quote(date_to, safe='')}&costPerHour={cost_per_hour}"
        if outage_hours is not None:
            q += f"&outageHours={outage_hours}"
        if change_failure_rate is not None:
            q += f"&changeFailureRate={change_failure_rate}"
        return self._get(f"/api/v1/insights/downtime-avoided?{q}")

    def list_audit_events(self, cursor: Optional[str] = None, since: Optional[str] = None, limit: int = 1000) -> Dict[str, Any]:
        """GET /api/v1/audit/events — one page of the audit log, oldest first. Scope: audit:read.
        Returns {ok, events, nextCursor, hasMore}; send nextCursor back to continue."""
        params: Dict[str, str] = {"limit": str(limit)}
        if cursor:
            params["cursor"] = cursor
        if since:
            params["since"] = since
        return self._get(f"/api/v1/audit/events?{urlencode(params)}")

    def get_release_evidence(self, environment: str, commit: Optional[str] = None) -> Dict[str, Any]:
        """GET /api/v1/environments/{slug}/evidence — build-once digest, SBOM summary, provenance and branch
        policy V19 recorded for the latest deployment (of ``commit``, when given). Scope: audit:read."""
        query = f"?{urlencode({'commit': commit})}" if commit else ""
        return self._get(f"/api/v1/environments/{quote(environment, safe='')}/evidence{query}")

    def get_error_budget(self, environment: str) -> Dict[str, Any]:
        """GET /api/v1/environments/{slug}/slo — error budget per service and whether production deploys are blocked."""
        return self._get(f"/api/v1/environments/{quote(environment, safe='')}/slo")

    def list_error_budgets(self) -> Dict[str, Any]:
        """GET /api/v1/slo — error budget health for every environment with an SLO, worst first. Scope: slo:report."""
        return self._get("/api/v1/slo")

    def get_watch_signal(self, service: Optional[str] = None, environment: Optional[str] = None, repository: Optional[str] = None) -> Dict[str, Any]:
        """GET /api/v1/watch/signal — V19 Watch's release-health verdict per watched service (worst first) and ``overall``.

        Verdicts: healthy | degraded | failing | unknown ("unknown" means too little data, never healthy). Scope: release_gate:read.
        """
        query = {k: v for k, v in {"service": service, "environment": environment, "repository": repository}.items() if v}
        return self._get("/api/v1/watch/signal" + (("?" + urlencode(query)) if query else ""))

    def get_watch(self) -> Dict[str, Any]:
        """GET /api/v1/watch — services with their verdict, checks, status pages, page incidents and heartbeats. Scope: watch:read."""
        return self._get("/api/v1/watch")

    def manage_watch(self, action: str, **fields: Any) -> Dict[str, Any]:
        """POST /api/v1/watch — change V19 Watch as the key's owner (who must be allowed to apply changes).

        Actions: save_service, delete_service, save_check, delete_check, save_heartbeat, rotate_heartbeat, delete_heartbeat, save_status_page, delete_status_page, post_incident, update_incident, mute_service, run_check. Fields as in cockpit Watch.
        save_heartbeat and rotate_heartbeat return the ping address once. Scope: watch:manage.
        """
        return self._post("/api/v1/watch", {**fields, "action": action})

    def reset_error_budget(self, environment: str, service: str, reason: str) -> Dict[str, Any]:
        """POST /api/v1/environments/{slug}/slo/reset — fresh budget for a service ("*" for all) after its cause is fixed.

        Needs a reason (10 to 500 characters); once a day per service; audited. Scope: slo:manage with an owner or admin key.
        """
        return self._post(f"/api/v1/environments/{quote(environment, safe='')}/slo/reset", {"service": service, "reason": reason})

    def get_deployment(self, deployment_id: str) -> Dict[str, Any]:
        """GET /api/v1/deployments/{id} — current status; terminal when status is "completed". Scope: deploy:request."""
        return self._get(f"/api/v1/deployments/{quote(deployment_id, safe='')}")

    def record_deployment_outputs(self, deployment_id: str, outputs: Dict[str, Any]) -> Dict[str, Any]:
        """POST /api/v1/deployments/{id}/outputs — report values the deploy workflow produced, while it runs or
        up to 15 minutes after it completes. Values that look like credentials are refused. Scope: deploy:outputs."""
        return self._execute("POST", f"/api/v1/deployments/{quote(deployment_id, safe='')}/outputs", {"outputs": outputs})

    def get_deployment_outputs(self, deployment_id: str) -> Dict[str, Any]:
        """GET /api/v1/deployments/{id}/outputs — its outputs and those of the deployment it promotes from
        (``promotedFrom``). Scope: deploy:outputs."""
        return self._get(f"/api/v1/deployments/{quote(deployment_id, safe='')}/outputs")

    def annotate_deployment(
        self, deployment_id: str, add_tags: Optional[List[str]] = None, remove_tags: Optional[List[str]] = None,
        note: Optional[str] = None, note_kind: str = "note", note_url: Optional[str] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        """POST /api/v1/deployments/{id}/annotations — add or remove tags and append a note (``note_kind`` is
        note, incident, verification or rollback_reason). Notes are append-only. Scope: deploy:annotate.
        Pass ``idempotency_key`` so a timed-out call sent again doesn't add the note twice."""
        body: Dict[str, Any] = {}
        if add_tags:
            body["addTags"] = add_tags
        if remove_tags:
            body["removeTags"] = remove_tags
        if note is not None:
            body["note"] = {"text": note, "kind": note_kind, **({"url": note_url} if note_url else {})}
        return self._execute(
            "POST", f"/api/v1/deployments/{quote(deployment_id, safe='')}/annotations", body,
            {"Idempotency-Key": idempotency_key} if idempotency_key else None,
        )

    def get_deployment_annotations(self, deployment_id: str) -> Dict[str, Any]:
        """GET /api/v1/deployments/{id}/annotations — tags and notes. Scope: deploy:annotate."""
        return self._get(f"/api/v1/deployments/{quote(deployment_id, safe='')}/annotations")

    def find_deployments_by_tag(self, tag: str, environment: Optional[str] = None, limit: Optional[int] = None) -> Dict[str, Any]:
        """GET /api/v1/deployments?tag= — newest deployments carrying a tag (at most 100). Scope: deploy:annotate."""
        q: Dict[str, Any] = {"tag": tag}
        if environment:
            q["environment"] = environment
        if limit is not None:
            q["limit"] = limit
        return self._get(f"/api/v1/deployments?{urlencode(q)}")

    def get_deploy_slots(self, environment: str, minutes: Optional[int] = None) -> Dict[str, Any]:
        """GET /api/v1/deploy-slots — where this key's owner stands on an environment now (standing.mayDeployNow),
        the booked slots ahead in the next 7 days and up to three clear times. Scope: deploy:slots."""
        q: Dict[str, Any] = {"environment": environment}
        if minutes is not None:
            q["minutes"] = minutes
        return self._get(f"/api/v1/deploy-slots?{urlencode(q)}")

    def book_deploy_slot(
        self, environment: str, title: str, starts_at: str = "now", minutes: Optional[int] = None,
        ends_at: Optional[str] = None, repository: Optional[str] = None, ref: Optional[str] = None, note: Optional[str] = None,
    ) -> Dict[str, Any]:
        """POST /api/v1/deploy-slots — book a deploy slot as this key's owner. starts_at is "now", "next" (the first
        clear time in 14 days) or an ISO 8601 time; minutes defaults to 30. The same title again while the slot is
        ahead or open returns it (data.reused). Scope: deploy:slots."""
        body: Dict[str, Any] = {"environment": environment, "title": title, "startsAt": starts_at}
        if minutes is not None:
            body["minutes"] = minutes
        if ends_at is not None:
            body["endsAt"] = ends_at
        for key, value in (("repository", repository), ("ref", ref), ("note", note)):
            if value is not None:
                body[key] = value
        return self._post("/api/v1/deploy-slots", body)

    def change_deploy_slot(self, slot_id: str, **change: Any) -> Dict[str, Any]:
        """PATCH /api/v1/deploy-slots/{id} — change a slot this key's owner booked, in place. Pass any of
        title, repository, ref, note, startsAt, endsAt, minutes. A new time is checked like a booking; once
        the slot has started only its end can move. Scope: deploy:slots."""
        return self._execute("PATCH", f"/api/v1/deploy-slots/{quote(slot_id, safe='')}", dict(change))

    def end_deploy_slot(self, slot_id: str) -> Dict[str, Any]:
        """PATCH /api/v1/deploy-slots/{id} {"end": "now"} — the deploy is done: end the open slot now and
        give the rest of the time back. Scope: deploy:slots."""
        return self._execute("PATCH", f"/api/v1/deploy-slots/{quote(slot_id, safe='')}", {"end": "now"})

    def cancel_deploy_slot(self, slot_id: str) -> Dict[str, Any]:
        """DELETE /api/v1/deploy-slots/{id} — cancel a slot this key's owner booked, before it ends. Scope: deploy:slots."""
        return self._execute("DELETE", f"/api/v1/deploy-slots/{quote(slot_id, safe='')}", None)

    def claim_deploy_lane(
        self, environment: str, run_key: str, repository: str, ref: Optional[str] = None,
        commit: Optional[str] = None, rollback: bool = False,
    ) -> Dict[str, Any]:
        """POST /api/v1/lanes — ask for this run's turn on an environment that runs one deploy at a time.
        data.status is "go" (deploy now, then finish_deploy_lane) or "wait" (ask again with the same run_key to
        keep the place; data.position, data.ahead, data.holder). Asking again while holding returns go with
        data.alreadyHolding. Scope: deploy:lanes."""
        body: Dict[str, Any] = {"environment": environment, "runKey": run_key, "repository": repository}
        if ref is not None:
            body["ref"] = ref
        if commit is not None:
            body["commit"] = commit
        if rollback:
            body["rollback"] = True
        return self._post("/api/v1/lanes", body)

    def finish_deploy_lane(self, environment: str, run_key: str, result: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/lanes/finished — this run is done (result: succeeded, failed or cancelled); its hold ends
        or it leaves the line, and the next deploy gets its turn. Safe to call twice. Scope: deploy:lanes."""
        body: Dict[str, Any] = {"environment": environment, "runKey": run_key}
        if result is not None:
            body["result"] = result
        return self._post("/api/v1/lanes/finished", body)

    def get_deploy_lane(self, environment: str) -> Dict[str, Any]:
        """GET /api/v1/lanes?environment= — who holds an environment now and who waits, in order. Scope: deploy:lanes."""
        return self._get(f"/api/v1/lanes?{urlencode({'environment': environment})}")

    def raise_change_ticket(
        self, environment: str, title: str, starts_at: str = "now", minutes: Optional[int] = None, ends_at: Optional[str] = None,
        summary: Optional[str] = None, repository: Optional[str] = None, commit: Optional[str] = None,
        rollback_plan: Optional[str] = None, test_plan: Optional[str] = None, change_type: Optional[str] = None,
        standard_change: Optional[str] = None, emergency_reason: Optional[str] = None,
    ) -> Dict[str, Any]:
        """POST /api/v1/v19-change-tickets — raise a V19 change ticket as this key's owner (they can't approve it).
        starts_at is "now", "next" (the first free slot in 14 days) or an ISO 8601 time; minutes defaults to 60.
        The same title again while it is still open returns it (data.reused). Scope: change:tickets."""
        body: Dict[str, Any] = {"environment": environment, "title": title, "startsAt": starts_at}
        for key, value in (("minutes", minutes), ("endsAt", ends_at), ("summary", summary), ("repository", repository), ("commit", commit),
                           ("rollbackPlan", rollback_plan), ("testPlan", test_plan), ("changeType", change_type),
                           ("standardChange", standard_change), ("emergencyReason", emergency_reason)):
            if value is not None:
                body[key] = value
        return self._post("/api/v1/v19-change-tickets", body)

    def get_change_ticket(self, key: str) -> Dict[str, Any]:
        """GET /api/v1/v19-change-tickets?key= — one ticket and its standing (data.ticket.standing.mayDeployNow). Scope: change:tickets."""
        return self._get(f"/api/v1/v19-change-tickets?{urlencode({'key': key})}")

    def list_change_tickets(self, environment: str) -> Dict[str, Any]:
        """GET /api/v1/v19-change-tickets?environment= — this key owner's open tickets there. Scope: change:tickets."""
        return self._get(f"/api/v1/v19-change-tickets?{urlencode({'environment': environment})}")

    def withdraw_change_ticket(self, key: str, note: Optional[str] = None) -> Dict[str, Any]:
        """DELETE /api/v1/v19-change-tickets?key= — withdraw this key owner's own ticket before it closes. Scope: change:tickets."""
        q: Dict[str, Any] = {"key": key}
        if note:
            q["note"] = note
        return self._execute("DELETE", f"/api/v1/v19-change-tickets?{urlencode(q)}", None)

    def submit_change(
        self, environment: str, kind: str, target: str, summary: str, content_hash: str,
        blast_radius_percent: int, idempotency_key: Optional[str] = None, **options: Any
    ) -> Dict[str, Any]:
        """POST /api/v1/changes — submit a non-code change for the same gates as a deployment.

        Required scope: change:submit. ``kind`` is config, feature_flag, policy, database, iam, network,
        infrastructure or other. Optional keyword options: destructive, rollbackPlan, executorIdentity,
        changeTicket, declaredRisk, agentId, emergency, emergencyReason, content (the exact content; required
        when the target has a config contract). Apply only when decision is "allowed". Pass a run-stable
        ``idempotency_key`` so a retry returns the first answer instead of filing the change twice.
        """
        allowed = {"destructive", "rollbackPlan", "executorIdentity", "changeTicket", "declaredRisk", "agentId", "emergency", "emergencyReason", "content"}
        unknown = set(options) - allowed
        if unknown:
            raise ValueError(f"unknown fields: {', '.join(sorted(unknown))}")
        body: Dict[str, Any] = {"environment": environment, "kind": kind, "target": target, "summary": summary,
                                "contentHash": content_hash, "blastRadiusPercent": blast_radius_percent, **options}
        if idempotency_key:
            return self._post("/api/v1/changes", body, {"Idempotency-Key": idempotency_key})
        return self._post("/api/v1/changes", body)

    def list_config_contracts(self) -> Dict[str, Any]:
        """GET /api/v1/config-contracts — what each change target's content must look like. Scope: change:submit."""
        return self._get("/api/v1/config-contracts")

    def set_config_contract(self, target: str, format: str, **rules: Any) -> Dict[str, Any]:
        """PUT /api/v1/config-contracts — create or replace a target's contract (exact, or a ``prefix/*``).

        ``format`` is json, lines or text. Rules: maxBytes, maxEntries, fieldCount, fieldDelimiter, requiredKeys,
        maxGrowthPercent. Scope: change:contracts on a key owned by an owner or admin. Audited."""
        allowed = {"maxBytes", "maxEntries", "fieldCount", "fieldDelimiter", "requiredKeys", "maxGrowthPercent"}
        unknown = set(rules) - allowed
        if unknown:
            raise ValueError(f"unknown fields: {', '.join(sorted(unknown))}")
        return self._execute("PUT", "/api/v1/config-contracts", {"target": target, "format": format, **rules})

    def list_audit_streams(self) -> Dict[str, Any]:
        """GET /api/v1/audit/streams — audit log streams and how far each has delivered. Scope: audit:read."""
        return self._get("/api/v1/audit/streams")

    def set_audit_stream(self, name: str, kind: str, **options: Any) -> Dict[str, Any]:
        """PUT /api/v1/audit/streams — create or update a stream: ``kind`` is splunk_hec (url, token), datadog
        (site, token), elastic (url, API key token), syslog (url tls://host:port, CEF, no token), http (url, optional bearer token), or s3 / azure_blob / gcs (config only; the cloud
        trusts V19's issuer for the returned subject). Options: url, site, token, config, enabled, backfillDays.
        Scope: audit:streams on a key owned by an owner or admin. Audited."""
        allowed = {"url", "site", "token", "config", "enabled", "backfillDays"}
        unknown = set(options) - allowed
        if unknown:
            raise ValueError(f"unknown fields: {', '.join(sorted(unknown))}")
        return self._execute("PUT", "/api/v1/audit/streams", {"name": name, "kind": kind, **options})

    def test_audit_stream(self, name: str) -> Dict[str, Any]:
        """POST /api/v1/audit/streams?action=test&name= — send one labelled test event now; the cursor does
        not move. Scope: audit:streams. Audited."""
        return self._execute("POST", f"/api/v1/audit/streams?action=test&name={quote(name, safe='')}", None)

    def remove_audit_stream(self, name: str) -> Dict[str, Any]:
        """DELETE /api/v1/audit/streams?name= — remove a stream. Scope: audit:streams. Audited."""
        return self._execute("DELETE", f"/api/v1/audit/streams?name={quote(name, safe='')}", None)

    def list_privileged_access(self, limit: Optional[int] = None) -> Dict[str, Any]:
        """GET /api/v1/privileged-access — time-limited privileged access grants and the policy. Scope: audit:read. Read-only."""
        return self._get(f"/api/v1/privileged-access{'?limit=' + str(int(limit)) if limit else ''}")

    def list_access_reviews(self) -> Dict[str, Any]:
        """GET /api/v1/access-reviews — access review campaigns with progress, plus the recurring
        schedule (`data.schedule`, None when never set). Scope: audit:read."""
        return self._get("/api/v1/access-reviews")

    def get_access_review_certification(self, campaign_id: str) -> Dict[str, Any]:
        """GET /api/v1/access-reviews?id= — a completed review's signed certification report (SHA-256 digest,
        RS256 signature verifiable at <issuer>/jwks). Scope: audit:read."""
        return self._get(f"/api/v1/access-reviews?id={quote(campaign_id, safe='')}")

    def get_audit_retention(self) -> Dict[str, Any]:
        """GET /api/v1/audit/retention — audit retention policy, legal holds and what the next retention
        run would remove. Read-only. Scope: audit:read."""
        return self._get("/api/v1/audit/retention")

    def list_evidence_schedules(self) -> Dict[str, Any]:
        """GET /api/v1/compliance/evidence-schedules — scheduled regulator evidence packs and recent deliveries.
        Scope: audit:read. Read-only."""
        return self._get("/api/v1/compliance/evidence-schedules")

    def get_evidence_delivery(self, delivery_id: str) -> Dict[str, Any]:
        """GET /api/v1/compliance/evidence-schedules?deliveryId= — one delivered pack with V19's RS256 signature
        over its digest (audience v19:evidence-delivery, verify at <issuer>/jwks). Scope: audit:read."""
        return self._get(f"/api/v1/compliance/evidence-schedules?deliveryId={quote(delivery_id, safe='')}")

    def list_certificates(self, environment: Optional[str] = None) -> Dict[str, Any]:
        """GET /api/v1/certificates — tracked TLS certificates, soonest expiry first. Scope: cert:read."""
        return self._get("/api/v1/certificates" + (f"?environment={quote(environment, safe='')}" if environment else ""))

    def set_certificate(self, name: str, **options: Any) -> Dict[str, Any]:
        """PUT /api/v1/certificates — add or refresh a certificate: a public ``pem`` chain (private keys are
        refused) or a ``host`` (optional ``port``) V19 checks daily. Options: pem, host, port, environment,
        warnDays. Scope: cert:manage on a key owned by an owner or admin. Audited."""
        allowed = {"pem", "host", "port", "environment", "warnDays"}
        unknown = set(options) - allowed
        if unknown:
            raise ValueError(f"unknown fields: {', '.join(sorted(unknown))}")
        return self._execute("PUT", "/api/v1/certificates", {"name": name, **options})

    def archive_certificate(self, name: str) -> Dict[str, Any]:
        """DELETE /api/v1/certificates?name= — archive a certificate. Scope: cert:manage. Audited."""
        return self._execute("DELETE", f"/api/v1/certificates?name={quote(name, safe='')}", None)

    def request_runbook_run(self, key: str, environment: str, reason: str, change_ticket: Optional[str] = None, source: Optional[str] = None, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/runbooks/runs — ask to run an executable runbook from an alert, ITSM or a script, as
        the key's owner. Every runbook gate applies and the run always waits for at least one approval from
        someone other than the key's owner. ``source`` (for example "pagerduty:INC-42") is audited.
        Scope: runbook:request. Pass the alert's id as ``idempotency_key`` so a retried webhook returns the
        first answer instead of asking for a second run."""
        body: Dict[str, Any] = {"key": key, "environment": environment, "reason": reason}
        if change_ticket is not None:
            body["changeTicket"] = change_ticket
        if source is not None:
            body["source"] = source
        return self._execute("POST", "/api/v1/runbooks/runs", body, {"Idempotency-Key": idempotency_key} if idempotency_key else None)

    def list_runbook_runs(self) -> Dict[str, Any]:
        """GET /api/v1/runbooks/runs — the latest 50 runbook runs and their state. Scope: runbook:request."""
        return self._get("/api/v1/runbooks/runs")

    def list_badges(self) -> Dict[str, Any]:
        """GET /api/v1/badges — active deployment status badges with their URLs. Scope: badge:manage."""
        return self._get("/api/v1/badges")

    def set_badge(self, repository: str, environment: str, label: Optional[str] = None, rotate: bool = False) -> Dict[str, Any]:
        """PUT /api/v1/badges — publish a public status badge for a repository and environment (or relabel it;
        ``rotate=True`` issues a new URL). Returns ``url`` and ``markdown``. Scope: badge:manage (owner or
        admin key). Audited."""
        body: Dict[str, Any] = {"repository": repository, "environment": environment}
        if label is not None:
            body["label"] = label
        if rotate:
            body["rotate"] = True
        return self._execute("PUT", "/api/v1/badges", body)

    def revoke_badge(self, repository: str, environment: str) -> Dict[str, Any]:
        """DELETE /api/v1/badges — revoke a badge; its URL stops working. Scope: badge:manage. Audited."""
        return self._execute("DELETE", f"/api/v1/badges?{urlencode({'repository': repository, 'environment': environment})}", None)

    def remove_config_contract(self, target: str) -> Dict[str, Any]:
        """DELETE /api/v1/config-contracts?target= — remove a contract. Scope: change:contracts. Audited."""
        return self._execute("DELETE", f"/api/v1/config-contracts?target={quote(target, safe='')}", None)

    def record_change_outcome(self, change_id: str, outcome: str, signals: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """POST /api/v1/changes/{id}/outcome — applied, failed or rolled_back. Required scope: change:submit.

        "applied" re-checks every gate. Health ``signals`` that regressed halt the change and block later stages.
        Reporting an outcome already recorded answers it again with ``repeated: True`` and changes nothing.
        """
        body: Dict[str, Any] = {"outcome": outcome}
        if signals is not None:
            body["signals"] = signals
        return self._post(f"/api/v1/changes/{change_id}/outcome", body)

    def report_observed_changes(self, provider: str, records: List[Any], cluster: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/changes/observed — deliver audit-log records for bypass detection.

        Required scope: change:observe. ``provider`` is aws_cloudtrail, azure_activity, gcp_audit,
        launchdarkly_audit, cloudflare_audit, github_audit or kubernetes_audit (which needs ``cluster``).
        """
        body: Dict[str, Any] = {"provider": provider, "records": records}
        if cluster:
            body["cluster"] = cluster
        return self._post("/api/v1/changes/observed", body)

    def report_check_result(self, result: Dict[str, Any]) -> Dict[str, Any]:
        """POST /api/v1/checks/results — report one deployment check run from CI as evidence.

        Required scope: checks:report. Keys: checkKey, checkVersion, stage, status
        (passed | failed | error), idempotencyKey, and optionally durationMs, runUrl,
        environmentSlug, releaseRef, and monthlyCostUsd for cost estimate checks
        (V19 then decides pass or fail against the check's limit and returns
        recordedStatus, statusReason and monthlyCostDeltaCents), and findings
        ({"critical": n, "high": n, "medium": n, "low": n}) for security scan checks
        (V19 fails a result over the check's critical or high limit), or sarif (the
        scanner's SARIF 2.1.0 log, up to 4 MB; V19 reads the findings itself), and coverage
        ({"linePercent": 84.2, "branchPercent": 71.0}) for code coverage checks (V19 fails a
        result under the check's minimum or past its allowed drop). Idempotent on idempotencyKey.
        """
        return self._post("/api/v1/checks/results", result)

    def pipeline_run(self, run_id: str) -> Dict[str, Any]:
        """GET /api/v1/pipelines/runs/{id} — poll a run's status."""
        return self._get(f"/api/v1/pipelines/runs/{run_id}")

    def list_pipeline_runs(
        self,
        limit: Optional[int] = None,
        cursor: Optional[str] = None,
        status: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        GET /api/v1/pipelines/runs — list recent pipeline runs.

        Args:
            limit:  1..100, default 25.
            cursor: paginate by runId (descending creation order).
            status: filter by status ('running' | 'succeeded' | 'failed' |
                    'awaiting_approval').

        Returns the raw JSON: {ok, runs[], nextCursor}.
        """
        params: Dict[str, str] = {}
        if limit is not None:
            params["limit"] = str(limit)
        if cursor:
            params["cursor"] = cursor
        if status:
            params["status"] = status
        qs = "&".join(f"{k}={v}" for k, v in params.items())
        path = "/api/v1/pipelines/runs" + (f"?{qs}" if qs else "")
        return self._get(path)

    def decide_approval(
        self,
        run_id: str,
        decision: str,
        reason: Optional[str] = None,
        approver_user_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """POST /api/v1/pipelines/runs/{id}/decide — vote on a paused stage.

        Pipeline gates default to requiredApprovers=2: a single call
        records ONE vote. The returned dict's ``isTerminal`` is True only
        when this call tipped the gate to a terminal status.

        Args:
            run_id: pipeline run id (from start_coding_run).
            decision: ``"approved"`` or ``"rejected"``.
            reason: optional free-text rationale (audited).
            approver_user_id: optional override; defaults to ``api_key:<id>``.

        Required scope: pipeline:trigger.
        """
        if decision not in ("approved", "rejected"):
            raise ValueError('decision must be "approved" or "rejected"')
        body: Dict[str, Any] = {"decision": decision}
        if reason:
            body["reason"] = reason
        if approver_user_id:
            body["approverUserId"] = approver_user_id
        return self._post(f"/api/v1/pipelines/runs/{run_id}/decide", body)

    def start_coding_run(
        self,
        instruction: str,
        repo_ref: str,
        branch_hint: Optional[str] = None,
        metadata: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        """POST /api/v1/pipelines/runs — trigger a coding pipeline run."""
        body: Dict[str, Any] = {
            "pipelineId": "ai_coding",
            "instruction": instruction,
            "repoRef": repo_ref,
        }
        if branch_hint:
            body["branchHint"] = branch_hint
        if metadata:
            body["metadata"] = metadata
        return self._post("/api/v1/pipelines/runs", body)

    # ------------------------------- agent governance gateway (A10)

    def check_agent_action(self, action_kind: str, target: str, summary: str, environment: str = "unknown", agent_name: Optional[str] = None, changed_files: Optional[list] = None) -> Dict[str, Any]:
        """POST /api/v1/governance/check — may an agent do this? Stores nothing. Scope: governance:read."""
        return self._post("/api/v1/governance/check", _agent_action(action_kind, target, summary, environment, agent_name, changed_files))

    def request_agent_approval(self, action_kind: str, target: str, summary: str, environment: str = "unknown", agent_name: Optional[str] = None, changed_files: Optional[list] = None, model: Optional[str] = None, tools: Optional[list] = None) -> Dict[str, Any]:
        """POST /api/v1/governance/requests — request approval for one exact action. Scope: governance:request.

        ``model`` and ``tools`` are optional facts for the change passport; they never change what is approved.
        """
        body = _agent_action(action_kind, target, summary, environment, agent_name, changed_files)
        if model:
            body["model"] = model
        if tools:
            body["tools"] = list(tools)
        return self._post("/api/v1/governance/requests", body)

    def get_agent_approval(self, request_id: str) -> Dict[str, Any]:
        """GET /api/v1/governance/requests/{id} — proceed only when request.mayProceed is true. Scope: governance:read."""
        return self._get(f"/api/v1/governance/requests/{quote(request_id, safe='')}")

    def record_agent_outcome(self, request_id: str, outcome: str, detail: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/governance/requests/{id}/outcome — outcome: succeeded | failed | abandoned. Scope: governance:request."""
        body: Dict[str, Any] = {"outcome": outcome}
        if detail:
            body["detail"] = detail
        return self._post(f"/api/v1/governance/requests/{quote(request_id, safe='')}/outcome", body)

    def report_emergency_change(self, report: Dict[str, Any]) -> Dict[str, Any]:
        """POST /api/v1/governance/emergency-changes — report a release let through under the outage fallback rule
        while V19 could not be reached (the record scripts/v19-gate/gate.sh writes). Scope: governance:request."""
        return self._post("/api/v1/governance/emergency-changes", report)

    def get_agent_credentials(self, request_id: str, audience: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/governance/requests/{id}/credentials — one short-lived OpenID Connect token for a
        person-approved deploy, infra_change, data_migration or run_command in a named environment.
        Subject: org:<workspace>:env:<slug>:agent. Scope: governance:request."""
        body: Dict[str, Any] = {"audience": audience} if audience else {}
        return self._post(f"/api/v1/governance/requests/{quote(request_id, safe='')}/credentials", body)

    # ------------------------------- V19 Hosting

    def deploy_hosting_folder(self, app: str, archive: bytes, message: Optional[str] = None, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/hosting/apps/{app}/deployments — deploy a folder (a gzip'd tar without a top folder, at
        most 50 MB) to the app's preview server. Returns {"data": {"id", "url", "status", ...}}. Production still
        goes through Git and the deploy gates. Scope: deploy:request. Pass idempotency_key (8–200 characters, e.g.
        the CI run id) so a retried upload of the same folder returns the first deployment instead of a second build."""
        from urllib.parse import quote
        headers = {"Content-Type": "application/gzip"}
        if message:
            headers["X-V19-Message"] = message[:120]
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        return self._execute("POST", f"/api/v1/hosting/apps/{quote(app, safe='')}/deployments", None, headers, raw_body=archive)

    def get_hosting_deployment(self, deployment_id: str, after: Optional[str] = None) -> Dict[str, Any]:
        """GET /api/v1/hosting/deployments/{id} — status, address and log lines after `after` (a log line id)
        of one folder deployment. Scope: deploy:request."""
        from urllib.parse import quote
        query = f"?after={quote(after, safe='')}" if after else ""
        return self._get(f"/api/v1/hosting/deployments/{quote(deployment_id, safe='')}{query}")

    def get_hosting_canary(self, app: str) -> Dict[str, Any]:
        """GET /api/v1/hosting/apps/{app}/canary — each environment's gradual-rollout setting and the release
        rolling out there now (share of traffic, step, requests/errors/p95 against the live version).
        Scope: deploy:request."""
        from urllib.parse import quote
        return self._get(f"/api/v1/hosting/apps/{quote(app, safe='')}/canary")

    def act_on_hosting_canary(self, app: str, environment: str, action: str) -> Dict[str, Any]:
        """POST /api/v1/hosting/apps/{app}/canary — "advance" to the next step, "promote" to all traffic, or
        "rollback" to the live version, for the environment's running gradual rollout. Audited.
        Scope: deploy:request (explicit)."""
        from urllib.parse import quote
        if action not in ("advance", "promote", "rollback"):
            raise ValueError("action must be advance, promote or rollback")
        return self._post(f"/api/v1/hosting/apps/{quote(app, safe='')}/canary", {"environment": environment, "action": action})

    def list_hosting_apps(self) -> Dict[str, Any]:
        """GET /api/v1/hosting/apps — every hosted app with its environments, their address and the release live
        in each. Scope: hosting:read."""
        return self._get("/api/v1/hosting/apps")

    def list_hosting_releases(self, app: str, environment: Optional[str] = None, limit: Optional[int] = None) -> Dict[str, Any]:
        """GET /api/v1/hosting/apps/{app}/releases — releases newest first with where each stands (live,
        rolling_out, building, failed, replaced, removed, cancelled), commit, who started it and health. Scope: hosting:read."""
        params: Dict[str, Any] = {}
        if environment:
            params["environment"] = environment
        if limit:
            params["limit"] = int(limit)
        query = f"?{urlencode(params)}" if params else ""
        return self._get(f"/api/v1/hosting/apps/{quote(app, safe='')}/releases{query}")

    def get_hosting_release(self, app: str, release_id: str) -> Dict[str, Any]:
        """GET /api/v1/hosting/apps/{app}/releases/{id} — one release: state, address, health next to the release
        before, what changed since it (from GitHub) and why it failed, if it did. Scope: hosting:read."""
        return self._get(f"/api/v1/hosting/apps/{quote(app, safe='')}/releases/{quote(release_id, safe='')}")

    def promote_hosting_release(self, app: str, to: str, idempotency_key: str, from_environment: Optional[str] = None,
                                change_ticket: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/hosting/apps/{app}/releases — run the release live in one environment (default: the nearest
        one below `to` that has one) in `to`: the same commit, as a governed deploy acting as the key's owner. Every
        gate applies and there is no emergency bypass. A 409 deploy_approval_required means people were asked to
        approve; call again with the same idempotency_key once they have. Scope: deploy:request (explicit)."""
        body: Dict[str, Any] = {"to": to}
        if from_environment:
            body["from"] = from_environment
        if change_ticket:
            body["changeTicket"] = change_ticket
        return self._post(f"/api/v1/hosting/apps/{quote(app, safe='')}/releases", body, {"Idempotency-Key": idempotency_key})

    def redeploy_hosting_app(self, app: str, environment: str, idempotency_key: str, ref: Optional[str] = None,
                             change_ticket: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/hosting/apps/{app}/releases — deploy the branch live in `environment` again (or `ref`), so
        changed variables apply. A governed deploy acting as the key's owner; same rules as promote_hosting_release.
        Scope: deploy:request (explicit)."""
        body: Dict[str, Any] = {"environment": environment}
        if ref:
            body["ref"] = ref
        if change_ticket:
            body["changeTicket"] = change_ticket
        return self._post(f"/api/v1/hosting/apps/{quote(app, safe='')}/releases", body, {"Idempotency-Key": idempotency_key})

    def cancel_hosting_release(self, app: str, release_id: str, note: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/hosting/apps/{app}/releases/{id}/cancel — cancel a release still in progress (queued,
        building, downloading its image or starting). The version serving now keeps serving; a build already running
        finishes first and nothing it built starts. Never starts, approves or rolls back anything.
        Scope: deploy:request (explicit)."""
        body: Dict[str, Any] = {"note": note} if note else {}
        return self._post(f"/api/v1/hosting/apps/{quote(app, safe='')}/releases/{quote(release_id, safe='')}/cancel", body)

    def read_hosting_logs(self, app: str, kind: str = "runtime", environment: Optional[str] = None, level: Optional[str] = None,
                          status: Optional[str] = None, find: Optional[str] = None, after: Optional[str] = None, lines: Optional[int] = None) -> Dict[str, Any]:
        """GET /api/v1/hosting/apps/{app}/logs — runtime output (kind="runtime") or logged requests
        (kind="requests"), oldest first. Pass the previous answer's "cursor" as `after` to get only newer lines
        (follow). Scope: hosting:read."""
        if kind not in ("runtime", "requests"):
            raise ValueError("kind must be runtime or requests")
        params: Dict[str, Any] = {"kind": kind}
        for key, value in (("environment", environment), ("level", level), ("status", status), ("find", find), ("after", after), ("lines", lines)):
            if value:
                params[key] = value
        return self._get(f"/api/v1/hosting/apps/{quote(app, safe='')}/logs?{urlencode(params)}")

    def list_hosting_env(self, app: str) -> Dict[str, Any]:
        """GET /api/v1/hosting/apps/{app}/env — what each environment of the app starts with, variable by variable:
        plain values and where they come from, V19 secrets by name only (value None). Scope: hosting:read."""
        return self._get(f"/api/v1/hosting/apps/{quote(app, safe='')}/env")

    def list_hosting_domains(self, app: str) -> Dict[str, Any]:
        """GET /api/v1/hosting/apps/{app}/domains — where each environment's custom domains stand: the step, the exact
        DNS records to add, change or remove, the www/bare partner worth adding, where a domain redirects (redirectsTo) and
        HTTPS. Read-only. Scope: hosting:read."""
        return self._get(f"/api/v1/hosting/apps/{quote(app, safe='')}/domains")

    def set_hosting_variable(self, app: str, key: str, value: str, environment: str, plain: bool = False) -> Dict[str, Any]:
        """POST /api/v1/hosting/apps/{app}/env — add or change one app variable in one environment (slug, name or id)
        or "*" for every environment. A credential-looking name or value is refused unless plain=True (credentials
        belong in V19 Secrets). Applies from the next deploy. Scope: hosting:variables, key of an owner or admin."""
        return self._post(f"/api/v1/hosting/apps/{quote(app, safe='')}/env", {"key": key, "value": value, "environment": environment, "plain": bool(plain)})

    def remove_hosting_variable(self, app: str, key: str, environment: str) -> Dict[str, Any]:
        """DELETE /api/v1/hosting/apps/{app}/env — remove one app variable from one environment or "*".
        Scope: hosting:variables, key of an owner or admin."""
        return self._execute("DELETE", f"/api/v1/hosting/apps/{quote(app, safe='')}/env?{urlencode({'key': key, 'environment': environment})}", None)

    def set_hosting_preview_variable(self, app: str, key: str, value: str, branch: Optional[str] = None, plain: bool = False) -> Dict[str, Any]:
        """POST /api/v1/hosting/apps/{app}/env — add or change one app variable only previews get: every preview
        (branch None) or only pull-request previews from that branch. Plain values; the same credential check applies.
        Scope: hosting:variables, key of an owner or admin."""
        body: Dict[str, Any] = {"key": key, "value": value, "preview": True, "plain": bool(plain)}
        if branch:
            body["branch"] = branch
        return self._post(f"/api/v1/hosting/apps/{quote(app, safe='')}/env", body)

    def remove_hosting_preview_variable(self, app: str, key: str, branch: Optional[str] = None) -> Dict[str, Any]:
        """DELETE /api/v1/hosting/apps/{app}/env — remove one preview variable (branch None: the one for every preview).
        Scope: hosting:variables, key of an owner or admin."""
        query: Dict[str, str] = {"key": key, "preview": "1"}
        if branch:
            query["branch"] = branch
        return self._execute("DELETE", f"/api/v1/hosting/apps/{quote(app, safe='')}/env?{urlencode(query)}", None)

    def list_hosting_shared_variables(self) -> Dict[str, Any]:
        """GET /api/v1/hosting/shared-variables — the workspace's shared variables, the apps each is linked to and
        the apps whose own variable of the same name wins. Scope: hosting:read."""
        return self._get("/api/v1/hosting/shared-variables")

    def set_hosting_shared_variable(self, key: str, value: str, apps: List[str], environment: str = "*", plain: bool = False) -> Dict[str, Any]:
        """POST /api/v1/hosting/shared-variables — add or replace one shared variable linked to these apps (slugs).
        environment: an environment slug, "*" for every environment, or "preview". Scope: hosting:variables, key of
        an owner or admin. The value is never echoed back."""
        body: Dict[str, Any] = {"key": key, "value": value, "apps": apps, "environment": environment}
        if plain:
            body["plain"] = True
        return self._execute("POST", "/api/v1/hosting/shared-variables", body)

    def remove_hosting_shared_variable(self, key: str, environment: str = "*") -> Dict[str, Any]:
        """DELETE /api/v1/hosting/shared-variables — remove one shared variable. Scope: hosting:variables."""
        return self._execute("DELETE", f"/api/v1/hosting/shared-variables?{urlencode({'key': key, 'environment': environment})}", None)

    # ------------------------------- internals

    def list_flags(self) -> Dict[str, Any]:
        """GET /api/v1/flags — every V19 flag with what each environment serves and any change in flight.
        To read flag values in an app, use OpenFeature with an OFREP provider. Scope: flags:read."""
        return self._get("/api/v1/flags")

    def request_flag_change(self, flag_key: str, environment: str, enabled: bool, reason: str, on_variant: Optional[str] = None, off_variant: Optional[str] = None, steps: Optional[List[int]] = None, step_minutes: Optional[int] = None, auto_revert: Optional[bool] = None, scheduled_for: Optional[str] = None, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """POST /api/v1/flags/flips — ask to change what a V19 flag serves in one environment, as the key's owner.
        Each step (e.g. steps=[10, 50, 100]) passes the environment's freezes, change window, approvals and staged
        rollout; one approval covers every step. Scope: flags:flip. Pass ``idempotency_key`` so a retried request
        returns the first answer instead of asking twice."""
        body: Dict[str, Any] = {"flagKey": flag_key, "environment": environment, "enabled": enabled, "reason": reason}
        for k, v in (("onVariant", on_variant), ("offVariant", off_variant), ("steps", steps), ("stepMinutes", step_minutes), ("autoRevert", auto_revert), ("scheduledFor", scheduled_for)):
            if v is not None:
                body[k] = v
        return self._execute("POST", "/api/v1/flags/flips", body, {"Idempotency-Key": idempotency_key} if idempotency_key else None)

    def report_flag_health(self, environment: str, verdict: str, reasons: Optional[List[str]] = None, flag_keys: Optional[List[str]] = None) -> Dict[str, Any]:
        """POST /api/v1/flags/signals — report release health ("healthy", "degraded" or "unhealthy"). "unhealthy"
        returns V19 flag changes rolling out there (or finished within the hour) with automatic revert on to
        what they served before. Scope: flags:flip."""
        if verdict not in ("healthy", "degraded", "unhealthy"):
            raise ValueError("verdict must be healthy, degraded or unhealthy")
        body: Dict[str, Any] = {"environment": environment, "verdict": verdict}
        if reasons is not None:
            body["reasons"] = reasons
        if flag_keys is not None:
            body["flagKeys"] = flag_keys
        return self._post("/api/v1/flags/signals", body)

    def _get(self, path: str) -> Dict[str, Any]:
        return self._execute("GET", path, None)

    def _post(self, path: str, body: Dict[str, Any], extra_headers: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
        return self._execute("POST", path, body, extra_headers)

    def _execute(
        self, method: str, path: str, body: Optional[Dict[str, Any]], extra_headers: Optional[Dict[str, str]] = None,
        raw_body: Optional[bytes] = None,
    ) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        data: Optional[bytes] = None
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "User-Agent": "VisionXIXLabs-Python/1.0",
        }
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if raw_body is not None:
            data = raw_body
        if extra_headers:
            headers.update(extra_headers)

        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                status = resp.status
                raw = resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as e:
            raise _api_error_from_http(e) from None
        if not raw:
            return {}
        try:
            return json.loads(raw)
        except ValueError:
            # A captive portal, proxy or login page answered instead of the V19 API.
            raise VXLApiError(
                status, "invalid_response",
                "The server's answer was not JSON, so it did not come from the V19 API "
                "(a proxy, captive portal or wrong VXL_API_BASE can cause this).",
            ) from None


def _api_error_from_http(e: "urllib.error.HTTPError") -> VXLApiError:
    raw = e.read().decode("utf-8", errors="replace")
    status = e.code
    code = "http_error"
    message = raw or f"HTTP {status}"
    server_message: Optional[str] = None
    retry_after = None
    try:
        parsed = json.loads(raw)
        if isinstance(parsed.get("error"), str):
            code = parsed["error"]
        if isinstance(parsed.get("message"), str):
            message = server_message = parsed["message"]
    except Exception:
        pass
    retry_header = e.headers.get("Retry-After") if e.headers else None
    if retry_header:
        try:
            retry_after = int(retry_header)
        except ValueError:
            retry_after = None
    return VXLApiError(status, code, message, retry_after, server_message)


# ============================ webhook verification ============================

def verify_webhook_signature(
    raw_body: str,
    signature_hex: str,
    timestamp_sec: int,
    secret: str,
    tolerance_seconds: int = 300,
    now: Optional[float] = None,
) -> bool:
    """
    Verify the HMAC-SHA256 signature on an inbound webhook delivery.

    Returns True only when both the signature matches AND the timestamp
    is within the tolerance window. Uses `hmac.compare_digest` for
    constant-time comparison.
    """
    current = now if now is not None else time.time()
    skew = abs(int(current) - timestamp_sec)
    if skew > tolerance_seconds:
        return False

    payload = f"{timestamp_sec}.{raw_body}".encode("utf-8")
    expected = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature_hex.lower())


def _agent_action(action_kind: str, target: str, summary: str, environment: str, agent_name: Optional[str], changed_files: Optional[list] = None) -> Dict[str, Any]:
    body: Dict[str, Any] = {"actionKind": action_kind, "target": target, "summary": summary, "environment": environment}
    if agent_name:
        body["agentName"] = agent_name
    if changed_files:
        body["changedFiles"] = list(changed_files)
    return body
