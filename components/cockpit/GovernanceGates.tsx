import type { CSSProperties } from "react";
import { balancedColumns } from "@/lib/cockpit/balancedColumns";

export type GateWaiting = { id: string; label: string; approvals: number; required: number };
export type Gate = {
  id: string;
  name: string;
  tier: string;
  /** People who must approve a deployment here; 0 means the gate is open. */
  approvals: number;
  /** Approver group that decides here, when the environment names one. */
  group: string | null;
  waiting: GateWaiting[];
};

const TIER_WORD: Record<string, string> = { dev: "Development", development: "Development", test: "Test", staging: "Staging", stage: "Staging", prod: "Production", production: "Production" };
const tierWord = (tier: string) => TIER_WORD[tier.toLowerCase()] ?? tier;
const isProd = (tier: string) => tier.toLowerCase() === "prod" || tier.toLowerCase() === "production";
const people = (n: number) => (n === 1 ? "1 approval" : `${n} approvals`);

/**
 * Governance drawn as the path a release takes: one gate per environment, left to right, each showing the
 * approvals it asks for and what it is holding right now. Agent decisions sit beside the path because they
 * are not tied to an environment. Every part opens the section that decides or changes it.
 */
export function GovernanceGates({ gates, risks, gateway }: {
  gates: Gate[];
  risks: { high: number; medium: number; low: number };
  gateway: number;
}) {
  // Up to six gates on a row on wide screens and five on a laptop; more wrap into even rows.
  const wideCols = balancedColumns(gates.length, 6);
  const midCols = balancedColumns(gates.length, 5);
  const held = gates.reduce((sum, gate) => sum + gate.waiting.length, 0);
  const actions = risks.high + risks.medium + risks.low;
  const total = held + actions + gateway;
  const openProd = gates.filter((gate) => isProd(gate.tier) && gate.approvals === 0).length;
  const riskParts = ([["high", risks.high, "red"], ["medium", risks.medium, "amber"], ["low", risks.low, "blue"]] as const).filter(([, count]) => count > 0);
  const tone = risks.high ? "red" : total ? "amber" : openProd ? "amber" : "green";
  const headline = total === 0 ? "Nothing is waiting for a decision" : total === 1 ? "1 decision is waiting" : `${total} decisions are waiting`;
  const detail = gates.length === 0
    ? "Each environment becomes a gate on this path once it exists."
    : openProd
      ? `${openProd === 1 ? "A production gate is" : `${openProd} production gates are`} open: no approval is asked before a deployment.`
      : "A release passes each gate from left to right. A gate shows the approvals it asks for and what it is holding now.";
  return (
    <section aria-label="Release path and its gates" className="cockpit-gates">
      <div className="cockpit-gates-head">
        <p className="cockpit-gates-headline" data-tone={tone}>{headline}</p>
        <p className="cockpit-gates-detail">{detail}</p>
      </div>
      <div className="cockpit-gates-body">
        {gates.length === 0 ? (
          <div className="cockpit-gates-ghost">
            <ol aria-hidden="true" className="cockpit-gates-path">{["Development", "Staging", "Production"].map((name) => <li key={name} className="cockpit-gate" data-state="ghost"><span><span className="cockpit-gate-tier">{name}</span><span className="cockpit-gate-rule">No gate yet</span></span></li>)}</ol>
            <p className="cockpit-gates-ghost-text">No environments yet. Add them in the desktop app under Settings → Environments, or bring them over from Harness, Octopus or Jenkins under <a href="/control/import" className="cockpit-link">Import</a>.</p>
          </div>
        ) : (
          <ol aria-label="Environment gates" className="cockpit-gates-path" style={{ "--cols": wideCols, "--cols-mid": midCols } as CSSProperties}>
            {gates.map((gate, index) => {
              const state = gate.waiting.length ? "holding" : gate.approvals ? "guarded" : isProd(gate.tier) ? "exposed" : "open";
              const first = gate.waiting[0];
              const rule = gate.approvals ? `${people(gate.approvals)} · ${gate.group ?? "owners and admins"}` : "No approval asked";
              return (
                <li key={gate.id} className="cockpit-gate" data-state={state} data-row-start={index % wideCols === 0 ? "" : undefined} data-row-start-mid={index % midCols === 0 ? "" : undefined}>
                  <a href={gate.waiting.length ? "#deploy-approvals-heading" : "#environment-approvals-heading"} aria-label={`${gate.name}: ${rule}${gate.waiting.length ? `, ${gate.waiting.length} waiting` : ""}`}>
                    <span className="cockpit-gate-top">
                      <span className="cockpit-gate-tier">{tierWord(gate.tier).toLowerCase() === gate.name.trim().toLowerCase() ? "Gate" : tierWord(gate.tier)}</span>
                      {gate.waiting.length > 0 && <span className="cockpit-gate-held">{gate.waiting.length} waiting</span>}
                    </span>
                    <strong className="cockpit-gate-name">{gate.name}</strong>
                    <span className="cockpit-gate-pips" aria-hidden="true" data-tip={gate.approvals ? `${people(gate.approvals)} needed before a deployment to ${gate.name}` : `No approval is asked before a deployment to ${gate.name}`}>{Array.from({ length: Math.max(1, Math.min(5, gate.approvals)) }, (_, i) => <i key={i} data-on={gate.approvals ? "" : undefined} />)}</span>
                    <span className="cockpit-gate-rule">{rule}</span>
                    {first && <span className="cockpit-gate-progress">
                      <span className="cockpit-gate-progress-label"><span>{first.label}</span><b>{first.approvals}/{first.required}</b></span>
                      <span className="cockpit-pulse-meter" aria-hidden="true"><span style={{ "--p": `${Math.min(100, (first.approvals / Math.max(1, first.required)) * 100)}%` } as CSSProperties} /></span>
                    </span>}
                  </a>
                </li>
              );
            })}
          </ol>
        )}
        <div className="cockpit-gates-agents" data-tone={risks.high ? "red" : actions || gateway ? "amber" : "green"}>
          <p className="cockpit-gate-tier">Agent decisions</p>
          <p className="cockpit-gates-agents-value">{actions + gateway}</p>
          {actions > 0 ? <>
            <span className="cockpit-pulse-bar" aria-hidden="true">{riskParts.map(([key, count, barTone]) => <span key={key} data-tone={barTone} style={{ flexGrow: count }} />)}</span>
            <p className="cockpit-pulse-foot cockpit-pulse-legend">{riskParts.map(([key, count, barTone]) => <span key={key} data-tone={barTone}>{count} {key} risk</span>)}</p>
          </> : <p className="cockpit-gate-rule">{gateway ? "No desktop Agent action waiting" : "No Agent action waiting"}</p>}
          <p className="cockpit-gates-agents-links">
            <a href="#pending-approvals-heading" className="cockpit-link">Agent actions{actions ? ` (${actions})` : ""}</a>
            <a href="/control/agent-gateway" className="cockpit-link">Agent gateway{gateway ? ` (${gateway})` : ""}</a>
          </p>
        </div>
      </div>
    </section>
  );
}
