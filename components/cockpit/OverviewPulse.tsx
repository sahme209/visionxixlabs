import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

export type Tone = "green" | "amber" | "red" | "blue" | "muted";
export type PulseRun = { id: string; tone: "ok" | "bad" | "neutral"; outcome: string; environment: string; at: string };

/** A summary card that opens what it summarises: a page (href) or an in-page view (onOpen). A card with neither stays static. */
export function PulseCard({ href, onOpen, label, tone, title, value, active, children }: { href?: string; onOpen?: () => void; label: string; tone: Tone; title: string; value: ReactNode; active?: boolean; children?: ReactNode }) {
  const arrow = <span aria-hidden="true">→</span>;
  return (
    <div className="cockpit-pulse-card" data-tone={tone} data-active={active ? "" : undefined}>
      <dt>{title}</dt>
      <dd className="cockpit-pulse-value">{value}</dd>
      {children}
      {onOpen ? <button type="button" onClick={onOpen} aria-label={label} aria-pressed={active ? true : undefined} className="cockpit-pulse-open">{arrow}</button>
        : href ? <Link href={href} aria-label={label} className="cockpit-pulse-open">{arrow}</Link> : null}
    </div>
  );
}

/** Overview's live summary. Every card draws its own data and opens the page behind it; unknown values stay "Unavailable", never zero. */
export function OverviewPulse({ runs, review, checks, workspace }: {
  runs?: PulseRun[] | null;
  review?: { agentActions: number; policyChanges: number; firewallWarnings: number } | null;
  checks?: { blocking: number; failingLatest: number; frozen: number } | null;
  workspace?: { members: number; activeIntegrations: number; environments: number; alerts: number } | null;
}) {
  const recorded = runs?.filter((run) => run.tone !== "neutral") ?? [];
  const succeeded = recorded.filter((run) => run.tone === "ok").length;
  const rate = recorded.length ? Math.round((succeeded / recorded.length) * 100) : null;
  const waiting = review ? review.agentActions + review.policyChanges + review.firewallWarnings : null;
  // Each kind opens the exact section where it is decided, not just the Governance page.
  const reviewParts = review ? ([
    ["firewall", review.firewallWarnings, review.firewallWarnings === 1 ? "firewall warning" : "firewall warnings", "/control/agent-gateway#agent-firewall-heading"],
    ["agent", review.agentActions, review.agentActions === 1 ? "agent action" : "agent actions", "/control/governance#pending-approvals-heading"],
    ["policy", review.policyChanges, review.policyChanges === 1 ? "policy change" : "policy changes", "/control/governance#policy-as-code-heading"],
  ] as const).filter(([, count]) => count > 0) : [];
  const passing = checks ? Math.max(0, checks.blocking - checks.failingLatest) : 0;
  return (
    <dl aria-label="Workspace pulse" className="cockpit-pulse">
      <PulseCard href="/control/runs" label="Open runs" title="Recent deployments" tone={rate === null ? "muted" : rate >= 90 ? "green" : rate >= 60 ? "amber" : "red"}
        value={runs == null ? "Unavailable" : rate === null ? runs.length : <>{rate}%<small>succeeded</small></>}>
        {runs && runs.length > 0 ? <>
          <div className="cockpit-pulse-strip" aria-hidden="true">
            {[...runs].reverse().map((run, index) => <span key={run.id} data-tone={run.tone} style={{ "--i": index } as CSSProperties} title={`${run.outcome} · ${run.environment}`} />)}
          </div>
          <p className="cockpit-pulse-foot">{succeeded} of {recorded.length} finished runs succeeded · last {runs.length}</p>
        </> : <p className="cockpit-pulse-foot">{runs ? "No deployment recorded yet" : "Run history could not be read"}</p>}
      </PulseCard>
      <PulseCard href={reviewParts[0]?.[3] ?? "/control/governance"} label={reviewParts.length ? `Open ${reviewParts[0][2]}` : "Open approvals and governance"} title="Waiting for review" tone={waiting === null ? "muted" : waiting > 0 ? "amber" : "green"}
        value={waiting === null ? "Unavailable" : waiting}>
        {reviewParts.length > 0 ? <ul className="cockpit-pulse-list">{reviewParts.map(([key, count, noun, href]) => <li key={key}><span aria-hidden="true" data-tone={key === "firewall" ? "red" : "amber"} /><Link href={href} className="hover:underline underline-offset-4">{count} {noun}</Link></li>)}</ul>
          : <p className="cockpit-pulse-foot">{review ? "Nothing waiting on a reviewer" : "Review queue could not be read"}</p>}
      </PulseCard>
      <PulseCard href="/control/checks" label="Open deployment checks" title="Blocking checks" tone={!checks ? "muted" : checks.failingLatest > 0 ? "red" : checks.blocking > 0 ? "green" : "muted"}
        value={!checks ? "Unavailable" : checks.blocking}>
        {checks && checks.blocking > 0 && <span className="cockpit-pulse-bar" aria-hidden="true">
          {passing > 0 && <span data-tone="green" style={{ flexGrow: passing }} />}
          {checks.failingLatest > 0 && <span data-tone="red" style={{ flexGrow: checks.failingLatest }} />}
        </span>}
        <p className="cockpit-pulse-foot">{!checks ? "Checks could not be read" : checks.blocking === 0 ? "No blocking checks configured" : checks.failingLatest > 0 ? `${checks.failingLatest} failed on the latest run` : "All passed on the latest run"}{checks && checks.frozen > 0 ? ` · ${checks.frozen} frozen` : ""}</p>
      </PulseCard>
      <PulseCard href="/control/integrations" label="Open integrations" title="Workspace" tone={!workspace ? "muted" : workspace.alerts > 0 ? "amber" : "blue"}
        value={!workspace ? "Unavailable" : <>{workspace.activeIntegrations}<small>{workspace.activeIntegrations === 1 ? "integration" : "integrations"}</small></>}>
        {workspace && <ul className="cockpit-pulse-facts">
          <li><b>{workspace.members}</b> {workspace.members === 1 ? "member" : "members"}</li>
          <li><b>{workspace.environments}</b> {workspace.environments === 1 ? "environment" : "environments"}</li>
          <li data-tone={workspace.alerts > 0 ? "amber" : undefined}><b>{workspace.alerts}</b> {workspace.alerts === 1 ? "alert" : "alerts"}</li>
        </ul>}
      </PulseCard>
    </dl>
  );
}
