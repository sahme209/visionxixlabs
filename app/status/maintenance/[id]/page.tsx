/**
 * Public maintenance page: one scheduled window, its affected components and where it stands.
 * Server-rendered, no auth. Only published StatusMaintenance rows are shown; nothing tenant-specific.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { notFound } from "next/navigation";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { prisma } from "@/lib/db";
import { componentLabel } from "@/lib/status/statusComponents";
import { maintenanceTimingText } from "@/lib/status/statusHistory";
import { StatusLiveRefresh } from "@/components/status/StatusLiveRefresh";
import { StatusRecordUnreadable } from "@/components/status/StatusRecordUnreadable";
import { readStatusRecord } from "@/lib/status/statusRecordRead";

export const dynamic = "force-dynamic";

const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
const STATUS_TEXT: Record<string, string> = { scheduled: "Scheduled", in_progress: "In progress", completed: "Completed", cancelled: "Cancelled" };

// One read per request, shared by the metadata and the page; a failed read is "unreadable", never "not found".
const loadMaintenance = cache((id: string) => readStatusRecord(id, (key) => prisma.statusMaintenance.findUnique({ where: { id: key }, select: { id: true, title: true, body: true, status: true, components: true, scheduledFor: true, scheduledUntil: true, startedAt: true, completedAt: true } })));

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const read = await loadMaintenance((await params).id);
  return { title: read.kind === "found" ? `${read.record.title} · V19 status` : "Maintenance · V19 status", robots: { index: false } };
}

export default async function MaintenancePage({ params }: { params: Promise<{ id: string }> }) {
  const read = await loadMaintenance((await params).id);
  if (read.kind === "unreadable") return <StatusRecordUnreadable kind="maintenance" />;
  if (read.kind === "missing") notFound();
  const m = read.record;
  const affected = Array.isArray(m.components) ? m.components.filter((c): c is string => typeof c === "string").map(componentLabel) : [];
  const status = STATUS_TEXT[m.status] ?? m.status;
  const now = new Date();
  const timing = maintenanceTimingText(m.status, m.scheduledFor, m.scheduledUntil, now);
  return (
    <div className="axiom-canvas min-h-screen text-zinc-200">
      <Navigation />
      <main className="mx-auto max-w-[880px] px-5 pb-24 pt-32 sm:px-8">
        <Link href="/status" className="text-sm text-zinc-400 hover:text-white">← Service status</Link>
        <p className="mt-6 text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-400">Maintenance · {status}</p>
        <h1 className="mt-3 text-3xl font-medium tracking-tight text-white sm:text-4xl">{m.title}</h1>
        {timing && <p className="mt-3 text-lg font-medium tabular-nums text-white">{timing}</p>}
        {timing && (
          // Scheduled or under way: the countdown and status stay current in a tab left open.
          <p className="mt-1 text-xs text-zinc-400"><StatusLiveRefresh generatedAt={now.toISOString()} label={utc(now)} /></p>
        )}
        <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-zinc-400">Window starts</dt><dd className="text-white">{utc(m.scheduledFor)}</dd></div>
          <div><dt className="text-xs text-zinc-400">Window ends</dt><dd className="text-white">{utc(m.scheduledUntil)}</dd></div>
          <div><dt className="text-xs text-zinc-400">Status</dt><dd className="text-white">{status}{m.completedAt && m.status !== "scheduled" ? ` ${utc(m.completedAt)}` : m.startedAt ? ` since ${utc(m.startedAt)}` : ""}</dd></div>
        </dl>
        {affected.length ? <p className="mt-4 text-sm text-zinc-400">Affects: {affected.join(", ")}</p> : null}
        <p className="mt-8 whitespace-pre-line text-sm leading-6 text-zinc-200">{m.body}</p>
        <p className="mt-12 text-xs text-zinc-400">Checks keep running during maintenance; anything they measure shows on <Link href="/status" className="underline underline-offset-4 hover:text-white">the status page</Link>. Subscribe there to get maintenance and incident emails.</p>
      </main>
      <Footer />
    </div>
  );
}
