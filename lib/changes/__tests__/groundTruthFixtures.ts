import type { GtGoverned, GtObserved, GtWatch } from "@/lib/changes/groundTruth";

/** A fixed "now" so the 30-day window, and so every x position, is the same on every run. */
export const GT_NOW = new Date("2026-12-05T12:00:00Z");
const at = (daysAgo: number) => new Date(GT_NOW.getTime() - daysAgo * 86_400_000).toISOString();
const seen = (id: string, provider: string, environment: string, daysAgo: number, by: string | null, byId: string | null, extra: Partial<GtObserved> = {}): GtObserved => ({
  id, provider, environment, actor: "role/v19-deploy", action: "UpdateService", resource: "payments-api", occurredAt: at(daysAgo), explained: by !== null, explainedBy: by, explainedById: byId, acknowledgedAt: null, ...extra,
});
const governed = (id: string, daysAgo: number, status: string, extra: Partial<GtGoverned> = {}): GtGoverned => ({
  id, environment: "Production (us-east-1)", kind: "config", target: "payments-api", summary: "Raise the rate limit for partner traffic", blastRadiusPercent: 10, status, blockedReason: null, createdAt: at(daysAgo), appliedAt: status === "applied" ? at(daysAgo - 0.01) : null, ...extra,
});

export const GT_OBSERVED: GtObserved[] = [
  seen("o1", "aws_cloudtrail", "Production (us-east-1)", 28.8, "deployment", "d31"),
  seen("o2", "kubernetes_audit", "Production (us-east-1)", 28.7, "deployment", "d31"),
  seen("o3", "kubernetes_audit", "Production (us-east-1)", 26.4, "deployment", "d32"),
  seen("o4", "aws_cloudtrail", "Production (us-east-1)", 23.9, "governed_change", "g88"),
  seen("o5", "aws_cloudtrail", "Production (us-east-1)", 21.6, "deployment", "d33"),
  seen("o6", "github_audit", "Production (us-east-1)", 22.2, "deployment", "d33", { actor: "v19-bot", action: "protected_branch.update", resource: "payments-api/main" }),
  seen("o7", "kubernetes_audit", "Production (us-east-1)", 18.6, "deployment", "d34"),
  seen("o8", "azure_activity", "Production (westeurope)", 16.0, "governed_change", "g91"),
  seen("o9", "aws_cloudtrail", "Production (us-east-1)", 13.8, "deployment", "d35"),
  seen("o10", "kubernetes_audit", "Production (us-east-1)", 13.7, "deployment", "d35"),
  seen("o11", "kubernetes_audit", "Production (us-east-1)", 10.0, "deployment", "d36"),
  seen("o12", "azure_activity", "Production (westeurope)", 8.3, "governed_change", "g94"),
  seen("o13", "aws_cloudtrail", "Production (us-east-1)", 4.7, "deployment", "d37"),
  seen("o14", "kubernetes_audit", "Production (us-east-1)", 1.1, "deployment", "d38"),
  seen("o15", "kubernetes_audit", "Production (us-east-1)", 12.2, null, null, { actor: "system:serviceaccount:ops:hotfix", action: "patch deployment", resource: "payments/checkout-api" }),
  seen("o16", "aws_cloudtrail", "Production (us-east-1)", 3.7, null, null, { actor: "arn:aws:iam::412907735618:user/dana.k", action: "AuthorizeSecurityGroupIngress", resource: "sg-0a91c3 (payments-api)" }),
  seen("o17", "aws_cloudtrail", "Production (us-east-1)", 19.9, null, null, { actor: "user/lee.m", action: "PutBucketPolicy", resource: "nw-statements", acknowledgedAt: at(19) }),
];

export const GT_CHANGES: GtGoverned[] = [
  governed("g88", 24, "applied"),
  governed("g91", 16.1, "applied", { kind: "feature_flag", target: "new-ledger", environment: "Production (westeurope)" }),
  governed("g94", 8.4, "applied", { kind: "firewall", target: "partner-allow-list", environment: "Production (westeurope)" }),
  governed("g95", 6.5, "halted", { summary: "Tighten connection pool limits" }),
  governed("g89", 20.5, "blocked", { blockedReason: "first_stage_too_wide", blastRadiusPercent: 100 }),
  governed("g92", 11.9, "blocked", { blockedReason: "change_ticket_required", kind: "database" }),
  governed("g96", 2.9, "blocked", { blockedReason: "approval_required" }),
  governed("g97", 0.2, "awaiting_approval", { kind: "feature_flag", target: "instant-payouts" }),
];

export const GT_WATCHES: GtWatch[] = [
  { environment: "Production (us-east-1)", lastSeenAt: at(1.1), state: "receiving" },
  { environment: "Production (westeurope)", lastSeenAt: at(8.3), state: "quiet" },
  { environment: "Production (gcp europe-west1)", lastSeenAt: null, state: "never" },
];
