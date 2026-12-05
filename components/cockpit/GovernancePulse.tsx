import type { CSSProperties } from "react";
import { PulseCard } from "@/components/cockpit/OverviewPulse";

type Waiting = { id: string; label: string; approvals: number; required: number };
/** Governance at a glance: each card draws what is waiting and jumps to the section that decides it. */
export function GovernancePulse({ deploys, risks, gateway, environments }: {
  deploys: Waiting[];
  risks: { high: number; medium: number; low: number };
  gateway: number;
  environments: { total: number; withRule: number; prodWithoutRule: number };
}) {
  const actions = risks.high + risks.medium + risks.low;
  const riskParts = ([["high", risks.high, "red"], ["medium", risks.medium, "amber"], ["low", risks.low, "blue"]] as const).filter(([, count]) => count > 0);
  return (
    <dl aria-label="Governance pulse" className="cockpit-pulse">
      <PulseCard href="#deploy-approvals-heading" label="Go to deployments waiting for approval" title="Deployments waiting" tone={deploys.length ? "amber" : "green"} value={deploys.length}>
        {deploys.length ? <ul className="cockpit-pulse-progress">
          {deploys.slice(0, 2).map((item) => <li key={item.id}><span className="cockpit-pulse-progress-label">{item.label}<b>{item.approvals}/{item.required}</b></span><span className="cockpit-pulse-meter" aria-hidden="true"><span style={{ "--p": `${Math.min(100, (item.approvals / Math.max(1, item.required)) * 100)}%` } as CSSProperties} /></span></li>)}
          {deploys.length > 2 && <li className="cockpit-pulse-foot">+{deploys.length - 2} more</li>}
        </ul> : <p className="cockpit-pulse-foot">Nothing waiting for approval</p>}
      </PulseCard>
      <PulseCard href="#pending-approvals-heading" label="Go to pending Agent actions" title="Agent actions" tone={risks.high ? "red" : actions ? "amber" : "green"} value={actions}>
        {actions ? <>
          <span className="cockpit-pulse-bar" aria-hidden="true">{riskParts.map(([key, count, tone]) => <span key={key} data-tone={tone} style={{ flexGrow: count }} />)}</span>
          <p className="cockpit-pulse-foot cockpit-pulse-legend">{riskParts.map(([key, count, tone]) => <span key={key} data-tone={tone}>{count} {key} risk</span>)}</p>
        </> : <p className="cockpit-pulse-foot">No Agent action awaits a decision</p>}
      </PulseCard>
      <PulseCard href="/control/agent-gateway" label="Open Agent gateway requests" title="Agent gateway" tone={gateway ? "amber" : "green"} value={gateway}>
        <p className="cockpit-pulse-foot">{gateway ? "From coding and MCP agents" : "No gateway request waiting"}</p>
      </PulseCard>
      <PulseCard href="#environment-approvals-heading" label="Go to environment approval rules" title="Environments with a rule" tone={environments.prodWithoutRule ? "amber" : environments.total ? "blue" : "muted"}
        value={<>{environments.withRule}<small>of {environments.total}</small></>}>
        {environments.total > 0 && <span className="cockpit-pulse-meter" aria-hidden="true"><span style={{ "--p": `${(environments.withRule / environments.total) * 100}%` } as CSSProperties} /></span>}
        <p className="cockpit-pulse-foot">{environments.total === 0 ? "No environments yet" : environments.prodWithoutRule ? `${environments.prodWithoutRule} production without a rule` : "Every production environment has a rule"}</p>
      </PulseCard>
    </dl>
  );
}
