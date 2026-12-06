/**
 * /control/agent-gateway — Agent governance gateway (A10).
 * Workspace members see what AI agents asked to do; owners and admins
 * approve or reject pending requests. Agents use /api/v1/mcp or the
 * /api/v1/governance REST endpoints with a governance-scoped API key.
 */
import { ACTION_KIND_LABEL, ENVIRONMENT_LABEL, type ActionKind, type GatewayEnvironment } from "@/lib/agentGateway/policyKernel";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { listAgentScorecards, listGatewayRequests } from "@/lib/agentGateway/gatewayService";
import { CockpitPageHeader } from "@/components/cockpit/CockpitPageHeader";
import { StatusDot } from "@/components/cockpit/StatusDot";
import type { StatusTone } from "@/lib/cockpit/statusTone";
import { AgentGatewayDecision } from "@/components/agentGateway/AgentGatewayDecision";
import { Reach } from "@/components/cockpit/Reach";
import { prisma } from "@/lib/db";
import { ALWAYS_ENFORCED, firewallPosture, type FirewallFinding } from "@/lib/agentGateway/agentFirewallPosture";
import { passportLine } from "@/lib/agentGateway/changePassport";
import { LANE_LABEL } from "@/lib/agentGateway/reviewTriage";
import { listPreviewVisitsForGatewayRequests } from "@/lib/preview/previewStore";
import { GATEWAY_LOOK_PHASE_LABEL, gatewayLookPhase, visitSentence } from "@/lib/preview/previewKernel";
import { listFallbackRules } from "@/lib/governance/outageFallbackService";
import { EmergencyChangeReview, OutageFallbackPanel } from "@/components/governance/OutageFallbackPanel";
import { listExternalGates, listGateConnections } from "@/lib/externalGates/externalGateService";
import { ExternalDeployGates } from "@/components/externalGates/ExternalDeployGates";
import { loadAppEnv } from "@/lib/config/env";

/** Firewall findings from workspace configuration; null when it cannot be read (nothing is guessed). */
async function readFirewallFindings(organizationId: string): Promise<FirewallFinding[] | null> {
  try {
    const [apiKeys, environments] = await Promise.all([
      prisma.apiKey.findMany({ where: { organizationId, revokedAt: null }, take: 500, select: { name: true, scopes: true, expiresAt: true, revokedAt: true } }),
      prisma.environment.findMany({ where: { organizationId }, take: 500, select: { name: true, tier: true, changeWindowRuleJson: true, approvalPolicyId: true } }),
    ]);
    return firewallPosture({ now: new Date(), apiKeys, environments });
  } catch {
    return null;
  }
}

export const metadata: Metadata = { title: "Agent gateway · V19" };
export const dynamic = "force-dynamic";

const GATEWAY_TONE: Record<string, StatusTone> = { pending: "attention", approved: "success", rejected: "failed", completed: "success", failed: "failed", expired: "idle", emergency_unreviewed: "attention", emergency_reviewed: "success" };
const STATUS_LABEL: Record<string, string> = { emergency_unreviewed: "emergency, needs review", emergency_reviewed: "emergency, reviewed" };

const TRUST_LABEL: Record<string, string> = { new: "New", building: "Building a record", reliable: "Reliable", needs_review: "Needs review" };

