import Link from "next/link";
import { prisma } from "@/lib/db";
import { readInV19 } from "@/lib/services/inV19Server";
import type { InV19State } from "@/lib/services/inV19";
import { TONE_DOT } from "@/lib/cockpit/statusTone";

const DOT: Record<InV19State, { tone: "success" | "idle"; label: string }> = {
  on: { tone: "success", label: "In use" }, off: { tone: "idle", label: "Not in use" }, unknown: { tone: "idle", label: "Not known" },
};

/**
 * "In V19": for each connected repository, which V19 services it already uses (Hosting, Runner, Watch,
 * Secrets, plus open change tickets) and the free first step for each one it doesn't. Read-only.
 */
export async function InV19Section({ organizationId }: { organizationId: string }) {
  const strips = await (async () => {
    const repos = await prisma.repository.findMany({ where: { organizationId }, take: 200, select: { id: true, remoteOwner: true, remoteName: true } });
    return readInV19(organizationId, repos.map((r) => ({ id: r.id, fullName: `${r.remoteOwner}/${r.remoteName}` })));
  })().catch(() => null);
  return (
    <section aria-labelledby="in-v19-heading" className="mt-8">
      <h2 id="in-v19-heading" className="text-base font-medium">In V19</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">Which V19 services each repository already uses, from the last 30 days of records. Each one shares your approvals, audit log and release evidence; a repository works without any of them.</p>
      {strips === null ? <p role="status" className="cockpit-unread mt-3">What each repository uses in V19 could not be read.</p>
        : strips.length === 0 ? <p className="cockpit-empty-line mt-3">No repositories are connected yet.</p>
        : <ul className="mt-3 grid gap-3 md:grid-cols-2">{strips.map((s) => (
          <li key={s.repository} className="rounded-xl border border-white/8 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate font-mono text-xs text-zinc-100">{s.repository}</p>
              <span className="shrink-0 text-xs text-zinc-400">{s.summary}</span>
            </div>
            <ul className="mt-3 space-y-1.5 text-xs">{s.items.map((i) => (
              <li key={i.service} className="flex items-center gap-2">
                <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${i.state === "on" ? TONE_DOT[DOT.on.tone] : "border border-zinc-500"}`} /><span className="sr-only">{DOT[i.state].label}: </span>
                <span className="w-24 shrink-0 text-zinc-500">{i.label}</span>
                {i.state === "on" && i.href ? <Link href={i.href} className="truncate text-zinc-200 underline-offset-2 hover:underline">{i.line}</Link>
                  : <span className={`truncate ${i.state === "unknown" ? "text-zinc-500" : "text-zinc-400"}`}>{i.line}</span>}
                {i.action && i.href && <Link href={i.href} className="ml-auto shrink-0 text-zinc-300 underline underline-offset-2 hover:text-zinc-100">{i.action}</Link>}
              </li>))}
            </ul>
          </li>))}
        </ul>}
    </section>
  );
}
