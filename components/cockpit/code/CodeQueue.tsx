import Link from "next/link";
import { CircleAlert, CircleCheck, CircleDashed, CircleX, Clock, FilePen, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import type { QueueBucket } from "@/lib/integrations/forgejo/codeQueue";
import type { WorkspaceQueue } from "@/lib/integrations/forgejo/forgejoWorkspace";
import { codePullPath } from "@/lib/integrations/forgejo/codePaths";

/**
 * "Needs attention" on the Code home: every open pull request across the
 * workspace's repositories, grouped by what should happen next.
 */

const TONE: Record<QueueBucket, { icon: ReactNode; ring: string; text: string }> = {
  ready: { icon: <CircleCheck aria-hidden className="h-4 w-4 text-emerald-300" />, ring: "border-emerald-400/25", text: "text-emerald-200" },
  checks_failing: { icon: <CircleX aria-hidden className="h-4 w-4 text-rose-300" />, ring: "border-rose-400/25", text: "text-rose-200" },
  needs_approval: { icon: <ShieldCheck aria-hidden className="h-4 w-4 text-sky-300" />, ring: "border-sky-400/25", text: "text-sky-200" },
  blocked: { icon: <CircleAlert aria-hidden className="h-4 w-4 text-amber-300" />, ring: "border-amber-400/25", text: "text-amber-200" },
  stale: { icon: <Clock aria-hidden className="h-4 w-4 text-zinc-300" />, ring: "border-white/10", text: "text-zinc-300" },
  waiting: { icon: <CircleDashed aria-hidden className="h-4 w-4 text-zinc-400" />, ring: "border-white/10", text: "text-zinc-300" },
  draft: { icon: <FilePen aria-hidden className="h-4 w-4 text-zinc-500" />, ring: "border-white/10", text: "text-zinc-400" },
};

const SHOWN_PER_BUCKET = 6;

export function CodeQueuePanel({ data }: { data: WorkspaceQueue }) {
  const { queue } = data;
  const active = queue.buckets.filter((bucket) => bucket.items.length > 0);
  return (
    <section aria-labelledby="code-queue" className="rounded-2xl border border-white/10 bg-white/[0.02]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div>
          <h2 id="code-queue" className="text-[14px] font-medium text-zinc-100">Needs attention</h2>
          <p className="text-[12px] text-zinc-500">{queue.total} open pull request{queue.total === 1 ? "" : "s"} across {data.repositories} repositor{data.repositories === 1 ? "y" : "ies"}, grouped by what should happen next.</p>
        </div>
        <ul className="flex flex-wrap gap-1.5" aria-label="Counts">
          {queue.buckets.map((bucket) => (
            <li key={bucket.id}><a href={`#queue-${bucket.id}`} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${bucket.items.length ? `${TONE[bucket.id].ring} ${TONE[bucket.id].text}` : "border-white/5 text-zinc-600"}`}>{bucket.title}<span className="tabular-nums">{bucket.items.length}</span></a></li>
          ))}
        </ul>
      </header>
      {active.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] text-zinc-400">No open pull requests. Nothing is waiting on anyone.</p>
      ) : (
        <div className="grid gap-px bg-white/[0.06] md:grid-cols-2">
          {active.map((bucket) => (
            <div key={bucket.id} id={`queue-${bucket.id}`} className="bg-[#0f0f0f] p-3">
              <h3 className={`flex items-center gap-2 text-[13px] font-medium ${TONE[bucket.id].text}`}>{TONE[bucket.id].icon}{bucket.title}<span className="text-[11px] font-normal text-zinc-500">{bucket.items.length}</span></h3>
              <p className="mb-2 mt-0.5 text-[11px] text-zinc-500">{bucket.hint}</p>
              <ul className="space-y-1.5">
                {bucket.items.slice(0, SHOWN_PER_BUCKET).map((item) => (
                  <li key={`${item.repository.owner}/${item.repository.name}#${item.pull.number}`}>
                    <Link href={codePullPath(item.repository.owner, item.repository.name, item.pull.number)} className="block rounded-lg border border-white/[0.06] px-2.5 py-1.5 hover:border-white/15 hover:bg-white/[0.03]">
                      <span className="block truncate text-[13px] text-zinc-100"><span className="text-zinc-500">{item.repository.name}#{item.pull.number}</span> {item.pull.title}</span>
                      <span className="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-zinc-500">
                        <span className="truncate">{item.reason}</span>
                        <span>{item.pull.authorLogin} → <span className="font-mono">{item.pull.baseRef}</span></span>
                        {item.bucket !== "stale" && item.quietDays !== null && item.quietDays > 0 && <span>{item.quietDays}d quiet</span>}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              {bucket.items.length > SHOWN_PER_BUCKET && <p className="mt-1.5 text-[11px] text-zinc-500">and {bucket.items.length - SHOWN_PER_BUCKET} more; open the repository&apos;s pull requests to see them all.</p>}
            </div>
          ))}
        </div>
      )}
      {(data.unreachable.length > 0 || data.partial) && (
        <p className="border-t border-white/10 px-4 py-2 text-[11px] text-amber-200/80">
          {data.unreachable.length > 0 && <>The server didn&apos;t answer for {data.unreachable.join(", ")}, so {data.unreachable.length === 1 ? "it isn't" : "they aren't"} counted. </>}
          {data.partial && <>Only the first {data.repositories} repositories are read here.</>}
        </p>
      )}
    </section>
  );
}