export default async function AgentGatewayPage() {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId) redirect("/auth/signin?callbackUrl=%2Fcontrol%2Fagent-gateway");
  const organizationId = String(ctx.organizationId);
  const [requests0, scorecards, firewall, gates, fallback] = await Promise.all([listGatewayRequests(organizationId).catch(() => null), listAgentScorecards(organizationId).catch(() => []), readFirewallFindings(organizationId), listExternalGates(organizationId).catch(() => null), listFallbackRules(organizationId).catch(() => null)]);
  const gateConnections = await listGateConnections(organizationId).catch(() => null);
  const appUrl = loadAppEnv().appUrl.replace(/\/$/, "");
  const gateEndpoint = `${appUrl}/api/v1/gates/azure-devops`;
  const requests = requests0;
  // Preview-window looks people recorded on these requests (desktop Deployments → Approvals). None is normal.
  const looks = await listPreviewVisitsForGatewayRequests(organizationId, (requests ?? []).filter((r) => r.environmentId).map((r) => r.id), ctx.userId ? String(ctx.userId) : null).catch(() => new Map<string, never[]>());
  // Names for passport owners and approvers; a lookup failure only shows a generic label.
  const userIds = [...new Set((requests ?? []).flatMap((r) => [r.passport?.ownerUserId, r.decidedByUserId]).filter((v): v is string => typeof v === "string"))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
  const nameOf = (id: string) => { const u = users.find((x) => x.id === id); return u ? u.name || u.email || null : null; };
  return (
    <div className="w-full min-w-0">
      <CockpitPageHeader title="Agent gateway" description="AI agents such as Cursor, Claude Code, GitHub Copilot or your own ask V19 before consequential actions. Review and decide them here." howItWorks={<>
        <p>Connect an agent with an API key that has the governance:read and governance:request permissions, or add the V19 MCP server (/api/v1/mcp) to it. Every action it asks to take appears here with its outcome.</p>
        <p>Deploys, merges, infrastructure, data migrations, secrets and deletes need an owner or admin who did not create the agent&apos;s key. Production secret reads and deletes are always refused. Agents report their own actions: this is a cooperative control point, not a sandbox.</p>
      </>} />
      <section aria-labelledby="agent-firewall-heading" className="mt-6 rounded-xl border border-white/8 bg-white/2 p-4">
        <h2 id="agent-firewall-heading" className="text-base font-medium text-zinc-100">Agent firewall</h2>
        <ul className="mt-3 space-y-1.5 text-sm text-zinc-300">{ALWAYS_ENFORCED.map((r) => <li key={r.id} className="flex gap-2"><span aria-hidden="true" className="text-emerald-300">✓</span><span>{r.rule}</span></li>)}</ul>
        {firewall === null ? <p role="status" className="mt-3 text-sm text-zinc-400">Workspace keys and environments could not be read, so no findings are shown.</p>
          : firewall.length === 0 ? <p className="cockpit-empty-line mt-3">Nothing in this workspace&apos;s keys or production environments weakens these rules.</p>
          : <ul aria-label="Firewall findings" className="mt-3 space-y-2 text-sm">{firewall.map((f) => (
            <li key={f.id} className={`rounded-lg border p-3 ${f.severity === "warning" ? "border-white/10 bg-white/4" : "border-white/10"}`}>
              <p className={f.severity === "warning" ? "text-amber-200" : "text-zinc-200"}>{f.title}: <span className="break-all font-mono text-xs">{f.subjects.join(", ")}</span></p>
              <p className="mt-1 text-xs text-zinc-400">{f.fix}</p>
            </li>))}</ul>}
      </section>
      <OutageFallbackPanel organizationId={organizationId} isOwner={(ctx.roles ?? []).includes("owner")} rules={fallback?.ok ? fallback.rules : null} trustedKey={fallback?.ok ? fallback.trustedKey : null} awaitingReview={fallback?.ok ? fallback.awaitingReview : 0} />
      <ExternalDeployGates gates={gates} endpoint={gateEndpoint} gitlabEndpoint={`${appUrl}/api/v1/gates/gitlab`} connections={gateConnections} appUrl={appUrl} />
      {scorecards.length > 0 && <section aria-label="Agent scorecards" className="mt-6">
        <h2 className="text-base font-medium text-zinc-100">Agents</h2>
        <p className="mt-1 text-sm text-zinc-400">Last 90 days. Trust is a summary of evidence and never changes what policy allows.</p>
        <ul className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-3">{scorecards.map((c) => (
          <li key={c.apiKeyId} className="rounded-xl border border-white/8 bg-white/2 p-4">
            <div className="flex items-baseline justify-between gap-2"><p className="min-w-0 break-all font-mono text-sm text-zinc-200">{c.agentNames.join(", ")}</p><span className={`text-xs ${c.trust === "reliable" ? "text-emerald-300" : c.trust === "needs_review" ? "text-rose-300" : "text-zinc-400"}`}>{TRUST_LABEL[c.trust]}</span></div>
            <p className="mt-2 text-xs leading-5 text-zinc-400">{c.requests} requests · {c.approved} approved · {c.rejected} rejected · {c.denied} denied{c.successRate !== null ? ` · ${Math.round(c.successRate * 100)}% reported success` : ""}</p>
            <p className="mt-1 text-xs leading-5 text-zinc-500">{c.trustReasons[0]}</p>
          </li>))}</ul>
      </section>}
      {requests === null ? <p className="mt-6 text-sm text-zinc-400">Agent requests are unavailable right now.</p>
        : requests.length === 0 ? <p className="cockpit-empty-line mt-6">No agent has asked for anything yet. Add the V19 MCP server to an agent to begin.</p>
        : <ul aria-label="Agent requests" className="mt-6 space-y-3">{requests.map((r) => (
          <li key={r.id} className="rounded-xl border border-white/8 bg-white/2 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="break-words text-sm text-zinc-100 [overflow-wrap:anywhere]"><span className="font-mono text-zinc-400">{r.agentName}</span> · {ACTION_KIND_LABEL[r.actionKind as ActionKind] ?? r.actionKind} · {ENVIRONMENT_LABEL[r.environment as GatewayEnvironment] ?? r.environment} · <span className="text-zinc-300">{r.target}</span></p>
              <span className="inline-flex items-center gap-2 text-xs"><StatusDot tone={GATEWAY_TONE[r.status] ?? "idle"} label={STATUS_LABEL[r.status] ?? r.status} /><span className="text-zinc-400">· {r.riskLevel} risk</span></span>
            </div>
            {r.triage && <p className="mt-2 text-xs"><span className={`rounded-full border px-2 py-0.5 ${r.triage.lane === "two_person" ? "border-white/10 text-amber-200" : r.triage.lane === "careful" ? "border-white/20 text-zinc-200" : "border-white/10 text-zinc-400"}`}>{LANE_LABEL[r.triage.lane]}</span> <span className="text-zinc-400">{r.triage.reason}</span>{r.awaitingSecondApprover && <span className="text-amber-200"> One admin has approved; a different admin must approve too.</span>}</p>}
            <p className="mt-2 text-sm leading-6 text-zinc-400">{r.summary}</p>
            <p className="mt-1 text-xs text-zinc-500">{r.passport ? <>Passport: {passportLine(r.passport, nameOf)}{r.decidedByUserId ? ` · decided by ${nameOf(r.decidedByUserId) ?? "a workspace admin"}` : ""}</> : "No change passport recorded (requested before passports)."}</p>
            {r.status === "pending" && r.policyDecision === "require_approval" && <Reach subject={{ gateway: r.id }} />}
            {r.status === "pending" && r.policyDecision === "require_approval" && <AgentGatewayDecision organizationId={organizationId} requestId={r.id} />}
            {r.status === "emergency_unreviewed" && <EmergencyChangeReview organizationId={organizationId} requestId={r.id} />}
            {r.status === "emergency_reviewed" && r.decisionNote && <p className="mt-2 text-xs text-zinc-500">Reviewed afterwards: {r.decisionNote}</p>}
            {r.outcome && <p className="mt-2 text-xs text-zinc-500">Reported outcome: {r.outcome}</p>}
            {(looks.get(r.id) ?? []).length > 0 && (
              <ul aria-label="Seen running" className="mt-2 space-y-0.5 text-xs text-zinc-400">
                {(looks.get(r.id) ?? []).map((visit) => <li key={visit.id}>Seen running {GATEWAY_LOOK_PHASE_LABEL[gatewayLookPhase(visit.startedAt, r)]}: {visitSentence(visit)}</li>)}
              </ul>
            )}
          </li>))}</ul>}
    </div>
  );
}
