import { overviewNeeds, type OverviewNeedId } from "@/lib/cockpit/overviewNeeds";
import Link from "next/link";
import { DeploymentFreezePanel } from "@/components/cockpit/DeploymentFreezePanel";
import { FirstDeployChecklist } from "@/components/cockpit/FirstDeployChecklist";
import { firstDeploySteps, showFirstDeploySteps } from "@/lib/onboarding/firstDeploySteps";
import { readFirstDeploy, readFirstDeployFacts } from "@/lib/onboarding/firstDeployFacts.server";
import { readMemberStart } from "@/lib/onboarding/memberStart.server";
import { MemberStartCard } from "@/components/cockpit/MemberStartCard";
import { showFirstReceipt } from "@/lib/onboarding/firstReceipt";
import { FirstReceiptCard } from "@/components/cockpit/FirstReceiptCard";
import { sampleDeployDone } from "@/lib/onboarding/sampleDeployRecord";
import type { AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { RecentDeploymentsPanel, type RecentDeployment, type FlowEnvironment } from "@/components/cockpit/RecentDeploymentsPanel";
import { redirect } from "next/navigation";

import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { readBillingPlanWithAvailability } from "@/lib/billing/tenantBillingStore";
import { PUBLIC_PLAN_CATALOG, publicPlanIdFor } from "@/lib/billing/publicPlanCatalog";
import { readCurrentAIAllowance } from "@/lib/billing/currentAIAllowance";
import { withIsolatedWorkspaceScope } from "@/lib/billing/isolatedApplication/scope";
import { decideDesktopCommercialAccess } from "@/lib/desktop/desktopCommercialAccessPolicy";
import { readStabilityWarning, type StabilityRepo } from "@/lib/releaseops/stabilityWarning";
import { evaluateChangeWindow, parseChangeWindowRule } from "@/lib/releaseops/environmentChangeWindow";
import { firewallPosture } from "@/lib/agentGateway/agentFirewallPosture";
import { deploymentOutcomeLabel } from "@/lib/releaseops/deploymentOutcomeLabel";
import { OverviewPulse } from "@/components/cockpit/OverviewPulse";
import { Gravity } from "@/components/cockpit/Gravity";
import { readReviewWaits } from "@/lib/cockpit/reviewWaits";
import { readYourRecord } from "@/lib/cockpit/yourRecord.server";
import { yourRecordView } from "@/lib/cockpit/yourRecord";

type Overview = {
  pendingActions: number;
  members: number;
  managers: number;
  activeIntegrations: number;
  integrationsNeedingAttention: number;
  environments: number;
};

async function readOverview(organizationId: string): Promise<Overview | null> {
  try {
    const [pendingActions, members, managers, activeIntegrations, integrationsNeedingAttention, environments] = await Promise.all([
      prisma.agentActionProposal.count({ where: { organizationId, status: "proposed" } }),
      prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null } } }),
      prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } } }),
      prisma.tenantIntegrationConnection.count({ where: { organizationId, status: "active" } }),
      prisma.tenantIntegrationConnection.count({ where: { organizationId, status: "needs_attention" } }),
      prisma.environment.count({ where: { organizationId } }),
    ]);
    return { pendingActions, members, managers, activeIntegrations, integrationsNeedingAttention, environments };
  } catch {
    return null;
  }
}

type GovernanceAttention = { pendingPolicyChanges: number; blockingChecks: number; checksFailingLatest: number; frozen: Array<{ name: string; reason: string; until: string }>; firewallWarnings: number };

