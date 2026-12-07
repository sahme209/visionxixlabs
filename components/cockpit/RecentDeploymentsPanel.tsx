"use client";

import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { balancedColumns } from "@/lib/cockpit/balancedColumns";
import { StateGrid } from "@/components/cockpit/StateGrid";
import { TONE_DOT, toneFor, stateLabel } from "@/lib/cockpit/statusTone";

export type RecentDeployment = { id: string; state: string; environmentId: string; environment: string; repositoryFullName: string; sourceRef: string | null; commit: string | null; outcome: string; tone: "ok" | "bad" | "neutral"; at: string; workflowUrl: string | null };
export type FlowEnvironment = { id: string; name: string; displayOrder: number };

/** Newest recorded run in each environment, in lifecycle order (the desktop app's promotion flow). */
export function promotionFlow(environments: readonly FlowEnvironment[], deployments: readonly RecentDeployment[]) {
  const ordered = [...environments].sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
  return ordered.map((env) => ({
    env,
    latest: deployments.filter((d) => d.environmentId === env.id).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null,
  }));
}

const when = (at: string) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * Overview deployments: the Development → Staging → Production flow, the last 30 runs as squares and
 * the newest five. Every square and flow box opens that exact run, the same as the desktop app.
 */
export function RecentDeploymentsPanel({ deployments, environments }: { deployments: RecentDeployment[]; environments: FlowEnvironment[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = deployments.find((d) => d.id === selectedId) ?? null;
  const flow = promotionFlow(environments, deployments);
  const cols = balancedColumns(flow.length, 6);
  return <>
    {flow.length > 0 && (
      <ol aria-label="Promotion flow, newest recorded run in each environment" className="cockpit-flow-path mt-3" style={{ "--cols": cols } as CSSProperties}>
        {flow.map(({ env, latest }, index) => {
          const body = <>
            <span aria-hidden className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-[3px] ${latest ? TONE_DOT[toneFor(latest.state)] : "border border-white/20"}`} />
            <span className="min-w-0"><span className="block truncate text-sm text-zinc-100">{env.name}</span><span className="block truncate text-[12px] text-zinc-400">{latest ? `${latest.repositoryFullName} · ${stateLabel(latest.state)}` : "No recorded run"}</span></span>
          </>;
          const box = "flex min-h-12 min-w-0 flex-1 items-start gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-left";
          return <li key={env.id} className="flex min-w-0 items-center gap-2" data-row-start={index % cols === 0 ? "" : undefined}>
            {index > 0 && <span aria-hidden className="cockpit-flow-arrow text-zinc-500">→</span>}
            {latest
              ? <button type="button" className={`${box} hover:bg-white/5 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-zinc-300`} aria-pressed={selectedId === latest.id} aria-label={`${env.name}: ${latest.repositoryFullName}, ${stateLabel(latest.state)}. Open this run`} onClick={() => setSelectedId(latest.id)}>{body}</button>
              : <div className={box}>{body}</div>}
          </li>;
        })}
      </ol>
    )}
    <StateGrid label="Last 30 deployments, oldest first" items={[...deployments].reverse().map((d) => ({ key: d.id, label: `${d.environment} ${d.repositoryFullName}${d.sourceRef ? `@${d.sourceRef}` : ""}`, state: d.state, onSelect: () => setSelectedId(d.id) }))} />
    {selected && (
      <section aria-label="Selected deployment" aria-live="polite" className="mt-3 rounded-lg border border-white/10 bg-white/[0.02] p-3 text-sm">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="cockpit-run-outcome" data-tone={selected.tone}>{selected.outcome}</span>
          <span className="text-zinc-300">{selected.environment}</span>
          <span className="font-mono text-xs text-zinc-400">{selected.repositoryFullName}{selected.sourceRef ? `@${selected.sourceRef}` : ""}{selected.commit ? ` · ${selected.commit}` : ""}</span>
          <span className="text-xs text-zinc-500">{when(selected.at)}</span>
          {selected.workflowUrl && <a href={selected.workflowUrl} target="_blank" rel="noreferrer" className="text-xs text-zinc-300 underline underline-offset-2">Workflow run</a>}
          <Link href="/control/runs" className="text-xs text-zinc-300 underline underline-offset-2">Open in Runs</Link>
          <button type="button" onClick={() => setSelectedId(null)} className="ml-auto text-xs text-zinc-400 hover:text-zinc-200">Close</button>
        </div>
      </section>
    )}
    <ul aria-label="Recent deployments" className="cockpit-run-rows">{deployments.slice(0, 5).map((d) => (
      <li key={d.id} data-selected={selectedId === d.id ? "" : undefined}>
        <span className="cockpit-run-outcome" data-tone={d.tone}>{d.outcome}</span>
        <span className="text-zinc-300">{d.environment}</span>
        <span className="min-w-0 truncate font-mono text-xs text-zinc-400">{d.repositoryFullName}{d.sourceRef ? `@${d.sourceRef}` : ""}{d.commit ? ` · ${d.commit}` : ""}</span>
        <span className="text-xs tabular-nums text-zinc-500">{when(d.at)}</span>
        {d.workflowUrl ? <a href={d.workflowUrl} target="_blank" rel="noreferrer" className="cockpit-link">Workflow run</a> : <span />}
      </li>))}</ul>
  </>;
}
