import type { ReactNode } from "react";
import { workspaceLabel } from "@/lib/founder/business";
import type { PeriodStats, ProductUsage } from "@/lib/founder/productUsage";

const share = (v: number) => `${Math.round(v * 100)}%`;
const SOURCE_TEXT: Record<string, string> = { desktop: "Desktop app", agent: "V19 agent" };
const sourceText = (s: string) => SOURCE_TEXT[s] ?? s.charAt(0).toUpperCase() + s.slice(1);
const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" });

function change(now: number, before: number): string {
  if (before === 0) return now === 0 ? "No change" : "New in the last 30 days";
  const p = Math.round(((now - before) / before) * 100);
  return `${p > 0 ? "+" : ""}${p}% against the 30 days before`;
}

/** How much customers use V19: governed deployments and V19 Hosting, every workspace. Read-only. */
export function ProductUsageView({ data, children }: { data: { usage: ProductUsage; capped: boolean } | null; children?: ReactNode }) {
  return (
    <div className="space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Product usage</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">How much customers actually use V19 across every workspace: governed deployments, V19 Hosting and which features they use, the last 30 days against the 30 before. Read-only.</p>
      </div>
      {data === null ? (
        <p role="status" className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-sm text-zinc-100">Usage records could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
      ) : <Body u={data.usage} capped={data.capped} />}
      {children}
    </div>
  );
}