/** Optional release-governance signals; a read failure hides only this section. */
async function readGovernanceAttention(organizationId: string): Promise<GovernanceAttention | null> {
  try {
    const [pendingPolicyChanges, blocking, environments] = await Promise.all([
      prisma.policyChangeRequest.count({ where: { organizationId, status: "pending" } }),
      prisma.deploymentCheck.findMany({ where: { organizationId, enabled: true, mode: "blocking" }, take: 200, select: { key: true } }),
      (async () => prisma.environment.findMany({ where: { organizationId }, take: 200, select: { name: true, tier: true, changeWindowRuleJson: true, approvalPolicyId: true } }))().catch(() => [] as Array<{ name: string; tier: string; changeWindowRuleJson: unknown; approvalPolicyId: string | null }>),
    ]);
    const apiKeys = await (async () => prisma.apiKey.findMany({ where: { organizationId, revokedAt: null }, take: 500, select: { name: true, scopes: true, expiresAt: true, revokedAt: true } }))().catch(() => null);
    const firewallWarnings = apiKeys ? firewallPosture({ now: new Date(), apiKeys, environments }).filter((f) => f.severity === "warning").length : 0;
    const now = new Date();
    const frozen = environments.flatMap((e) => { const d = evaluateChangeWindow(parseChangeWindowRule(e.changeWindowRuleJson), now); return !d.open && d.reason === "freeze" ? [{ name: e.name, reason: d.freezeReason, until: d.freezeEndsAt }] : []; });
    const keys = blocking.map((b) => b.key);
    const recent = keys.length ? await prisma.deploymentCheckResult.findMany({ where: { organizationId, checkKey: { in: keys } }, orderBy: { reportedAt: "desc" }, take: 500, select: { checkKey: true, status: true } }) : [];
    const latest = new Map<string, string>();
    for (const r of recent) if (!latest.has(r.checkKey)) latest.set(r.checkKey, r.status);
    return { pendingPolicyChanges, blockingChecks: keys.length, checksFailingLatest: [...latest.values()].filter((s) => s !== "passed").length, frozen, firewallWarnings };
  } catch {
    return null;
  }
}


/** The 30 most recent recorded deployments (grid) and the five newest (list); optional, so a read failure hides only this section. */
async function readRecentDeployments(organizationId: string): Promise<{ rows: RecentDeployment[]; environments: FlowEnvironment[] } | null> {
  try {
    const rows = await prisma.deploymentExecution.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 30, select: { id: true, environmentId: true, repositoryFullName: true, sourceRef: true, sourceCommitSha: true, status: true, conclusion: true, createdAt: true, workflowUrl: true } });
    const envs = await prisma.environment.findMany({ where: { organizationId }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: 50, select: { id: true, name: true, displayOrder: true } });
    const name = new Map(envs.map((e) => [e.id, e.name]));
    return { environments: envs, rows: rows.map((r) => { const o = deploymentOutcomeLabel(r.status, r.conclusion); return { id: r.id, state: r.status === "completed" ? (r.conclusion ?? "unknown") : r.status, environmentId: r.environmentId, environment: name.get(r.environmentId) ?? "Removed environment", repositoryFullName: r.repositoryFullName, sourceRef: r.sourceRef, commit: r.sourceCommitSha ? r.sourceCommitSha.slice(0, 12) : null, outcome: o.label, tone: o.tone, at: r.createdAt.toISOString(), workflowUrl: r.workflowUrl && r.workflowUrl.startsWith("https://") ? r.workflowUrl : null }; }) };
  } catch {
    return null;
  }
}

