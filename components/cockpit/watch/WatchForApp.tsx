"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { nextAction, urgencyRank, VERDICT_LABEL, type TriggerOutcome, type WatchVerdict } from "@/lib/watch/watchKernel";

type Row = { id: string; name: string; environmentName: string; hostingAppId: string | null; signal: { verdict: WatchVerdict; reasons: string[] }; checks: Array<{ enabled: boolean }>; previous: { commitSha: string | null } | null; currentOutcome: TriggerOutcome | null };
const DOT: Record<WatchVerdict, string> = { healthy: "bg-emerald-400", degraded: "bg-zinc-300", failing: "bg-rose-400", unknown: "bg-zinc-500" };

/** On a Hosting app's Observability tab: the V19 Watch release verdict for this app, or a way to start watching it. */
export function WatchForApp({ appId }: { appId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  useEffect(() => {
    let live = true;
    void fetch("/api/control/watch", { cache: "no-store" }).then((r) => r.json()).then((b: { ok?: boolean; data?: { canManage: boolean; services: Row[] } }) => { if (live) { setCanManage(Boolean(b.data?.canManage)); setRows(b.ok && b.data ? b.data.services.filter((s) => s.hostingAppId === appId).sort((x, y) => urgencyRank(x.signal.verdict) - urgencyRank(y.signal.verdict)) : []); } }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [appId]);
  if (rows === null) return null;
  return (
    <section className="mt-6 rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-zinc-100">Release health (V19 Watch)</h3>
        <Link href={rows.length ? "/control/watch" : `/control/watch?app=${encodeURIComponent(appId)}`} className="text-xs underline">{rows.length ? "Open Watch" : "Watch this app's releases"}</Link>
      </div>
      {rows.length === 0
        ? <p className="mt-1 text-xs leading-5 text-zinc-400">Get a verdict for every release from this app&apos;s traffic plus HTTPS checks, and roll back a failing release on its own if you want.</p>
        : <ul className="mt-2 space-y-1 text-xs">{rows.map((r) => {
            const next = nextAction({ verdict: r.signal.verdict, checks: r.checks.length, enabledChecks: r.checks.filter((c) => c.enabled).length, hasPrevious: Boolean(r.previous), previousCommit: r.previous?.commitSha ?? null, currentOutcome: r.currentOutcome, canManage });
            return <li key={r.id} className="flex flex-wrap items-start gap-2 text-zinc-300"><span aria-hidden className={`mt-1 h-2 w-2 shrink-0 rounded-full ${DOT[r.signal.verdict]}`} /><span className="min-w-0 flex-1">{r.environmentName}: {VERDICT_LABEL[r.signal.verdict]}. {r.signal.reasons[0] ?? ""}</span>{next.kind !== "none" && <Link href={`/control/watch#watch-${r.id}`} className={next.kind === "roll_back" ? "cockpit-btn cockpit-btn-primary cockpit-btn-sm" : "underline"}>{next.label}</Link>}</li>;
          })}</ul>}
    </section>
  );
}
