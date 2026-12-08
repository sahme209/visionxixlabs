"use client";

/**
 * Release health on Deployments: a short flag on each release in the list (new errors, errors or 5xx clearly up)
 * and a card in the detail with the numbers next to the release before and the kinds of error first seen in it.
 */
import { useEffect, useState, type ReactNode } from "react";
import { api } from "./hostingUi";
import { percent, perHour } from "@/lib/hosting/hostingReleaseHealth";

export interface ReleaseHealthEntry {
  releaseId: string;
  environmentId: string;
  current: boolean;
  verdict: "worse" | "better" | "similar" | "first" | "too_soon" | "not_known";
  pill: string | null;
  sentence: string;
  errorRate: number | null;
  previousErrorRate: number | null;
  serverErrorShare: number | null;
  previousServerErrorShare: number | null;
  liveMs: number;
  newIssues: number;
  previous: { id: string; commitSha: string } | null;
  issues: Array<{ id: string; title: string; status: string; fingerprint: string; count: number }>;
}

/** Read once when the releases change (a deploy finished, one replaced another) and again every minute. */
export function useReleaseHealth(appId: string, key: string): Record<string, ReleaseHealthEntry> {
  const [health, setHealth] = useState<Record<string, ReleaseHealthEntry>>({});
  useEffect(() => {
    let stop = false;
    const read = async () => {
      const r = await api<{ releases: Record<string, ReleaseHealthEntry> }>(`/api/control/hosting/apps/${appId}/release-health`);
      if (!stop && r.ok && r.data) setHealth(r.data.releases);
    };
    void read();
    const t = setInterval(() => { if (document.visibilityState === "visible") void read(); }, 60_000);
    return () => { stop = true; clearInterval(t); };
  }, [appId, key]);
  return health;
}

export function ReleaseHealthPill({ health }: { health: ReleaseHealthEntry | undefined }) {
  if (!health?.pill) return null;
  return <span className="hosting-pill hosting-health-pill py-0 text-[12px]" data-tone={health.verdict === "worse" ? "bad" : "new"}>{health.pill}</span>;
}

const VERDICT_WORD: Record<ReleaseHealthEntry["verdict"], string> = {
  worse: "Worse than the release before", better: "Better than the release before", similar: "About the same as the release before",
  first: "Nothing to compare with yet", too_soon: "Too new to compare", not_known: "Not known",
};

export function ReleaseHealthCard({ health, onShowLines, onOpenErrors, onSelect, action }: {
  health: ReleaseHealthEntry | undefined;
  /** Shown under the sentence: "Roll back to …" when this live release is worse and the one before can run again. */
  action?: ReactNode;
  onShowLines: (issue: ReleaseHealthEntry["issues"][number], environmentId: string) => void;
  onOpenErrors: () => void;
  onSelect: (releaseId: string) => void;
}) {
  if (!health) return null;
  const rows: Array<[string, string | null, string | null]> = [
    ["Error lines an hour", health.errorRate === null ? null : perHour(health.errorRate), health.previousErrorRate === null ? null : perHour(health.previousErrorRate)],
    ["Requests answered 5xx", health.serverErrorShare === null ? null : percent(health.serverErrorShare), health.previousServerErrorShare === null ? null : percent(health.previousServerErrorShare)],
  ];
  const showTable = rows.some(([, a, b]) => a !== null || b !== null);
  return (
    <section className="hosting-card hosting-health p-4" data-verdict={health.verdict} aria-label="Release health">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium">Release health</h3>
        <span className="hosting-health-verdict text-xs">{VERDICT_WORD[health.verdict]}</span>
      </div>
      <p className="mt-2 text-sm text-zinc-300">{health.sentence}</p>
      {action && <div className="mt-3">{action}</div>}
      {showTable && (
        <table className="hosting-health-table mt-3 w-full text-sm">
          <thead><tr><th scope="col" className="sr-only">Measure</th><th scope="col">This release</th><th scope="col">{health.previous ? <button type="button" className="hosting-link hosting-mono" onClick={() => onSelect(health.previous!.id)}>{health.previous.commitSha.slice(0, 7)}</button> : "Before"}</th></tr></thead>
          <tbody>
            {rows.map(([label, a, b]) => (
              <tr key={label}><th scope="row">{label}</th><td className="hosting-mono">{a ?? "not known"}</td><td className="hosting-mono">{b ?? "not known"}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {health.issues.length > 0 && (
        <div className="mt-4">
          <h4 className="text-xs font-medium text-zinc-400">First seen in this release</h4>
          <ul className="mt-2 space-y-1.5">
            {health.issues.map((i) => (
              <li key={i.id} className="hosting-health-issue">
                <span className="min-w-0 flex-1 truncate text-sm text-zinc-200" title={i.title}>{i.title}</span>
                <span className="text-xs text-zinc-400">{i.count.toLocaleString("en-US")} line{i.count === 1 ? "" : "s"}{i.status !== "open" ? ` · ${i.status}` : ""}</span>
                <button type="button" className="hosting-btn hosting-btn-quiet text-xs" onClick={() => onShowLines(i, health.environmentId)}>Show lines</button>
              </li>
            ))}
          </ul>
          {health.newIssues > health.issues.length && <p className="mt-2 text-xs text-zinc-400">And {(health.newIssues - health.issues.length).toLocaleString("en-US")} more.</p>}
          <button type="button" className="hosting-btn hosting-btn-quiet mt-2 text-xs" onClick={onOpenErrors}>Open Errors</button>
        </div>
      )}
      <p className="mt-3 text-xs text-zinc-500">Error lines are at least this many (at most 60 a minute are kept per environment, errors first). 5xx counts are the environment&apos;s while this release served it alone.</p>
    </section>
  );
}
