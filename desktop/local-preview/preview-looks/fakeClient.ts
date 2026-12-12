// Synthetic data for a local look at the approvals list. Nothing here reaches a server.
const sha = "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b";
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const visit = (over: Record<string, unknown>) => ({ id: "v1", host: "staging.northwind.example", actor: "person", byName: "Dana Ortiz", byYou: false, approvalId: null, pullRequestNumber: null, gatewayRequestId: null, repositoryFullName: "northwind-bank/payments-api", commitSha: sha, liveCommitSha: sha, match: "same", buildChanged: false, startedAt: ago(6), seconds: 120, pages: [{ path: "/", title: "", at: ago(6) }, { path: "/checkout", title: "", at: ago(5) }], refusedCount: 0, probe: null, screenshots: [], ...over });
const address = { host: "staging.northwind.example", url: "https://staging.northwind.example/", label: "Payments API · Staging", source: "hosting", environmentId: "stage", environmentName: "Staging", repositoryFullName: "northwind-bank/payments-api", pullRequestNumber: null, liveCommitSha: sha, liveSince: null };
const approval = (over: Record<string, unknown>) => ({ id: "a1", environmentId: "stage", repositoryFullName: "northwind-bank/payments-api", commitSha: sha, status: "pending", requiredApprovals: 2, approvals: 1, createdAt: ago(42), expiresAt: new Date(Date.now() + 86_400_000).toISOString(), kind: "deploy", reason: "Rate limiting for card payments", requester: "Lee Park", ...over });
const answers: Record<string, unknown> = {
  listDeployApprovalsToDecide: { requests: [approval({}), approval({ id: "a2", environmentId: "prod", reason: "Fix refund rounding", createdAt: ago(8) })] },
  listMyDeployApprovals: { requests: [approval({ id: "a3", requester: "You", createdAt: ago(120) })] },
  getPreview: { enabled: true, canManage: false, targets: [address, { ...address, host: "pay.northwind.example", url: "https://pay.northwind.example/", label: "Payments API · Production", environmentId: "prod", environmentName: "Production", liveCommitSha: "9".repeat(40) }], visits: [visit({ approvalId: "a1" }), visit({ id: "v2", approvalId: "a1", byYou: true, byName: "You", startedAt: ago(3), seconds: 95 }), visit({ id: "v3", approvalId: "a3", match: "unknown", liveCommitSha: null })] },
  listGatewayRequestsToDecide: {
    requests: [{ id: "g1", agentName: "release-bot", actionKind: "deploy", environment: "Staging", environmentId: "stage", target: "northwind-bank/payments-api", summary: "Deploy payments-api 1.4 to staging", riskLevel: "medium", awaitingSecondApprover: false, createdAt: ago(4), expiresAt: new Date(Date.now() + 3_600_000).toISOString(), visits: [{ ...visit({ id: "v4", gatewayRequestId: "g1", byYou: true, byName: "You", commitSha: null, match: "unknown", startedAt: ago(2) }), phase: "before_decision" }] }],
    toCheck: [
      { id: "g2", agentName: "docs-bot", environment: "Staging", environmentId: "stage", target: "northwind-bank/docs", summary: "", decidedAt: ago(90), outcome: "succeeded", outcomeAt: ago(80), visits: [{ ...visit({ id: "v5", gatewayRequestId: "g2", commitSha: null, match: "unknown", startedAt: ago(70) }), phase: "after_outcome" }] },
      { id: "g3", agentName: "infra-bot", environment: "Staging", environmentId: "stage", target: "northwind-bank/infra", summary: "", decidedAt: ago(30), outcome: null, outcomeAt: null, visits: [] },
      { id: "g4", agentName: "migrate-bot", environment: "Staging", environmentId: "stage", target: "northwind-bank/payments-api", summary: "", decidedAt: ago(50), outcome: "failed", outcomeAt: ago(45), visits: [] },
    ],
  },
};
export const desktopClient = new Proxy({}, { get: (_t, name: string) => async () => (name in answers ? { ok: true, data: answers[name] } : { ok: false, error: "not_in_this_preview" }) }) as never;
export type DeployApprovalRequestView = never; export type GatewayApprovalRequestView = never; export type GatewayLookView = never; export type GatewayRequestToCheckView = never;
