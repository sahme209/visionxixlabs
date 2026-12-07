import { useEffect, useState, type CSSProperties } from "react";
import { balancedColumns } from "../../../lib/cockpit/balancedColumns";
import { evaluateChangeWindow, formatInRuleZone, parseChangeWindowRule } from "../../../lib/releaseops/environmentChangeWindow";
import { buildEnvironmentBoard, type BoardEnvironment } from "../../../lib/desktop/environmentBoard";
import { desktopClient, type DeploymentExecution } from "../lib/desktopClient";
import { StatusIconChip, runResultTone } from "./StatusBadge";
import { runStateLabel } from "../lib/releaseLabels";

/** Latest recorded workflow run per repository and environment, in lifecycle order. Not the live deployed version. */
/** Short label for an environment's change window right now; null when it has no window. */
export function windowBadge(rule: unknown, now = new Date()): { label: string; title: string } | null {
  const parsed = parseChangeWindowRule(rule ?? null);
  if (parsed.kind === "none") return null;
  if (parsed.kind === "unreadable") return { label: "window rule unreadable", title: "Deployments here are refused until the change window rule is fixed." };
  const d = evaluateChangeWindow(parsed, now);
  const when = (iso: string | null | undefined) => formatInRuleZone(iso, parsed.rule.timeZone);
  if (d.open) return { label: "window open", title: d.closesAt ? `Deployments allowed until ${when(d.closesAt)}` : "Deployments allowed" };
  if (d.reason === "freeze") return { label: "frozen", title: `${d.freezeReason} until ${when(d.freezeEndsAt)}` };
  return { label: "window closed", title: d.nextOpen ? `Next opening ${when(d.nextOpen.startUtc)}` : "No opening in the next 31 days" };
}

