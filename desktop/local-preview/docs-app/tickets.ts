// Sample answers for the Tickets screen, which reads /api/desktop/tickets with fetch rather than the client.
// Northwind Bank incidents and change tickets only; nothing leaves the browser.
const now = Date.now();
const at = (min: number) => new Date(now + min * 60_000).toISOString();
const workspace = { workspaceId: "ws_northwind", actorId: "u_alex" };
const owner = (userId: string, displayName: string) => ({ state: "assigned", userId, displayName });

const incidents = [
  { id: "INC-118", title: "Checkout payments failing for some card types", releaseId: "payments-api-v2-14-1", releaseContext: { application: "payments-api", environment: "Production" }, status: "open", severity: "critical", summary: "Card authorizations for one issuer return a timeout after the v2.14.0 deploy.", reportedAt: at(-95), mitigatedAt: null, resolvedAt: null, owner: owner("u_sam", "Sam Okafor"), responseTarget: { deadline: at(25), priority: "P0", decision: "accepted" } },
  { id: "INC-117", title: "Ledger sync running late", releaseId: "ledger-sync-v1-10-0", releaseContext: { application: "ledger-sync", environment: "Production" }, status: "mitigated", severity: "high", summary: "The nightly batch finished 40 minutes after the reporting cut-off.", reportedAt: at(-60 * 20), mitigatedAt: at(-60 * 19 + 20), resolvedAt: null, owner: owner("u_jordan", "Jordan Lee") },
  { id: "INC-116", title: "Card portal theme shows the wrong logo", releaseId: "cr3", releaseContext: { application: "card-portal", environment: "Staging" }, status: "resolved", severity: "low", summary: null, reportedAt: at(-60 * 50), mitigatedAt: at(-60 * 49), resolvedAt: at(-60 * 47), owner: owner("u_priya", "Priya Shah") },
  { id: "INC-114", title: "Card authorizations failing", releaseId: "payments-api-v2-14-1", releaseContext: { application: "payments-api", environment: "Production" }, status: "resolved", severity: "critical", summary: "Rolled back to v2.13.4; root cause was a connection pool limit.", reportedAt: at(-60 * 24 * 4), mitigatedAt: at(-60 * 24 * 4 + 18), resolvedAt: at(-60 * 24 * 4 + 140), owner: owner("u_sam", "Sam Okafor") },
  { id: "INC-112", title: "Statement emails delayed", releaseId: "ledger-sync-v1-10-0", releaseContext: { application: "notifications", environment: "Production" }, status: "resolved", severity: "medium", summary: null, reportedAt: at(-60 * 24 * 6), mitigatedAt: at(-60 * 24 * 6 + 45), resolvedAt: at(-60 * 24 * 6 + 200), owner: owner("u_priya", "Priya Shah") },
].map(row => ({ ...row, kind: "incident" }));

const changes = [
  { id: "chg_2291", title: "Rotate payments-api database credentials", reference: "CHG-2291", provider: "servicenow", type: "change_request", status: "approved", priority: "high", observedAt: at(-300), relatedReleases: 1 },
  { id: "chg_2287", title: "Re-run the failed ledger-sync deploy in staging", reference: "CHG-2287", provider: "servicenow", type: "change_request", status: "in_progress", priority: "normal", observedAt: at(-600), relatedReleases: 1 },
  { id: "pay_412", title: "Checkout retries for issuer timeouts", reference: "PAY-412", provider: "jira", type: "bug", status: "in_progress", priority: "critical", observedAt: at(-80), relatedReleases: 1 },
].map(row => ({ ...row, kind: "change" }));

export function answer(url: URL): unknown {
  const q = url.searchParams;
  const incident = q.get("deploymentIncidentId");
  if (incident) {
    const row = incidents.find(item => item.id === incident);
    return row && { ...workspace, incidentId: row.id, incidentStatus: row.status,
      release: { id: row.releaseId, tag: row.releaseId === "payments-api-v2-14-1" ? "v2.14.1" : "v1.10.0", commit: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", status: "deployed" },
      evidence: { state: "recorded", generatedAt: at(-120), branchCheckCount: 6, changeTicketCount: 1, readiness: { score: 82, evaluatedAt: at(-118) } },
      recovery: { state: "recorded", releaseId: "rel_2134", tag: "v2.13.4", commit: "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b" } };
  }
  const triage = q.get("incidentTriageId");
  if (triage) {
    const row = incidents.find(item => item.id === triage);
    return row && { ...workspace, incidentId: row.id, releaseId: row.releaseId, recommendation: { id: `tri_${row.id}`, priority: "P0", suggestedTeam: "Payments on-call", rationale: "Production checkout is failing for customers and the incident started within an hour of the v2.14.0 deploy.", decision: "accepted", decidedAt: at(-90), overridePriority: null, generatedAt: at(-94) } };
  }
  const activity = q.get("incidentActivityId");
  if (activity) {
    const row = incidents.find(item => item.id === activity);
    return row && { ...workspace, incidentId: row.id, releaseId: row.releaseId, limited: false, events: row.mitigatedAt ? [{ id: `ev_${row.id}_m`, action: "mitigate", recordedAt: row.mitigatedAt }] : [] };
  }
  const change = q.get("changeTicketId");
  if (change) return { ...workspace, ticketId: change, incomplete: false, releases: [{ id: "payments-api-v2-14-1", tag: "v2.14.1" }] };
  if ([...q.keys()].length) return undefined;
  return { ...workspace, assignmentAvailable: true, sources: { changes: { state: "available", limited: false }, incidents: { state: "available", limited: false } }, records: [...incidents, ...changes] };
}

const realFetch = window.fetch.bind(window);
window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.pathname === "/api/desktop/tickets/incident-updates" && (init?.method ?? "GET") === "GET") {
    const incidentId = url.searchParams.get("incidentId") ?? "", releaseId = url.searchParams.get("releaseId") ?? "";
    const notes = incidentId === "INC-118" ? [
      { id: "n2", body: "Issuer confirms their gateway times out above 2 s. Holding the v2.14.1 fix for approval.", recordedAt: at(-40), authoredByYou: false },
      { id: "n1", body: "Timeouts started at the v2.14.0 deploy. Only one card issuer affected so far.", recordedAt: at(-80), authoredByYou: false },
    ] : [];
    const data = { workspaceId: "ws_northwind", actorId: "u_alex", incidentId, releaseId, canWrite: true, attachableEvidence: null, limited: false, notes };
    return new Promise(r => setTimeout(() => r(new Response(JSON.stringify({ ok: true, data }), { status: 200, headers: { "Content-Type": "application/json" } })), 300));
  }
  if (url.pathname === "/api/desktop/tickets" && (init?.method ?? "GET") === "GET") {
    (window as any).__calls?.push(`fetch:tickets${url.search}`);
    const body = answer(url);
    return new Promise(r => setTimeout(() => r(body === undefined ? new Response("{}", { status: 404 }) : new Response(JSON.stringify({ ok: true, data: body }), { status: 200, headers: { "Content-Type": "application/json" } })), 300));
  }
  return realFetch(input, init);
};