export default async function ControlOverviewPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control");
  if (!context.roles.length) return <p role="alert" className="text-sm text-zinc-300">A current workspace membership is required. Refresh to verify access.</p>;
  const organizationId = String(context.organizationId);
  const [overview, billing, allowance, attention, stability, deployments, sampleDone, setupFacts, firstDeploy, waits, record] = await Promise.all([
    readOverview(organizationId),
    readBillingPlanWithAvailability(organizationId).catch(() => null),
    withIsolatedWorkspaceScope(context, "read", () => readCurrentAIAllowance(prisma, organizationId)).catch(() => ({ available: false } as const)),
    readGovernanceAttention(organizationId),
    readStabilityWarning(prisma as unknown as StabilityRepo, organizationId, new Date()),
    readRecentDeployments(organizationId),
    sampleDeployDone(prisma as unknown as AuditEventRepo, organizationId),
    readFirstDeployFacts(organizationId, context.userId ? String(context.userId) : null),
    readFirstDeploy(organizationId),
    readReviewWaits(organizationId).catch(() => null),
    readYourRecord(organizationId),
  ]);
  const recordView = record ? yourRecordView(record) : null;
  const plan = billing?.available ? billing.plan : null;
  // Same plan name as Usage & billing, so the two pages never disagree (for example "14-day trial" beside "Free · no plan").
  const planName = plan ? (PUBLIC_PLAN_CATALOG.find(entry => entry.id === (plan.publicPlanId ?? publicPlanIdFor(plan.tier, plan.status)))?.name ?? "Unavailable") : "Unavailable";
  const desktopAccess = plan ? decideDesktopCommercialAccess(plan) : null;
  const money = (cents: number) => new Intl.NumberFormat("en-US", {style:"currency",currency:"USD"}).format(cents / 100);
  // Shown only when every input was read; a failed read never shows steps as undone.
  const onboarding = setupFacts ? firstDeploySteps(setupFacts) : null;
  // Invited members (operator, approver, auditor) cannot act on the owner steps; they get their own first card.
  const managesSetup = context.roles.some((role) => role === "owner" || role === "admin");
  const memberStart = managesSetup ? null : await readMemberStart({
    organizationId, userId: context.userId ? String(context.userId) : null, role: String(context.roles[0] ?? ""),
    setup: onboarding ? { done: onboarding.filter((s) => s.done).length, total: onboarding.length } : null,
  }).catch(() => null);

  return (
    <div className="w-full min-w-0">

      <h1 className="text-2xl font-medium tracking-tight">Overview</h1>
      <p className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-400">Your account, connected services, and governed workspace.</p>

      {(() => {
        const failing = attention?.checksFailingLatest ?? 0;
        const needs = overviewNeeds({
          agentActions: overview?.pendingActions ?? 0,
          policyChanges: attention?.pendingPolicyChanges ?? 0,
          blockingChecks: attention?.blockingChecks ?? 0,
          checksFailingLatest: failing,
          firewallWarnings: attention?.firewallWarnings ?? 0,
          stabilityElevated: stability?.level === "elevated",
          frozen: attention?.frozen.length ?? 0,
          // Only owners and admins can invite a second admin, so only they are asked to.
          ...(overview && context.roles.some((role) => role === "owner" || role === "admin") ? { people: { members: overview.members, managers: overview.managers } } : {}),
        });
        const row = (id: OverviewNeedId, tone: string) => {
          switch (id) {
            case "checks": return attention && <li key={id} data-tone={tone}><span>{attention.blockingChecks} blocking deployment {attention.blockingChecks === 1 ? "check" : "checks"}{failing > 0 ? <>; <Link href="/control/checks">{failing} failed on {failing === 1 ? "its" : "their"} latest reported run</Link></> : <> · <Link href="/control/checks">Review checks</Link></>}</span></li>;
            case "agentActions": return overview && <li key={id} data-tone={tone}><Link href="/control/governance#pending-approvals-heading">{overview.pendingActions} agent {overview.pendingActions === 1 ? "action awaits" : "actions await"} review</Link></li>;
            case "policyChanges": return attention && <li key={id} data-tone={tone}><Link href="/control/governance#policy-as-code-heading">{attention.pendingPolicyChanges} policy change {attention.pendingPolicyChanges === 1 ? "request awaits" : "requests await"} a second approver</Link></li>;
            case "firewall": return attention && <li key={id} data-tone={tone}><Link href="/control/agent-gateway#agent-firewall-heading">{attention.firewallWarnings} agent firewall {attention.firewallWarnings === 1 ? "warning" : "warnings"} to review</Link></li>;
            case "stability": return stability && <li key={id} data-tone={tone} role="status"><span><b className="font-medium text-zinc-200">Stability warning.</b> {stability.message} Production deployments ask for a reason while this warning is active. <Link href="/control/insights#insights-stability">See Insights</Link></span></li>;
            case "people": return overview && <li key={id} data-tone={tone}><Link href="/control/members#invite-heading">{overview.managers === 0 ? "Nobody can manage this workspace" : "Only one person can manage this workspace"}: invite a second admin so a lost laptop or a holiday doesn't lock everyone out</Link></li>;
            case "frozen": return attention?.frozen.map((f) => <li key={`frozen-${f.name}`} data-tone={tone}><span><a href="#deployment-freeze-heading">{f.name} is frozen</a>: {f.reason}, until {new Date(f.until).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}. Deployments there are refused.</span></li>);
          }
        };
        const needsBlock = overview && (
          <section aria-labelledby="decision-heading" className="cockpit-brief cockpit-needs">
            <div className="cockpit-needs-head">
              <div className="min-w-0">
                <h2 id="decision-heading" className="cockpit-gates-headline" data-tone={needs.tone}>{needs.count > 0 ? `${needs.count} ${needs.count === 1 ? "thing needs" : "things need"} you` : "Nothing needs you"}</h2>
                <p className="mt-1 text-[13px] text-zinc-400">{needs.count > 0 ? "Most urgent first. Each line opens the exact place where it is decided." : "No approval, failed check or warning is waiting. Every action follows your workspace policy and approval rules."}</p>
              </div>
              {needs.primary && <Link href={needs.primary.href} className="cockpit-btn" data-variant="primary">{needs.primary.label}</Link>}
            </div>
            {needs.rows.length > 0 && (
              <ul id="release-governance-heading" aria-label="Release governance" className="cockpit-needs-rows">
                {needs.rows.map(r => row(r.id, r.tone))}
              </ul>
            )}
          </section>
        );
        const waiting = waits && waits.items.length > 0 && <div className="mt-5"><Gravity items={waits.items} unread={waits.unread} readAt={new Date().toISOString()} /></div>;
        const setup = <>
          {memberStart
            ? <MemberStartCard start={memberStart} workspace={organizationId} />
            : onboarding && showFirstDeploySteps(onboarding) && <FirstDeployChecklist steps={onboarding} sampleDone={sampleDone} />}
          {showFirstReceipt(firstDeploy, new Date()) && <div className="mt-6"><FirstReceiptCard deploy={firstDeploy} /></div>}
        </>;
        // Something waiting on a person comes before setup; otherwise the next setup step leads.
        return needs.count > 0 ? <>{needsBlock}{waiting}{setup}</> : <>{setup}{needsBlock}{waiting}</>;
      })()}
      <OverviewPulse
        runs={deployments ? deployments.rows : null}
        review={overview && attention ? { agentActions: overview.pendingActions, policyChanges: attention.pendingPolicyChanges, firewallWarnings: attention.firewallWarnings } : null}
        checks={attention ? { blocking: attention.blockingChecks, failingLatest: attention.checksFailingLatest, frozen: attention.frozen.length } : null}
        workspace={overview ? { members: overview.members, activeIntegrations: overview.activeIntegrations, environments: overview.environments, alerts: overview.integrationsNeedingAttention } : null}
      />
      {!overview && (
        <div role="alert" className="cockpit-notice mt-5">
          <p><b className="font-medium text-zinc-200">Organization status is temporarily unavailable.</b> We don&apos;t show old or made-up numbers. Refresh once the connection is back.</p>
        </div>
      )}
      {deployments && (
        <section aria-labelledby="recent-deployments-heading" className="cockpit-card mt-4">
          <div className="flex items-center justify-between gap-3"><h2 id="recent-deployments-heading" className="cockpit-card-title">Recent deployments</h2><Link href="/control/insights" className="cockpit-link">Delivery insights</Link></div>
          {deployments.rows.length === 0 ? <p className="mt-3 text-sm text-zinc-300">No deployment has been recorded yet. Deploy from the desktop app; each run appears here with its outcome. To see how it works first, <Link href="/control/first-deploy" className="underline underline-offset-4">try the sample deploy</Link>.</p> : <RecentDeploymentsPanel deployments={deployments.rows} environments={deployments.environments} />}
        </section>
      )}
      {recordView && (
        <section aria-labelledby="your-record-heading" className="cockpit-card mt-4">
          <div className="flex items-center justify-between gap-3"><h2 id="your-record-heading" className="cockpit-card-title">Your record</h2><Link href="/control/audit-security#workspace-export-heading" className="cockpit-link">Download it</Link></div>
          <p className="cockpit-card-value tabular-nums">{recordView.headline}</p>
          <p className="mt-1 text-xs leading-5 text-zinc-400">{recordView.parts.join(" · ")}{recordView.sinceText ? `, since ${recordView.sinceText}` : ""}. This is the evidence an auditor asks for: who approved what, the exact commit, and what changed outside the pipeline. It is yours, and you can download all of it at any time.</p>
        </section>
      )}
      <DeploymentFreezePanel />
      <div className="cockpit-overview-trio mt-4">
        <section aria-labelledby="current-plan-heading" className="cockpit-card flex flex-col">
          <h2 id="current-plan-heading" className="cockpit-card-title">Current plan</h2>
          <p className="cockpit-card-value">{planName}</p>
          <p className="mt-1 text-xs leading-5 text-zinc-400">{plan ? "Free to explore. AI usage is prepaid and shown before each action." : "Billing status could not be verified."}</p>
          <p className="mt-auto flex flex-wrap gap-x-4 gap-y-1 pt-4"><Link href="/control/usage-billing" className="cockpit-link">View usage &amp; billing</Link><Link href="/control/plans" className="cockpit-link">Review plans</Link></p>
        </section>
        <section aria-labelledby="account-allowance-heading" className="cockpit-card flex flex-col">
          <h2 id="account-allowance-heading" className="cockpit-card-title">AI allowance remaining</h2>
          <p className="cockpit-card-value tabular-nums">{allowance.available ? money(allowance.includedRemainingCents) : "Unavailable"}</p>
          {allowance.available && allowance.poolCents > 0 && <span className="cockpit-meter" role="img" aria-label={`${Math.round((allowance.includedRemainingCents / allowance.poolCents) * 100)}% of the allowance remains`}><i style={{ width: `${Math.min(100, Math.max(0, (allowance.includedRemainingCents / allowance.poolCents) * 100))}%` }} />{allowance.heldCents > 0 && <i data-held="" style={{ width: `${Math.min(100, (allowance.heldCents / allowance.poolCents) * 100)}%` }} />}</span>}
          <p className="mt-1 text-xs leading-5 text-zinc-400">{allowance.available ? `${money(allowance.poolCents)} current allowance · ${money(allowance.heldCents)} held for unresolved requests` : "Allowance could not be verified. No zero balance is inferred."}</p>
          <Link href="/control/usage-billing" className="cockpit-link mt-auto pt-4">Review allowance &amp; transactions</Link>
        </section>
        <section aria-label="Organization and desktop" className="cockpit-card flex flex-col">
          <h2 className="cockpit-card-title">Your organization</h2>
          <p className="cockpit-card-value tabular-nums">{overview ? overview.members : "Unavailable"}{overview && <small>{overview.members === 1 ? "member" : "members"}</small>}</p>
          <p className="mt-1 text-xs leading-5 text-zinc-400">{overview ? "Accepted invitations only. Workspace permissions apply to every action." : "Member count unavailable. Workspace permissions apply to every action."}</p>
          <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-4"><Link href="/control/members" className="cockpit-link">Manage members</Link><Link href="/control/governance" className="cockpit-link">Open governance</Link></div>
        </section>
      </div>
      <section aria-label="V19 products and connections" className="cockpit-card cockpit-shortcuts mt-4">
        <article><h2 className="text-[13px] font-medium">V19 <span className="cockpit-chip">{desktopAccess?.title ?? "Access status unavailable"}</span></h2><p className="mt-1 text-xs leading-5 text-zinc-400">Workspace access is checked by the desktop service. Paired devices are managed separately.</p><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1"><Link href="/control/settings?section=sessions" className="cockpit-link">Manage desktop sessions</Link><Link href="/control/desktop" className="cockpit-link">Download or update the V19 app</Link></div></article>
        <article><h2 className="text-[13px] font-medium">Integrations</h2><p className="mt-1 text-xs leading-5 text-zinc-400">Connect workspace services and review their validated permissions.</p><Link href="/control/integrations" className="cockpit-link mt-2">Connect services</Link></article>
        <article><h2 className="text-[13px] font-medium">Apps &amp; skills</h2><p className="mt-1 text-xs leading-5 text-zinc-400">Explore capabilities and the skills available to your Agent.</p><Link href="/control/plugins" className="cockpit-link mt-2">Browse capabilities</Link></article>
      </section>
    </div>
  );
}