export function EnvironmentBoard({ executions, onSelectRun }: { executions: DeploymentExecution[]; /** Opens that run's recorded evidence. */ onSelectRun?: (executionId: string) => void }) {
  const [environments, setEnvironments] = useState<BoardEnvironment[] | null | undefined>();
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.listEnvironments()).then(result => {
      if (live) setEnvironments(result.ok && Array.isArray(result.data?.environments) ? result.data.environments : null);
    }).catch(() => { if (live) setEnvironments(null); });
    return () => { live = false; };
  }, []);
  const [checks, setChecks] = useState<Record<string, { total: number; passed: number; failed: number; missing: number }>>({});
  const shaKey = [...new Set(executions.map(e => e.sourceCommitSha).filter((s): s is string => typeof s === "string" && /^[0-9a-f]{40}$/.test(s)))].slice(0, 50).join(",");
  useEffect(() => {
    if (!shaKey) return;
    let live = true;
    // Optional evidence: unavailable leaves cells without a checks note.
    Promise.resolve().then(() => desktopClient.summarizeCommitChecks(shaKey.split(","))).then(result => {
      if (live && result.ok && result.data?.commits) setChecks(result.data.commits);
    }).catch(() => {});
    return () => { live = false; };
  }, [shaKey]);
  if (!environments?.length || !executions.length) return null;
  const board = buildEnvironmentBoard(environments, executions);
  if (!board.rows.length) return null;
  const trailing = board.rows.reduce((sum, row) => sum + row.gaps.length, 0);
  // Promotion flow: the newest recorded run in each environment, left to right in lifecycle order.
  const flow = board.environments.map((env, index) => {
    const latest = board.rows.map(row => ({ row, cell: row.cells[index] }))
      .filter((entry): entry is { row: typeof entry.row; cell: NonNullable<typeof entry.cell> } => Boolean(entry.cell))
      .sort((a, b) => Date.parse(b.cell.at) - Date.parse(a.cell.at))[0];
    return { env, latest };
  });
  return (
    <section className="environment-board" aria-labelledby="environment-board-title">
      <ol className="environment-flow" style={{ "--cols": balancedColumns(flow.length, 6), "--cols-mid": balancedColumns(flow.length, 5) } as CSSProperties} aria-label="Promotion flow, newest recorded run in each environment">
        {flow.map(({ env, latest }, index) => {
          const placed = board.rows.flatMap(row => { const cell = row.cells[index]; return cell ? [{ row, cell }] : []; });
          const trails = board.rows.filter(row => row.gaps.some(gap => gap.to === env.name)).length;
          const tone = latest ? runResultTone(latest.cell.status, latest.cell.conclusion) : null;
          const result = latest ? runStateLabel(latest.cell.status, latest.cell.conclusion).toLowerCase() : "no recorded run";
          const body = <>
            {tone ? <StatusIconChip tone={tone.tone} shape={tone.shape} size={12}/> : <span className="environment-flow-empty" aria-hidden="true"/>}
            <span><strong>{env.name}</strong><small>{latest ? `${latest.row.repository} · ${result}` : "No recorded run"}</small></span>
            {board.rows.length > 1 && placed.length > 0 && <span className="environment-flow-pips" aria-hidden="true">
              {placed.map(({ row, cell }) => <i key={row.repository} data-tone={runResultTone(cell.status, cell.conclusion).tone} title={`${row.repository}: ${runStateLabel(cell.status, cell.conclusion).toLowerCase()}`}/>)}
              <em>{placed.length} of {board.rows.length} repositories{trails ? ` · ${trails} trailing` : ""}</em>
            </span>}
          </>;
          return <li key={env.id} data-row-start={index % balancedColumns(flow.length, 6) === 0 ? "" : undefined} data-row-start-mid={index % balancedColumns(flow.length, 5) === 0 ? "" : undefined}>
            {index > 0 && <span className="environment-flow-arrow" aria-hidden="true">→</span>}
            {latest && onSelectRun && latest.cell.executionId
              ? <button type="button" className="environment-flow-node" data-tone={tone?.tone}
                  aria-label={`${env.name}: ${latest.row.repository}, ${result}. Open this run`}
                  onClick={() => onSelectRun(latest.cell.executionId!)}>{body}</button>
              : <div className="environment-flow-node" data-tone={tone?.tone}>{body}</div>}
          </li>;
        })}
      </ol>
      <details open>
      <summary>
        <h2 id="environment-board-title">Environment board</h2>
        <span className="environment-board-count">{board.rows.length} repositor{board.rows.length === 1 ? "y" : "ies"} · {board.environments.length} environment{board.environments.length === 1 ? "" : "s"}{trailing ? ` · ${trailing} trailing` : ""}</span>
      </summary>
      <header>
        <p>Latest recorded workflow run for each repository in each environment, in lifecycle order. This is recorded evidence, not the live deployed version. “Trails” marks a later environment whose latest run is older than a newer successful commit before it; promotion still needs its own release and approval.</p>
      </header>
      <div className="environment-board-scroll" role="region" aria-label="Environment board table" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Repository</th>{board.environments.map(env => { const w = windowBadge(env.changeWindowRule); return <th key={env.id} scope="col">{env.name}{env.tier.toLowerCase() !== env.name.toLowerCase() && <span>{env.tier}</span>}{w && <span className="environment-board-window" title={w.title}>{w.label}</span>}</th>; })}</tr></thead>
          <tbody>{board.rows.map(row => <tr key={row.repository}>
            <th scope="row">{row.repository}{row.gaps.map(gap => <small key={gap.to} className="environment-board-gap">{gap.to} trails {gap.from} ({gap.commit})</small>)}</th>
            {row.cells.map((cell, index) => <td key={board.environments[index].id}>{cell ? (() => {
              const tone = runResultTone(cell.status, cell.conclusion);
              const Cell = onSelectRun && cell.executionId ? "button" : "div";
              return <Cell {...(Cell === "button" ? { type: "button" as const, onClick: () => onSelectRun!(cell.executionId!), "aria-label": `Open ${row.repository} run in ${board.environments[index].name}: ${runStateLabel(cell.status, cell.conclusion).toLowerCase()}`, title: "Open this run's evidence" } : {})} className="environment-board-cell" data-tone={tone.tone}>
                <StatusIconChip tone={tone.tone} shape={tone.shape} size={12}/>
                <span><code>{cell.commit ?? "no commit"}</code>{cell.ref && <small>{cell.ref}</small>}{cell.config && <small title="Configuration fingerprint recorded when this run was dispatched">config {cell.config}</small>}{cell.sha && checks[cell.sha] && checks[cell.sha].total > 0 && <small title="Blocking deployment checks reported for this commit">{checks[cell.sha].failed ? `checks ${checks[cell.sha].failed} failed` : checks[cell.sha].missing ? `checks ${checks[cell.sha].passed}/${checks[cell.sha].total}` : "checks passed"}</small>}</span>
                <time dateTime={cell.at}>{new Date(cell.at).toLocaleDateString([], { month: "short", day: "numeric" })}</time>
              </Cell>;
            })() : <span className="environment-board-empty">No recorded run</span>}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      </details>
      {board.unplaced > 0 && <p className="environment-board-note">{board.unplaced} recorded run{board.unplaced === 1 ? "" : "s"} for environments not in this workspace’s list are not shown.</p>}
    </section>
  );
}
