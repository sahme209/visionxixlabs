"use client";
/**
 * V19 Hosting Activity tab: every deploy of the app and every change to it, newest first, grouped by day, with who
 * did it, chips per kind with counts, a search box and a button to open the place each line is about.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorText, StatusDot, timeAgo } from "./hostingUi";
import { ACTIVITY_CATEGORIES, categoryCounts, collapseRepeats, filterActivity, groupByDay, type ActivityCategory, type ActivityEntry, type ActivityTab as Tab } from "@/lib/hosting/hostingActivity";

interface Page { entries: ActivityEntry[]; next: string | null }
const OPEN_LABEL: Record<Tab, string> = { deployments: "Open deploy", settings: "Open settings", environment: "Open variables", scaling: "Open scaling", jobs: "Open jobs", observability: "Open observability", previews: "Open previews" };

export function ActivityTab({ appId, onOpen }: { appId: string; onOpen: (tab: Tab, rolloutId?: string) => void }) {
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [category, setCategory] = useState<ActivityCategory | "all">("all");
  const [query, setQuery] = useState("");

  // The newest page refreshes every 30 s; older pages the reader loaded stay put underneath.
  const loadNewest = useCallback(async () => {
    const r = await api<Page>(`/api/control/hosting/apps/${appId}/activity`);
    if (!r.ok) { setError(errorText(r.error)); return; }
    setError(null);
    setEntries((prev) => {
      if (!prev) { setNext(r.data.next); return r.data.entries; }
      const seen = new Set(r.data.entries.map((e) => e.id));
      const oldest = r.data.entries[r.data.entries.length - 1]?.at ?? "";
      return [...r.data.entries, ...prev.filter((e) => !seen.has(e.id) && e.at < oldest)];
    });
  }, [appId]);
  useEffect(() => {
    let stop = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => { if (document.visibilityState !== "hidden") await loadNewest(); if (!stop) timer = setTimeout(loop, 30_000); };
    timer = setTimeout(loop, 0);
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [loadNewest]);

  async function loadMore() {
    if (!next) return;
    setLoadingMore(true);
    const r = await api<Page>(`/api/control/hosting/apps/${appId}/activity?before=${encodeURIComponent(next)}`);
    setLoadingMore(false);
    if (!r.ok) { setError(errorText(r.error)); return; }
    setEntries((prev) => { const seen = new Set((prev ?? []).map((e) => e.id)); return [...(prev ?? []), ...r.data.entries.filter((e) => !seen.has(e.id))]; });
    setNext(r.data.next);
  }

  const counts = useMemo(() => categoryCounts(entries ?? []), [entries]);
  const shown = useMemo(() => filterActivity(entries ?? [], category, query), [entries, category, query]);
  const groups = useMemo(() => groupByDay(collapseRepeats(shown), new Date()), [shown]);

  if (error && !entries) return <p className="text-sm text-zinc-300">{error}</p>;
  if (!entries) return <div className="hosting-card h-64 animate-pulse" aria-busy="true" aria-label="Loading activity" />;
  return (
    <div className="space-y-4">
      <div className="hosting-finder">
        <input type="search" className="hosting-input mt-0" value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)} placeholder="Find by what changed, a commit, a person or an environment" aria-label="Find in activity" />
        <div className="hosting-segment hosting-finder-outcomes" role="group" aria-label="Kind of activity">
          <button type="button" aria-pressed={category === "all"} onClick={() => setCategory("all")}>All<span className="hosting-finder-count">{entries.length}{next ? "+" : ""}</span></button>
          {ACTIVITY_CATEGORIES.filter((c) => counts[c.id] > 0 || category === c.id).map((c) => (
            <button key={c.id} type="button" aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>{c.label}<span className="hosting-finder-count">{counts[c.id]}</span></button>
          ))}
        </div>
      </div>
      {error && <p className="text-xs text-zinc-400">Couldn&apos;t refresh just now; showing what was loaded {entries.length ? timeAgo(entries[0]!.at) : ""}.</p>}
      {!entries.length ? (
        <p className="cockpit-empty-line">Nothing has happened to this app yet. Deploys and every change to its settings will show here.</p>
      ) : !shown.length ? (
        <p className="cockpit-empty-line">Nothing loaded matches. {next ? "Older activity isn't searched until you load it." : ""} <button type="button" className="text-zinc-200 underline underline-offset-2" onClick={() => { setCategory("all"); setQuery(""); }}>Show everything</button></p>
      ) : (
        <div className="space-y-5" aria-live="polite">
          {groups.map((g) => (
            <section key={g.label} aria-label={g.label}>
              <h3 className="hosting-eyebrow mb-2">{g.label}</h3>
              <ol className="hosting-card hosting-activity">
                {g.entries.map((e) => (
                  <li key={e.id} className="hosting-activity-row">
                    <span className="hosting-activity-dot"><StatusDot tone={e.tone} live={e.tone === "busy"} /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-zinc-100">{e.title}<span className="text-zinc-400"> · {e.who}</span>{"repeat" in e && (e as { repeat: number }).repeat > 1 && <span className="hosting-finder-count">{(e as { repeat: number }).repeat} times</span>}</p>
                      {e.detail && <p className="hosting-activity-detail">{e.detail}</p>}
                    </div>
                    <time className="hosting-activity-time" dateTime={e.at} title={new Date(e.at).toLocaleString()}>{new Date(e.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</time>
                    <span className="hosting-activity-action">{e.link && <button type="button" className="hosting-btn hosting-activity-open text-xs" onClick={() => onOpen(e.link!.tab, e.link!.rolloutId)}>{OPEN_LABEL[e.link.tab]}</button>}</span>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
      {next && <div className="flex justify-center"><button type="button" className="hosting-btn text-sm" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Show older activity"}</button></div>}
    </div>
  );
}
