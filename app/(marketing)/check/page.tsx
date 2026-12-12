import type { Metadata } from "next";
import Link from "next/link";
import { HistoryCheck } from "@/components/marketing/HistoryCheck";

export const metadata: Metadata = {
  title: "Find the changes nobody approved in your own cloud — free check — V19",
  alternates: { canonical: "/check" },
  description:
    "Run one read-only command against AWS, Azure or Google Cloud, drop the output here, and see which production changes of the last 90 days no pipeline made. It runs in your browser; nothing is uploaded and no account is needed.",
};

export default function HistoryCheckPage() {
  return (
    <main className="relative isolate">
      <section className="mx-auto max-w-[1080px] px-5 pb-10 pt-16 sm:px-8 sm:pt-24">
        <p className="text-sm text-zinc-400">Free · no account · nothing leaves your browser</p>
        <div className="mt-5 grid gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-end lg:gap-12">
        <h1 className="text-[clamp(2.25rem,5vw,4rem)] font-medium leading-[1.05] tracking-tighter text-zinc-100">
          Find the changes nobody approved in your own cloud.
        </h1>
        <p className="text-base leading-7 text-zinc-400">
          Your cloud already keeps a record of every change made in the last 90 days. Point this page at it and see which
          production changes were made by people and tools outside your deploy pipeline: who, when, and which touched
          access, network rules or audit logging. Five minutes, one read-only command.
        </p>
        </div>
      </section>

      <div className="mx-auto max-w-[1080px] px-5 pb-16 sm:px-8">
        <HistoryCheck />
      </div>

      <section aria-labelledby="check-honest" className="mx-auto max-w-[1080px] px-5 pb-24 sm:px-8">
        <h2 id="check-honest" className="text-lg font-medium text-zinc-100">What this check does and doesn&apos;t tell you</h2>
        <ul className="craft-note-grid mt-5 grid gap-3 text-sm leading-6 text-zinc-400 sm:grid-cols-2">
          <li>It counts changes made by any identity you haven&apos;t marked as your pipeline. It doesn&apos;t know whether someone approved them elsewhere, and it never says a change was wrong.</li>
          <li>It reads only write events that succeeded. Reads, failed calls and changes made by AWS&apos;s own services are left out.</li>
          <li>The page makes no request with your file. The commands only read your audit log and need read-only permissions.</li>
          <li>Inside V19 the same events are matched to the exact deployment or approved change that explains them. See <Link href="/why" className="underline underline-offset-4 hover:text-zinc-300">why V19</Link>.</li>
        </ul>
      </section>
    </main>
  );
}