function Body({ u, capped }: { u: ProductUsage; capped: boolean }) {
  const max = Math.max(1, ...u.daily.map((d) => d.count));
  return (
    <>
      {capped && <p role="note" className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm text-zinc-100">Only the first 50,000 records of a kind were read, so some counts may be low.</p>}
      <section aria-labelledby="usage-deploy-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="usage-deploy-heading" className="text-base font-medium text-zinc-50">Governed deployments</h2>
        <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Deployments" value={String(u.last30.deployments)} note={change(u.last30.deployments, u.prev30.deployments)} />
          <Stat label="Succeeded" value={u.successRate === null ? "None finished" : share(u.successRate)} note={`${u.last30.failed} failed`} warn={u.successRate !== null && u.successRate < 0.8} />
          <Stat label="Workspaces deploying" value={String(u.last30.workspaces)} note={change(u.last30.workspaces, u.prev30.workspaces)} />
          <Stat label="Rollbacks" value={String(u.last30.rollbacks)} note={u.last30.deployments === 0 ? "No deployments yet" : `${share(u.last30.rollbacks / u.last30.deployments)} of deployments`} />
        </dl>
        <div aria-hidden="true" className="mt-5 flex h-24 items-end gap-1">
          {u.daily.map((d) => (
            <div key={d.day} className="flex h-full flex-1 flex-col justify-end" title={`${d.day}: ${d.count}`}>
              {d.failed > 0 && <div className="w-full rounded-t bg-rose-400/70" style={{ height: `${Math.round((d.failed / max) * 100)}%` }} />}
              <div className={`w-full ${d.failed > 0 ? "" : "rounded-t"} bg-sky-300/70`} style={{ height: `${Math.max(d.count > 0 ? 3 : 0, Math.round(((d.count - d.failed) / max) * 100))}%` }} />
            </div>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-zinc-500">Each day of the last 30 (UTC). Red is failed.{u.bySource.length > 0 && <> Started from: {u.bySource.map((x) => `${sourceText(x.source)} ${x.count}`).join(" · ")}.</>}</p>
      </section>

      <section aria-labelledby="usage-top-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="usage-top-heading" className="text-base font-medium text-zinc-50">Workspaces deploying most</h2>
        {u.topWorkspaces.length === 0 ? <p className="mt-2 text-sm text-zinc-400">No workspace deployed in the last 30 days.</p> : (
          <ul className="mt-3 divide-y divide-white/[0.06] text-sm">
            {u.topWorkspaces.map((w) => (
              <li key={w.org} className="flex items-center gap-3 py-1.5">
                <a href={`/founder/workspaces/${encodeURIComponent(w.org)}`} className="text-zinc-100 hover:underline">{workspaceLabel(w.org)}</a>
                <span className="ml-auto tabular-nums text-zinc-300">{w.deployments} deployment{w.deployments === 1 ? "" : "s"}</span>
                <span className={`w-20 text-right tabular-nums ${w.failed ? "text-rose-200" : "text-zinc-500"}`}>{w.failed} failed</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Hosting h={u.hosting} />
      <Periods last={u.last30} prev={u.prev30} />
    </>
  );
}

function Hosting({ h }: { h: ProductUsage["hosting"] }) {
  return (
    <section aria-labelledby="usage-hosting-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id="usage-hosting-heading" className="text-base font-medium text-zinc-50">V19 Hosting</h2>
      <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Servers online" value={String(h.serversOnline)} note={`${h.serversQuiet} quiet over 10 minutes · ${h.serversPending} waiting to enroll`} warn={h.serversQuiet > 0} />
        <Stat label="Workspaces hosting" value={String(h.workspacesHosting)} note={`${h.apps} app${h.apps === 1 ? "" : "s"}`} />
        <Stat label="Rollouts, 30 days" value={String(h.rollouts30)} note={`${h.previews30} pull-request preview${h.previews30 === 1 ? "" : "s"}`} />
        <Stat label="Failed rollouts" value={String(h.failed30)} note={`${h.healthy30} reached healthy`} warn={h.failed30 > 0} />
      </dl>
      {h.recentFailures.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-medium text-zinc-200">Latest failed rollouts</h3>
          <ul className="mt-2 divide-y divide-white/[0.06] text-sm">
            {h.recentFailures.map((f) => (
              <li key={`${f.org}-${f.at}`} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
                <a href={`/founder/workspaces/${encodeURIComponent(f.org)}`} className="text-zinc-100 hover:underline">{workspaceLabel(f.org)}</a>
                <span className="text-zinc-400">{f.repo}{f.kind === "preview" ? " (preview)" : ""}</span>
                <span className="text-rose-200">{f.reason ?? "No reason recorded"}</span>
                <time dateTime={f.at} className="ml-auto text-xs text-zinc-500">{DATE.format(new Date(f.at))} UTC</time>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Periods({ last, prev }: { last: PeriodStats; prev: PeriodStats }) {
  const rows: Array<[string, keyof PeriodStats]> = [["Deployments", "deployments"], ["Succeeded", "succeeded"], ["Failed", "failed"], ["Rollbacks", "rollbacks"], ["Workspaces deploying", "workspaces"]];
  return (
    <section aria-labelledby="usage-periods-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id="usage-periods-heading" className="text-base font-medium text-zinc-50">Last 30 days against the 30 before</h2>
      <table className="mt-3 w-full text-sm tabular-nums">
        <thead className="text-xs text-zinc-500"><tr><th scope="col" className="py-1 text-left font-normal">Measure</th><th scope="col" className="py-1 text-right font-normal">Last 30 days</th><th scope="col" className="py-1 text-right font-normal">30 days before</th></tr></thead>
        <tbody className="divide-y divide-white/[0.06]">{rows.map(([label, key]) => (
          <tr key={key}><th scope="row" className="py-1.5 text-left font-normal text-zinc-200">{label}</th><td className="py-1.5 text-right text-zinc-50">{last[key]}</td><td className="py-1.5 text-right text-zinc-400">{prev[key]}</td></tr>
        ))}</tbody>
      </table>
    </section>
  );
}

function Stat({ label, value, note, warn }: { label: string; value: string; note: string; warn?: boolean }) {
  return <div><dt className="text-xs text-zinc-500">{label}</dt><dd className={`mt-0.5 text-2xl font-semibold tabular-nums ${warn ? "text-rose-300" : ""}`}>{value}</dd><dd className="text-[11px] text-zinc-500">{note}</dd></div>;
}
