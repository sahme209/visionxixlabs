import {isCollaborationOAuthConfigured} from "@/lib/integrations/collaborationOAuthReadiness";
import Link from "next/link";
import { GitBranch, Mail, Plug, Ticket } from "lucide-react";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import type { SbConnection, SbMoment } from "@/lib/integrations/switchboard";
import { Switchboard } from "@/components/cockpit/Switchboard";
import { ProviderLogo } from "@/components/cockpit/ProviderLogo";
import { StatusDot } from "@/components/cockpit/StatusDot";
import { stateLabel, toneFor, TONE_DOT, type StatusTone } from "@/lib/cockpit/statusTone";

import { JiraSetupCard } from "@/components/auth/JiraSetupCard";
import { IntegrationConnectionAction } from "@/components/auth/IntegrationConnectionAction";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { SectionTabs } from "@/components/cockpit/SectionTabs";
import { SignalConnectionsPanel } from "@/components/cockpit/SignalConnectionsPanel";
import { prisma } from "@/lib/db";
import { visibleTenantConnectionStatus } from "@/lib/integrations/tenantConnectionState";
import { SIGNAL_PROVIDERS } from "@/lib/integrations/signals/signalProviders";

export const dynamic = "force-dynamic";

const GITHUB_VALIDATION_FRESH_FOR_MS = 24 * 60 * 60 * 1000;
const COLLABORATION_PROVIDERS = ["slack", "teams", "linear"] as const;
const CLOUD_PROVIDERS = ["aws", "azure", "gcp"] as const;

type CollaborationProvider = (typeof COLLABORATION_PROVIDERS)[number];

type ConnectionView = {
  provider: CollaborationProvider;
  storedStatus: string | null;
  visibleStatus: string;
  scopes: string[];
  lastValidatedAt: Date | null;
};

