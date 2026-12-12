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
import { closeSupersededGatewayRequests, describeGatewayDeciders, gatewayRequestsWaitingElsewhere, listAgentScorecards, listGatewayRequests } from "@/lib/agentGateway/gatewayService";
import { requestHeadline } from "@/lib/agentGateway/whoCanDecide";
import { readWorkspaceNames, workspaceDisplayLabel } from "@/lib/workspace/workspaceNames";
import { deriveWorkspaceIdFromEmail } from "@/lib/auth/workspaceId";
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
import { GATEWAY_LOOK_PHASE_LABEL, agoWords, gatewayLookPhase, lookEndedAt, lookNoteLine, lookSummary, visitSentence } from "@/lib/preview/previewKernel";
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

const GATEWAY_TONE: Record<string, StatusTone> = { pending: "attention", approved: "success", rejected: "failed", completed: "success", failed: "failed", expired: "idle", superseded: "idle", emergency_unreviewed: "attention", emergency_reviewed: "success" };
const STATUS_LABEL: Record<string, string> = { emergency_unreviewed: "emergency, needs review", emergency_reviewed: "emergency, reviewed", superseded: "replaced by a newer request" };

function ago(at: Date | string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

const TRUST_LABEL: Record<string, string> = { new: "New", building: "Building a record", reliable: "Reliable", needs_review: "Needs review" };

export default async function AgentGatewayPage() {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId) redirect("/auth/signin?callbackUrl=%2Fcontrol%2Fagent-gateway");
  const organizationId = String(ctx.organizationId);
  // A request asked again (a release run started again) closes the older one first.
  await closeSupersededGatewayRequests(organizationId);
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
  const viewerId = ctx.sessionUserId ? String(ctx.sessionUserId) : ctx.userId ? String(ctx.userId) : "";
  const deciders = requests ? await describeGatewayDeciders(organizationId, requests, { userId: viewerId, email: ctx.email ?? null, roles: ctx.roles ?? [] }).catch(() => null) : null;
  const waiting = (requests ?? []).filter((r) => r.status === "pending" && r.policyDecision === "require_approval");
  const history = (requests ?? []).filter((r) => !(r.status === "pending" && r.policyDecision === "require_approval"));
  // Requests waiting in this person's other workspaces, so an empty page says where to look.
  const elsewhere = viewerId ? await gatewayRequestsWaitingElsewhere(viewerId, organizationId).catch(() => []) : [];
  const elsewhereNames = elsewhere.length ? await readWorkspaceNames(elsewhere.map((e) => e.organizationId)).catch(() => new Map<string, string>()) : new Map<string, string>();
  const personalId = ctx.email ? String(deriveWorkspaceIdFromEmail(ctx.email)) : undefined;
  const isAdmin = (ctx.roles ?? []).some((role) => role === "owner" || role === "admin");
  const details = (r: NonNullable<typeof requests>[number]) => (<>
    <p className="text-sm leading-6 text-zinc-400">{r.summary}</p>
    {r.triage && <p className="mt-2 text-xs text-zinc-400"><span className="text-zinc-200">{LANE_LABEL[r.triage.lane]}</span> · {r.triage.reason}</p>}
    <p className="mt-1 text-xs text-zinc-500">{r.passport ? <>Passport: {passportLine(r.passport, nameOf)}{r.decidedByUserId ? ` · decided by ${nameOf(r.decidedByUserId) ?? "a workspace admin"}` : ""}</> : "No change passport recorded (requested before passports)."}</p>
    {r.decisionNote && r.status !== "pending" && <p className="mt-1 text-xs text-zinc-500">{r.status === "superseded" ? r.decisionNote : `Note: ${r.decisionNote}`}</p>}
    {r.outcome && <p className="mt-1 text-xs text-zinc-500">Reported outcome: {r.outcome}</p>}
    {(looks.get(r.id) ?? []).length > 0 && (
      // All the looks as one line first; each look (when it happened against the decision, and what it saw) one press away.
      // A look records that someone opened this environment's address, never what the agent changed.
      <details className="mt-2 text-xs text-zinc-400">
        <summary className="cursor-pointer list-none"><span data-look-state={lookSummary(looks.get(r.id) ?? [], null).state}>{lookSummary(looks.get(r.id) ?? [], null).line}</span> <span className="text-zinc-500 underline decoration-white/20 underline-offset-2">{(looks.get(r.id) ?? []).length === 1 ? "Show the look" : `Show all ${(looks.get(r.id) ?? []).length} looks`}</span></summary>
        <ul aria-label="Seen running" className="mt-1 space-y-0.5">
          {(looks.get(r.id) ?? []).map((visit) => <li key={visit.id}>Seen running {GATEWAY_LOOK_PHASE_LABEL[gatewayLookPhase(visit.startedAt, r)]}, {agoWords(lookEndedAt(visit))}: {visitSentence(visit)}{visit.note ? ` ${lookNoteLine(visit)}` : ""}</li>)}
        </ul>
      </details>
    )}
  </>);
  return (
    <div className="w-full min-w-0">
      <CockpitPageHeader title="Agent gateway" description="AI agents such as Cursor, Claude Code, GitHub Copilot or your own ask V19 before consequential actions. Review and decide them here." howItWorks={<>
        <p>Connect an agent with an API key that has the governance:read and governance:request permissions, or add the V19 MCP server (/api/v1/mcp) to it. Every action it asks to take appears here with its outcome.</p>
        <p>Deploys, merges, infrastructure, data migrations, secrets and deletes need an owner or admin who did not create the agent&apos;s key. Production secret reads and deletes are always refused. Agents report their own actions: this is a cooperative control point, not a sandbox.</p>
      </>} />
      {elsewhere.length > 0 && <ul aria-label="Waiting in your other workspaces" className="mt-5 space-y-2">{elsewhere.map((e) => (
        <li key={e.organizationId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
          <p className="flex items-center gap-2 text-[13px] text-zinc-300"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-sky-400" />{e.waiting === 1 ? "1 agent request is" : `${e.waiting} agent requests are`} waiting in <span className="text-zinc-100">{workspaceDisplayLabel(e.organizationId, elsewhereNames, personalId)}</span>{e.role === "owner" || e.role === "admin" ? "." : `, where you're a ${e.role}: only owners and admins decide them.`}</p>
          <form action="/api/account/workspace" method="post"><input type="hidden" name="organizationId" value={e.organizationId} /><input type="hidden" name="next" value="/control/agent-gateway" /><button type="submit" className="cockpit-btn cockpit-btn-sm">Open that workspace</button></form>
        </li>))}</ul>}
      <section aria-labelledby="gateway-waiting-heading" className="mt-6">
        <h2 id="gateway-waiting-heading" className="flex items-center gap-2 text-base font-medium text-zinc-100">Needs a decision{waiting.length > 0 && <span className="rounded-full bg-white/10 px-2 text-[12px] text-zinc-200">{waiting.length}</span>}</h2>
        {requests === null ? <p className="mt-3 text-sm text-zinc-400">Agent requests are unavailable right now.</p>
          : waiting.length === 0 ? <p className="cockpit-empty-line mt-3">{requests.length === 0 ? "No agent has asked for anything yet. Add the V19 MCP server to an agent to begin." : "Nothing is waiting for a decision."}{!isAdmin && " Only owners and admins decide agent requests."}</p>
          : <ul aria-label="Agent requests waiting for a decision" className="mt-3 space-y-3">{waiting.map((r) => {
            const title = requestHeadline(r.summary, `${ACTION_KIND_LABEL[r.actionKind as ActionKind] ?? r.actionKind} ${r.target}`);
            const who = deciders?.get(r.id) ?? null;
            return (
              <li key={r.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <p className="min-w-0 break-words text-[15px] font-medium text-zinc-50 [overflow-wrap:anywhere]">{title}</p>
                  <span className="shrink-0 text-[12px] text-zinc-500">{ago(r.createdAt)}</span>
                </div>
                <p className="mt-1.5 flex flex-wrap gap-1.5 text-[12px]">
                  <span className={`rounded-full border px-2 py-0.5 ${r.environment === "production" ? "border-rose-400/30 text-rose-200" : "border-white/10 text-zinc-300"}`}>{ENVIRONMENT_LABEL[r.environment as GatewayEnvironment] ?? r.environment}</span>
                  <span className="rounded-full border border-white/10 px-2 py-0.5 text-zinc-300">{ACTION_KIND_LABEL[r.actionKind as ActionKind] ?? r.actionKind}</span>
                  <span className="rounded-full border border-white/10 px-2 py-0.5 text-zinc-400">{r.riskLevel} risk</span>
                  {r.triage && r.triage.lane === "two_person" && <span className="rounded-full border border-white/10 px-2 py-0.5 text-zinc-300">{LANE_LABEL[r.triage.lane]}</span>}
                  <span className="rounded-full border border-white/10 px-2 py-0.5 font-mono text-zinc-400">{r.agentName}</span>
                </p>
                {r.awaitingSecondApprover && <p className="mt-2 text-[13px] text-zinc-300">One admin has approved; a different admin must approve too.</p>}
                <AgentGatewayDecision organizationId={organizationId} requestId={r.id} who={who} title={title} />
                <details className="group mt-3">
                  <summary className="cursor-pointer list-none text-[12px] text-zinc-400 hover:text-zinc-200 [&::-webkit-details-marker]:hidden">Details and what this touches</summary>
                  <div className="mt-2 border-t border-white/5 pt-2">{details(r)}<Reach subject={{ gateway: r.id }} /></div>
                </details>
              </li>
            );
          })}</ul>}
      </section>
      {history.length > 0 && <section aria-labelledby="gateway-history-heading" className="mt-6">
        <h2 id="gateway-history-heading" className="text-base font-medium text-zinc-100">Earlier requests</h2>
        <ul aria-label="Agent requests" className="mt-3 divide-y divide-white/5 rounded-xl border border-white/8">{history.map((r) => (
          <li key={r.id}>
            <details className="px-4 py-2.5">
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-1 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 break-words text-[13px] text-zinc-200 [overflow-wrap:anywhere]">{requestHeadline(r.summary, `${ACTION_KIND_LABEL[r.actionKind as ActionKind] ?? r.actionKind} ${r.target}`)} <span className="text-zinc-500">· {ENVIRONMENT_LABEL[r.environment as GatewayEnvironment] ?? r.environment}</span></span>
                <span className="inline-flex shrink-0 items-center gap-2 text-[12px]"><StatusDot tone={GATEWAY_TONE[r.status] ?? "idle"} label={STATUS_LABEL[r.status] ?? r.status} /><span className="text-zinc-500">{ago(r.createdAt)}</span></span>
              </summary>
              <div className="mt-2 pb-1">
                {details(r)}
              </div>
            </details>
            {r.status === "emergency_unreviewed" && <div className="px-4 pb-3"><EmergencyChangeReview organizationId={organizationId} requestId={r.id} /></div>}
          </li>))}</ul>
      </section>}
      <section aria-labelledby="agent-firewall-heading" className="mt-6 rounded-xl border border-white/8 bg-white/2 p-4">
        <h2 id="agent-firewall-heading" className="text-base font-medium text-zinc-100">Agent firewall</h2>
        <ul className="mt-3 space-y-1.5 text-sm text-zinc-300">{ALWAYS_ENFORCED.map((r) => <li key={r.id} className="flex gap-2"><span aria-hidden="true" className="text-emerald-300">✓</span><span>{r.rule}</span></li>)}</ul>
        {firewall === null ? <p role="status" className="cockpit-unread mt-3">Workspace keys and environments could not be read, so no findings are shown.</p>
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
    </div>
  );
}
