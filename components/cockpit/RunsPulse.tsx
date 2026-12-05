import type { CSSProperties } from "react";
import type { RunListItem, RunNodeStatus } from "@/lib/pipelineRuns/runGraph";
import { PulseCard } from "./OverviewPulse";

const LIVE = new Set<RunNodeStatus>(["pending", "queued", "running", "waiting"]);
const STRIP_TONE: Partial<Record<RunNodeStatus, "ok" | "bad" | "live" | "wait">> = { success: "ok", failed: "bad", running: "live", queued: "live", pending: "live", waiting: "wait" };

export type RunsPulseSummary = {
  total: number;
  finished: number;
  succeeded: number;
  rate: number | null;
  live: RunListItem[];
  failed: RunListItem[];
  waiting: RunListItem[];
};

/** Counts the loaded runs (newest first, as GitHub returns them). Cancelled and skipped runs are finished but count as neither success nor failure in the rate. */
export function runsPulseSummary(runs: RunListItem[]): RunsPulseSummary {
  const finished = runs.filter((run) => run.status === "success" || run.status === "failed");
  const succeeded = finished.filter((run) => run.status === "success").length;
  return {
    total: runs.length,
    finished: finished.length,
    succeeded,
    rate: finished.length ? Math.round((succeeded / finished.length) * 100) : null,
    live: runs.filter((run) => run.status !== "waiting" && LIVE.has(run.status)),
    failed: runs.filter((run) => run.status === "failed"),
    waiting: runs.filter((run) => run.status === "waiting"),
  };
}

const label = (run: RunListItem) => `${run.workflowName}${run.runNumber ? ` #${run.runNumber}` : ""}`;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Runs page summary: four cards over the loaded runs; each opens the run it points at on the map below. */
export function RunsPulse({ runs, selectedId, onOpen }: { runs: RunListItem[]; selectedId: number | null; onOpen: (id: number) => void }) {
  const s = runsPulseSummary(runs);
  const newest = runs[0] ?? null;
  const strip = [...runs].slice(0, 30).reverse();
  const card = (target: RunListItem | undefined | null) => target ? { onOpen: () => onOpen(target.id), active: selectedId === target.id } : {};
  return (
    <dl aria-label="Runs summary" className="cockpit-pulse cockpit-runs-pulse">
      <PulseCard {...card(newest)} label={newest ? `Open the newest run, ${label(newest)}` : "No runs yet"} title="Recent runs"
        tone={s.rate === null ? "muted" : s.rate >= 90 ? "green" : s.rate >= 60 ? "amber" : "red"}
        value={s.rate === null ? s.total : <>{s.rate}%<small>succeeded</small></>}>
        {strip.length > 0 && <div className="cockpit-pulse-strip" aria-hidden="true">
          {strip.map((run, index) => <span key={run.id} data-tone={STRIP_TONE[run.status]} data-selected={run.id === selectedId ? "" : undefined} style={{ "--i": index } as CSSProperties} title={`${label(run)} · ${run.title}`} />)}
        </div>}
        <p className="cockpit-pulse-foot">{s.finished ? `${s.succeeded} of ${s.finished} finished runs succeeded · last ${s.total}` : s.total ? `${plural(s.total, "run", "runs")} loaded, none finished yet` : "No runs in this repository yet"}</p>
      </PulseCard>
      <PulseCard {...card(s.live[0])} label={s.live[0] ? `Open the newest run in progress, ${label(s.live[0])}` : "No runs in progress"} title="In progress"
        tone={s.live.length ? "blue" : "muted"} value={s.live.length}>
        {s.live.length > 0 ? <ul className="cockpit-pulse-list cockpit-runs-pulse-list">{s.live.slice(0, 2).map((run) => <li key={run.id}><span aria-hidden="true" data-tone="blue" />{label(run)}</li>)}</ul>
          : <p className="cockpit-pulse-foot">Nothing running right now</p>}
      </PulseCard>
      <PulseCard {...card(s.failed[0])} label={s.failed[0] ? `Open the latest failed run, ${label(s.failed[0])}` : "No failed runs"} title="Failed"
        tone={s.failed.length ? "red" : s.finished ? "green" : "muted"} value={s.failed.length}>
        <p className="cockpit-pulse-foot">{s.failed[0] ? <>Latest: <b>{label(s.failed[0])}</b> · {s.failed[0].title}</> : s.finished ? "No failures in the loaded runs" : "No finished runs yet"}</p>
      </PulseCard>
      <PulseCard {...card(s.waiting.at(-1))} label={s.waiting.length ? `Open the run waiting longest for approval, ${label(s.waiting.at(-1)!)}` : "No runs waiting for approval"} title="Waiting for approval"
        tone={s.waiting.length ? "amber" : "muted"} value={s.waiting.length}>
        <p className="cockpit-pulse-foot">{s.waiting.length ? `Oldest: ${label(s.waiting.at(-1)!)} · decide it on the map` : "No gated stage is waiting"}</p>
      </PulseCard>
    </dl>
  );
}