function titleCase(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function scopesFrom(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((scope): scope is string => typeof scope === "string") : [];
}

function formatTime(value: Date | null) {
  if (!value) return "Never validated";
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(value);
}

const ICONS: Record<string, ReactNode> = Object.fromEntries(
  (["github","slack","teams","linear","airflow","aws","azure","gcp"] as const).map(provider => [provider,<ProviderLogo key={provider} provider={provider} />])
);

/** Connection state in plain words, with the shared cockpit colour. */
function connectionState(value: string): { tone: StatusTone; label: string } {
  switch (value) {
    case "active": case "connected": case "validated_read_only": return { tone: "success", label: "Connected" };
    case "public_service": return { tone: "success", label: "Public service" };
    case "not_connected": return { tone: "idle", label: "Not connected" };
    case "validation_overdue": return { tone: "attention", label: "Check overdue" };
    case "installation_recorded": return { tone: "attention", label: "Installed, not yet checked" };
    default: { const tone = toneFor(value); return { tone, label: stateLabel(value) }; }
  }
}

function IntegrationRow({ icon, name, description, status, details, action, anchor }: {
  /** The id the Switchboard picture scrolls to. */
  anchor?: string;
  icon: ReactNode;
  name: string;
  description: string;
  status?: string;
  details?: string;
  action?: ReactNode;
}) {
  const state = status ? connectionState(status) : null;
  return (
    <article id={anchor} className="relative grid min-w-0 scroll-mt-28 grid-cols-[32px_minmax(0,1fr)_auto] items-start gap-3 rounded-xl px-2 py-3 hover:bg-white/[0.025] target:bg-white/[0.04]">
      <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/5 text-zinc-300">{icon}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5"><h2 className="text-[13px] font-medium text-zinc-100">{name}</h2>{state && <StatusDot tone={state.tone} label={state.label} />}</div>
        <p className="mt-1 text-xs leading-5 text-zinc-400">{description}</p>
        {action && <div className="mt-2.5 flex flex-wrap items-center gap-2">{action}</div>}
      </div>
      <div className="flex items-center">
        {details && <details className="relative text-[12px] leading-5 text-zinc-400"><summary aria-label={`Details & scopes for ${name}`} className="grid h-8 w-7 cursor-pointer list-none place-items-center rounded-full text-base text-zinc-500 hover:bg-white/5 hover:text-white [&::-webkit-details-marker]:hidden">⋯</summary><p className="absolute right-0 top-9 z-20 w-64 max-w-[70vw] rounded-xl border border-white/10 bg-[#202020] p-3 shadow-xl">{details}</p></details>}
      </div>
    </article>
  );
}

export default async function ControlIntegrationsPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId || !context.email) redirect("/auth/signin?callbackUrl=/control/integrations");
  if (!context.roles.length) return <p role="alert" className="text-sm text-zinc-300">A current workspace membership is required. Refresh to verify access.</p>;
  const organizationId = String(context.organizationId);
  const canManage = isAdminOrOwner({ email: context.email, roles: context.roles });

  const jiraScopeKey = JSON.stringify([organizationId, context.userId ?? null]);

  let unavailable = false;
  let github: { id: string; status: string; repositorySelection: string; lastSeenAt: Date | null; installedAt: Date; suspendedAt: Date | null; revokedAt: Date | null } | null = null;
  let connections: Array<{ provider: string; status: string; scopesJson: unknown; lastValidatedAt: Date | null; consentedAt: Date; revokedAt: Date | null }> = [];
  let cloud: Array<{ provider: string; status: string; lastTransitionAt: Date; firstConnectedAt: Date | null }> = [];
  try {
    [github, connections, cloud] = await Promise.all([
      prisma.gitHubInstallation.findFirst({ where: { organizationId, status: { in: ["active", "suspended", "revoked"] } }, orderBy: { installedAt: "desc" }, select: { id: true, status: true, repositorySelection: true, lastSeenAt: true, installedAt: true, suspendedAt: true, revokedAt: true } }),
      prisma.tenantIntegrationConnection.findMany({ where: { organizationId, provider: { in: [...COLLABORATION_PROVIDERS, "airflow", "forgejo", ...SIGNAL_PROVIDERS] } }, select: { provider: true, status: true, scopesJson: true, lastValidatedAt: true, consentedAt: true, revokedAt: true } }),
      prisma.connectorSetupSession.findMany({ where: { organizationId, provider: { in: [...CLOUD_PROVIDERS] } }, select: { provider: true, status: true, lastTransitionAt: true, firstConnectedAt: true } }),
    ]);
  } catch {
    unavailable = true;
  }

  // One connections read covers collaboration, Airflow and release signals; signals keep only active rows.
  const signalSet = new Set<string>(SIGNAL_PROVIDERS);
  const signals = connections.filter((c) => signalSet.has(c.provider) && c.status === "active");
  const collaboration: ConnectionView[] = COLLABORATION_PROVIDERS.map((provider) => {
    const row = connections.find((connection) => connection.provider === provider);
    return {
      provider,
      storedStatus: row?.status ?? null,
      visibleStatus: visibleTenantConnectionStatus({ status: row?.status, lastValidatedAt: row?.lastValidatedAt }),
      scopes: scopesFrom(row?.scopesJson),
      lastValidatedAt: row?.lastValidatedAt ?? null,
    };
  });
  const airflow = connections.find((connection) => connection.provider === "airflow");
  const forgejo = connections.find((connection) => connection.provider === "forgejo");
  const forgejoStatus = forgejo ? visibleTenantConnectionStatus({ status: forgejo.status, lastValidatedAt: forgejo.lastValidatedAt }) : "not_connected";
  const airflowMetadata = airflow?.scopesJson && typeof airflow.scopesJson === "object" && !Array.isArray(airflow.scopesJson)
    ? airflow.scopesJson as Record<string, unknown>
    : {};
  const githubStatus = !github
    ? "not_connected"
    : github.status !== "active"
      ? github.status
      : !github.lastSeenAt
        ? "installation_recorded"
        : new Date().getTime() - github.lastSeenAt.getTime() <= GITHUB_VALIDATION_FRESH_FOR_MS ? "validated_read_only" : "validation_overdue";

  const tracked = [githubStatus, forgejoStatus, ...collaboration.map((c) => c.visibleStatus), airflow?.status ?? "not_connected", ...CLOUD_PROVIDERS.map((p) => cloud.find((c) => c.provider === p)?.status ?? "not_connected")].map((v) => connectionState(v).tone);
  // The same rows as the lists below, as plugs on the path a change takes. Not-connected tools are only counted.
  // The recorded moments of each connection, for the close-up a plug opens. Only times that were stored.
  const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
  const momentsOf = (provider: string): SbMoment[] => {
    if (provider === "github") return github ? [
      { at: iso(github.installedAt), label: "GitHub App installed", tone: "ok" }, { at: iso(github.lastSeenAt), label: "V19 last read it" },
      { at: iso(github.suspendedAt), label: "Installation suspended", tone: "wait" }, { at: iso(github.revokedAt), label: "Installation removed", tone: "bad" },
    ] : [];
    const session = cloud.find((c) => c.provider === provider);
    if (session) return [{ at: iso(session.firstConnectedAt), label: "First connected", tone: "ok" }, { at: iso(session.lastTransitionAt), label: `Became ${connectionState(session.status).label.toLowerCase()}` }];
    const row = connections.find((c) => c.provider === provider);
    return row ? [{ at: iso(row.consentedAt), label: "Connected", tone: "ok" }, { at: iso(row.lastValidatedAt), label: "Connection last checked" }, { at: iso(row.revokedAt), label: "Access revoked", tone: "bad" }] : [];
  };
  const plugged: SbConnection[] = [
    ["github", githubStatus] as const, ["forgejo", forgejoStatus] as const,
    ...collaboration.map((c) => [c.provider, c.visibleStatus] as const),
    ["airflow", airflow?.status ?? "not_connected"] as const,
    ...CLOUD_PROVIDERS.map((p) => [p, cloud.find((c) => c.provider === p)?.status ?? "not_connected"] as const),
    ...signals.map((c) => [c.provider, c.status] as const),
  ].flatMap(([provider, status]) => {
    const state = connectionState(status);
    return state.tone === "idle" ? [] : [{ provider, moments: momentsOf(provider), state: state.label, tone: state.tone === "success" ? "ok" as const : state.tone === "failed" ? "bad" as const : "attention" as const }];
  });
  const tally = { success: tracked.filter((t) => t === "success").length, attention: tracked.filter((t) => t === "attention" || t === "running").length, failed: tracked.filter((t) => t === "failed").length, idle: tracked.filter((t) => t === "idle").length };

  // Connections in a group that need a person: shown as a count on the group's tab.
  const waiting = (statuses: string[]): { count?: number; tone?: "amber" | "red" } => {
    const tones = statuses.map((v) => connectionState(v).tone);
    const count = tones.filter((t) => t === "attention" || t === "failed").length;
    return count ? { count, tone: tones.includes("failed") ? "red" : "amber" } : {};
  };

  return (
    <div className="w-full min-w-0">

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div><h1 className="text-3xl font-semibold tracking-[-0.045em]">Integrations</h1><p className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-400">Connect source control, collaboration tools, and cloud services to your workspace.</p></div>
        <span className="text-xs text-zinc-600">{canManage ? "Administrator controls" : "Read-only access"}</span>
      </div>

      {!unavailable && (
        <dl aria-label="Connection summary" className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-xs text-zinc-400">
          {([["success", "Connected", tally.success], ["attention", "Need attention", tally.attention], ["failed", "Revoked or failed", tally.failed], ["idle", "Not connected", tally.idle]] as const).map(([tone, label, count]) => (
            <div key={tone} className="flex items-center gap-2"><span aria-hidden className={`h-2 w-2 rounded-full ${TONE_DOT[tone]}`} /><dt>{label}</dt><dd className="font-medium tabular-nums text-zinc-100">{count}</dd></div>
          ))}
        </dl>
      )}
      {!unavailable && <div className="mt-6"><Switchboard connections={plugged} anchors={Object.fromEntries(plugged.map((c) => [c.provider, signalSet.has(c.provider) ? "signals-heading" : `integration-${c.provider}`]))} /></div>}
      {unavailable && <div role="alert" className="mt-8 border-y border-white/8 py-4 text-sm text-zinc-400">Connection records are temporarily unavailable. No cached state is being shown.</div>}

      <div className="mt-6">
        <SectionTabs label="Integration groups" keepMounted items={[
          { id: "source", label: "Source control", ...waiting([githubStatus, forgejoStatus]), content: <>
          <section aria-labelledby="source-control-heading">
        <h2 id="source-control-heading" className="sr-only">Source control</h2>
        <div className="grid gap-x-6 gap-y-1 md:grid-cols-2 2xl:grid-cols-3">
          <IntegrationRow anchor="integration-github" icon={ICONS.github} name="GitHub" status={githubStatus} description="Repository context, reviewed code changes, and release workflows." details={github ? `${titleCase(github.repositorySelection)} repository access · Last read-only validation: ${formatTime(github.lastSeenAt)}` : "No GitHub App installation recorded."} action={canManage ? <IntegrationConnectionAction provider="github" label="GitHub" connected={Boolean(github && github.status !== "revoked")} suspended={github?.status === "suspended"} installationRowId={github?.id} /> : undefined} />
          <IntegrationRow anchor="integration-forgejo" icon={<GitBranch className="h-5 w-5" />} name="V19 Code (Forgejo)" status={forgejoStatus} description="Your own Git server: merge checks against your deploy rules, and standby copies of your GitHub repositories so work continues if GitHub is down." details={forgejo ? `Last check: ${formatTime(forgejo.lastValidatedAt)}` : "No Forgejo or Gitea server connected."} action={canManage ? <Link prefetch={false} href="/control/integrations/forgejo" className="cockpit-btn">{forgejo ? "Manage V19 Code" : "Connect V19 Code"}</Link> : undefined} />
          {process.env.GITLAB_WORKSPACE_SETUP_ENABLED === "true" && context.sessionUserId &&
            context.roles.some(role => role === "owner" || role === "admin") && (
              <IntegrationRow icon={<GitBranch className="h-5 w-5" />} name="GitLab"
                description="Read-only merge request, release and pipeline evidence for a tracked project."
                action={<Link href="/control/integrations/gitlab" className="text-xs text-zinc-200 underline underline-offset-4">Manage GitLab</Link>} />
            )}
        </div>
      </section>
          </> },
          { id: "collaboration", label: "Collaboration", ...waiting(collaboration.map((c) => c.visibleStatus)), content: <>
          <section aria-labelledby="collaboration-heading">
        <h2 id="collaboration-heading" className="sr-only">Collaboration and work management</h2>
        <div className="grid gap-x-6 gap-y-1 md:grid-cols-2 2xl:grid-cols-3">
          {collaboration.map((connection) => {
            const names = { slack: "Slack", teams: "Microsoft Teams", linear: "Linear" } as const;
            const descriptions = { slack: "Governed release notifications for your workspace.", teams: "Connect your Microsoft tenant for governed collaboration.", linear: "Issue context and approval-governed follow-up." } as const;
            return <IntegrationRow key={connection.provider} anchor={`integration-${connection.provider}`} icon={ICONS[connection.provider]} name={names[connection.provider]} status={connection.visibleStatus} description={descriptions[connection.provider]} details={`${connection.scopes.length ? `Granted scopes: ${connection.scopes.join(", ")}` : "No granted scopes recorded"} · ${formatTime(connection.lastValidatedAt)}`} action={canManage ? <IntegrationConnectionAction provider={connection.provider} configured={isCollaborationOAuthConfigured(connection.provider)} label={names[connection.provider]} connected={Boolean(connection.storedStatus && connection.storedStatus !== "revoked")} suspended={connection.storedStatus === "suspended"} /> : undefined} />;
          })}
          <JiraSetupCard key={jiraScopeKey} scopeKey={jiraScopeKey} canManage={!unavailable && canManage && Boolean(context.userId)} />
          <IntegrationRow icon={<Mail className="h-5 w-5" />} name="Outlook" description="Mailbox and calendar context for the consenting user." details="Manage sign-in in settings; current connection status is not shown here. Email actions need their own exact review." action={canManage ? <Link prefetch={false} href="/account/integrations/outlook" className="cockpit-btn">Open Outlook settings</Link> : undefined} />
          <IntegrationRow icon={<Ticket className="h-5 w-5" />} name="ServiceNow" description="Change-ticket setup and read access." details="Connection status is checked in settings; ticket changes keep their own native lifecycle and independent approvals." action={canManage ? <Link prefetch={false} href="/account/integrations/servicenow" className="cockpit-btn">Open ServiceNow settings</Link> : undefined} />
        </div>
      </section>
          </> },
          { id: "signals", label: "Release signals", content: <>
          <section aria-labelledby="signals-heading">
        <h2 id="signals-heading" className="sr-only">Release signals (read-only)</h2>
        <p className="mb-3 max-w-3xl text-xs leading-5 text-zinc-500">{SIGNAL_PROVIDERS.length} monitoring, incident, cloud-alarm, error, flag, GitOps and CI tools feed release verification and the Agent. Connect them here or in the desktop app under Settings → Release signals; V19 only reads and can never change anything in the tool.</p>
        <SignalConnectionsPanel connected={signals.map((r) => ({ provider: r.provider, lastValidated: formatTime(r.lastValidatedAt) }))} canManage={!unavailable && context.roles.some((role) => role === "owner" || role === "admin")} />
      </section>
          </> },
          { id: "cloud", label: "Cloud", ...waiting(CLOUD_PROVIDERS.map((p) => cloud.find((c) => c.provider === p)?.status ?? "not_connected")), content: <>
          <section aria-labelledby="cloud-heading">
        <h2 id="cloud-heading" className="sr-only">Cloud authorization</h2>
        <div className="grid gap-x-6 gap-y-1 md:grid-cols-2 2xl:grid-cols-3">
          {CLOUD_PROVIDERS.map((provider) => {
            const row = cloud.find((item) => item.provider === provider);
            return <IntegrationRow key={provider} anchor={`integration-${provider}`} icon={ICONS[provider]} name={provider === "gcp" ? "Google Cloud" : provider === "azure" ? "Azure" : "AWS"} status={row?.status ?? "not_connected"} description={provider === "aws" ? "OIDC-backed deployment authorization; no long-lived AWS access key is stored." : "Provider authorization is shown only after backend validation."} details={row ? `Last lifecycle transition: ${formatTime(row.lastTransitionAt)}` : "Setup required. Configure and validate a scoped cloud connection in V19 Agent."} action={canManage ? <Link href="/control/desktop" className="cockpit-btn">Connect in Agent →</Link> : undefined} />;
          })}
        </div>
      </section>
          </> },
          { id: "agent", label: "Agent and orchestration", ...waiting([airflow?.status ?? "not_connected"]), content: <>
          <section aria-labelledby="documentation-heading">
        <h2 id="documentation-heading" className="mb-3 text-[13px] font-medium text-zinc-100">Agent connectors</h2>
        <div className="grid gap-x-6 gap-y-1 md:grid-cols-2 2xl:grid-cols-3"><IntegrationRow icon={<Plug className="h-5 w-5" />} name="Agent connectors (MCP)" description="Jira, Linear, Notion, Sentry, Microsoft Learn and more services the V19 Agent can use, each with an admin rule." details="Connect them, set what the Agent may do with each one and browse the public MCP registry in Apps & Skills → Connectors." action={<Link href="/control/plugins?tab=connectors" className="cockpit-btn">Open Connectors →</Link>}/></div>
      </section>
          <div className="mt-6"><section aria-labelledby="automation-heading">
        <h2 id="automation-heading" className="mb-3 text-[13px] font-medium text-zinc-100">Orchestration</h2>
        <div className="grid gap-x-6 gap-y-1 md:grid-cols-2 2xl:grid-cols-3">
          <IntegrationRow anchor="integration-airflow" icon={ICONS.airflow} name="Apache Airflow" status={airflow?.status ?? "not_connected"} description="DAG monitoring, dependency checks, and approved automation." details={airflow ? `${typeof airflowMetadata.version === "string" ? `Version ${airflowMetadata.version}` : "Version unavailable"} · ${typeof airflowMetadata.dagCount === "number" ? `${airflowMetadata.dagCount} DAGs` : "DAG count unavailable"} · ${formatTime(airflow.lastValidatedAt)}` : "No validated Airflow connection recorded."} action={<Link href="/control/airflow" className="cockpit-btn">Open Airflow →</Link>} />
        </div>
      </section></div>
          </> },
        ]} />
      </div>

      <div className="mt-8 border-y border-white/8 py-4 text-xs leading-5 text-zinc-500">Granting access isn&apos;t the same as a working connection: a connection shows as active only after V19 checks it. Airflow is still set up in the desktop app.</div>
    </div>
  );
}
