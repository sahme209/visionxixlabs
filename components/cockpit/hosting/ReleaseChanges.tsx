"use client";

/**
 * What changed in a release, on Deployments: the commits since the release before it in the same environment and
 * the files they touched (from GitHub), and in a rollback's confirmation which commits leave and which come back.
 */
import { useEffect, useState } from "react";
import { api } from "./hostingUi";
import { rollbackLine, type ReleaseChanges as Changes } from "@/lib/hosting/hostingReleaseChanges";

export interface ReleaseChangesView extends Changes {
  releaseId: string;
  against: { id: string; commitSha: string; createdAt: string } | null;
  compareUrl: string | null;
}

/** Read once per pair of releases. */
function useReleaseChanges(appId: string, releaseId: string, againstId: string | null): ReleaseChangesView | null | "loading" {
  const [state, setState] = useState<{ key: string; value: ReleaseChangesView | null } | null>(null);
  const key = `${appId}|${releaseId}|${againstId ?? ""}`;
  useEffect(() => {
    let stop = false;
    const q = new URLSearchParams({ release: releaseId });
    if (againstId) q.set("against", againstId);
    void api<ReleaseChangesView>(`/api/control/hosting/apps/${appId}/release-changes?${q}`).then((r) => {
      if (!stop) setState({ key, value: r.ok && r.data ? r.data : null });
    });
    return () => { stop = true; };
  }, [appId, releaseId, againstId, key]);
  return state?.key === key ? state.value : "loading";
}

const STATUS_MARK: Record<string, string> = { added: "A", removed: "D", renamed: "R", modified: "M", changed: "M", copied: "C" };

export function ReleaseChangesCard({ appId, releaseId, onSelect }: { appId: string; releaseId: string; onSelect: (releaseId: string) => void }) {
  const c = useReleaseChanges(appId, releaseId, null);
  if (c === "loading") return <section className="hosting-card hosting-changes p-4" aria-label="What changed" aria-busy="true"><h3 className="text-sm font-medium">What changed</h3><p className="mt-2 text-sm text-zinc-400">Reading from GitHub…</p></section>;
  if (!c) return null;
  const more = c.addedCount - c.added.length;
  const moreRemoved = c.removedCount - c.removed.length;
  return (
    <section className="hosting-card hosting-changes p-4" data-verdict={c.verdict} aria-label="What changed">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium">What changed</h3>
        {c.against && (
          <span className="text-xs text-zinc-400">against <button type="button" className="hosting-link hosting-mono" onClick={() => onSelect(c.against!.id)}>{c.against.commitSha.slice(0, 7)}</button></span>
        )}
      </div>
      <p className="mt-2 text-sm text-zinc-300">{c.sentence}</p>
      {c.added.length > 0 && <CommitList label={c.verdict === "diverged" ? "Not in the release before" : "New in this release"} commits={c.added} more={more} />}
      {c.removed.length > 0 && <CommitList label="In the release before, not in this one" commits={c.removed} more={moreRemoved} />}
      {c.files && c.files.top.length > 0 && (
        <details className="hosting-changes-files mt-3">
          <summary className="text-xs text-zinc-400">Files with the most changed lines</summary>
          <ul className="mt-2 space-y-1">
            {c.files.top.map((f) => (
              <li key={f.name} className="hosting-changes-file">
                <span className="hosting-changes-mark" aria-label={f.status}>{STATUS_MARK[f.status] ?? "M"}</span>
                <span className="hosting-mono min-w-0 flex-1 truncate text-xs text-zinc-200" title={f.name}>{f.name}</span>
                <span className="hosting-mono text-xs"><span className="hosting-changes-add">+{f.additions}</span> <span className="hosting-changes-del">−{f.deletions}</span></span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {c.compareUrl && <a href={c.compareUrl} target="_blank" rel="noreferrer" className="hosting-link mt-3 inline-block text-xs">Open the full comparison on GitHub ↗</a>}
    </section>
  );
}

function CommitList({ label, commits, more }: { label: string; commits: Changes["added"]; more: number }) {
  return (
    <div className="mt-3">
      <h4 className="text-xs font-medium text-zinc-400">{label}</h4>
      <ul className="mt-2 space-y-1">
        {commits.map((m) => (
          <li key={m.sha} className="hosting-changes-commit">
            <span className="hosting-mono text-xs text-zinc-400">{m.sha.slice(0, 7)}</span>
            <span className="min-w-0 flex-1 truncate text-sm text-zinc-100" title={m.title}>{m.title || "(no message)"}</span>
            {m.author && <span className="truncate text-xs text-zinc-400">{m.author}</span>}
          </li>
        ))}
      </ul>
      {more > 0 && <p className="mt-1 text-xs text-zinc-400">And {more.toLocaleString("en-US")} more.</p>}
    </div>
  );
}

/** Inside a rollback's confirmation: the commits that leave with it, at most three by name. */
export function RollbackChanges({ appId, toId, fromId }: { appId: string; toId: string; fromId: string }) {
  const c = useReleaseChanges(appId, toId, fromId);
  if (c === "loading" || !c) return null;
  const line = rollbackLine(c);
  if (!line) return null;
  const leaving = c.removed.slice(0, 3);
  return (
    <div className="hosting-changes-undo mt-2 text-xs text-zinc-300">
      <p>{line}</p>
      {leaving.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {leaving.map((m) => <li key={m.sha} className="truncate"><span className="hosting-mono text-zinc-400">{m.sha.slice(0, 7)}</span> {m.title}</li>)}
          {c.removedCount > leaving.length && <li className="text-zinc-400">and {(c.removedCount - leaving.length).toLocaleString("en-US")} more</li>}
        </ul>
      )}
    </div>
  );
}
