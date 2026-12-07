import type { Metadata } from "next";
import Link from "next/link";
import { TRUST_CHANGES_FEED_PATH, latestTrustChangeDate } from "@/lib/trust/trustChanges";
import { TrustChangesBrowser } from "./TrustChangesBrowser";

export const dynamic = "force-static";

export const metadata: Metadata = {
  alternates: { types: { "application/atom+xml": TRUST_CHANGES_FEED_PATH } },
  title: "What changed since your last review — V19 Trust Center",
  description: "Enter the date of your last vendor review of V19 and see every security update, subprocessor change and document revision published since, with links and a CSV for your file.",
};

export default function TrustChangesPage() {
  return (
    <div className="relative z-10 mx-auto max-w-4xl px-6 md:px-10 pt-14 pb-16 text-[13px] text-zinc-300">
      <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">V19 · Trust Center</p>
      <h1 className="mt-3 text-3xl font-bold tracking-[-0.02em] text-white">What changed since your last review</h1>
      <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-zinc-400">
        Re-reviewing V19 as a vendor? Enter the date of your last review to see every security update, subprocessor change and document revision published since, including the day itself. It lists only what the{" "}
        <Link href="/trust" className="underline underline-offset-2 hover:text-white">Trust Center</Link> already publishes, with a link to check each one.
      </p>
      <p className="mt-2 text-[12px] text-zinc-500">Changes published up to {latestTrustChangeDate()}.</p>
      <div className="mt-8"><TrustChangesBrowser /></div>
      <p className="mt-10 text-[12.5px] text-zinc-500">
        Want to hear about changes as they happen? Subscribe to the{" "}
        <Link href="/trust/changes.xml" className="underline underline-offset-2 hover:text-zinc-200">Trust Center change feed</Link> for everything on this page, or only the{" "}
        <Link href="/trust/subprocessors.xml" className="underline underline-offset-2 hover:text-zinc-200">subprocessor change feed</Link>. Or download the{" "}
        <Link href="/trust/review-pack.zip" className="underline underline-offset-2 hover:text-zinc-200">complete security review pack</Link> for the current documents.
      </p>
    </div>
  );
}
