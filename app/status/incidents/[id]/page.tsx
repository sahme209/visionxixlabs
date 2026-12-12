/**
 * Public incident page: one incident's full timeline, impact, duration and affected components.
 * Server-rendered, no auth. Only published StatusIncident rows are shown; nothing tenant-specific.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { notFound } from "next/navigation";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { prisma } from "@/lib/db";
import { componentLabel, incidentImpactText, incidentStatusText } from "@/lib/status/statusComponents";
import { incidentDuration, latestUpdateText } from "@/lib/status/statusHistory";
import { firstPublicUpdateText, incidentOpenedBy } from "@/lib/status/incidentRegisterCsv";
import { StatusLiveRefresh } from "@/components/status/StatusLiveRefresh";
import { StatusRecordUnreadable } from "@/components/status/StatusRecordUnreadable";
import { readStatusRecord } from "@/lib/status/statusRecordRead";

export const dynamic = "force-dynamic";

const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

// One read per request, shared by the metadata and the page; a failed read is "unreadable", never "not found".
const loadIncident = cache((id: string) => readStatusRecord(id, (key) => prisma.statusIncident.findUnique({ where: { id: key }, select: { id: true, title: true, impact: true, status: true, components: true, startedAt: true, resolvedAt: true, createdByUserId: true, updates: { orderBy: { createdAt: "desc" }, select: { id: true, status: true, body: true, createdAt: true } } } })));

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const read = await loadIncident((await params).id);
  return { title: read.kind === "found" ? `${read.record.title} · V19 status` : "Incident · V19 status", robots: { index: false } };
}

export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const read = await loadIncident((await params).id);
  if (read.kind === "unreadable") return <StatusRecordUnreadable kind="incident" />;
  if (read.kind === "missing") notFound();
  const i = read.record;
  const now = new Date();
  const affected = Array.isArray(i.components) ? i.components.filter((c): c is string => typeof c === "string").map(componentLabel) : [];
  const status = incidentStatusText(i.status);
  const latest = latestUpdateText(i.updates, i.resolvedAt, now);
  return (
    <div className="axiom-canvas min-h-screen text-zinc-200">
      <Navigation />
      <main className="mx-auto max-w-[880px] px-5 pb-24 pt-32 sm:px-8">
        <Link href="/status" className="text-sm text-zinc-400 hover:text-white">← Service status</Link>
        <p className="mt-6 text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-400">Incident · {status}</p>
        <h1 className="mt-3 text-3xl font-medium tracking-tight text-white sm:text-4xl">{i.title}</h1>
        <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-4">
          <div><dt className="text-xs text-zinc-400">Impact</dt><dd className="text-white">{incidentImpactText(i.impact)}</dd></div>
          <div><dt className="text-xs text-zinc-400">Started</dt><dd className="text-white">{utc(i.startedAt)}</dd></div>
          <div><dt className="text-xs text-zinc-400">{i.resolvedAt ? "Resolved" : "Status"}</dt><dd className="text-white">{i.resolvedAt ? utc(i.resolvedAt) : status}</dd></div>
          <div><dt className="text-xs text-zinc-400">{i.resolvedAt ? "Lasted" : "Ongoing for"}</dt><dd className="text-white">{incidentDuration(i.startedAt, i.resolvedAt, now)}</dd></div>
        </dl>
        <p className="mt-4 text-sm text-zinc-400">Opened by {incidentOpenedBy(i.createdByUserId) === "Automatic check" ? "an automatic check" : "the V19 team"}{affected.length ? ` · Affected: ${affected.join(", ")}` : ""}{` · ${firstPublicUpdateText(i.startedAt, i.updates)}`}</p>
        {!i.resolvedAt && (
          // While it is still open, a tab left on this page picks up new updates by itself.
          <p className="mt-2 text-xs text-zinc-400"><StatusLiveRefresh generatedAt={now.toISOString()} label={utc(now)} /></p>
        )}
        {latest && (
          <div className="mt-8 flex flex-wrap items-center gap-3 rounded-2xl border border-white/12 bg-white/[0.03] px-5 py-4">
            <p className="text-sm text-white">{latest}. Newest updates are listed first.</p>
            <Link href="/status#status-subscribe" className="public-feature-action ml-auto !mt-0">Email me the next updates</Link>
            <a href="/status/feed.xml" className="text-sm text-zinc-300 underline underline-offset-4 hover:text-white">Incident feed</a>
          </div>
        )}
        <h2 className="mt-12 text-xl font-medium text-white">Updates</h2>
        <ol className="mt-4 space-y-6 border-l border-white/10 pl-6">
          {i.updates.map((u) => (
            <li key={u.id}>
              <p className="text-xs text-zinc-400"><time dateTime={u.createdAt.toISOString()}>{utc(u.createdAt)}</time> · {incidentStatusText(u.status)}</p>
              <p className="mt-1 whitespace-pre-line text-sm leading-6 text-zinc-200">{u.body}</p>
            </li>
          ))}
        </ol>
        <p className="mt-12 text-xs text-zinc-400">Get an email for new incidents from <Link href="/status#status-subscribe" className="underline underline-offset-4 hover:text-white">the status page</Link>, or follow the <a href="/status/feed.xml" className="underline underline-offset-4 hover:text-white">incident feed</a>.</p>
      </main>
      <Footer />
    </div>
  );
}
