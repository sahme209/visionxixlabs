/**
 * Shown in place of an incident or maintenance page when its record could not be read.
 * It is not a 404: the page keeps re-reading itself, so it shows the record again once
 * the read works. Grey, never amber.
 */
import Link from "next/link";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { StatusLiveRefresh } from "@/components/status/StatusLiveRefresh";
import { unreadableRecordText, type StatusRecordKind } from "@/lib/status/statusRecordRead";

const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

export function StatusRecordUnreadable({ kind }: { kind: StatusRecordKind }) {
  const now = new Date();
  const text = unreadableRecordText(kind);
  return (
    <div className="axiom-canvas min-h-screen text-zinc-200">
      <Navigation />
      <main className="mx-auto max-w-[880px] px-5 pb-24 pt-32 sm:px-8">
        <Link href="/status" className="text-sm text-zinc-400 hover:text-white">← Service status</Link>
        <h1 className="mt-6 text-3xl font-medium tracking-tight text-white sm:text-4xl">{text.title}</h1>
        <p className="mt-4 text-sm leading-6 text-zinc-300">{text.body}</p>
        <p className="mt-2 text-xs text-zinc-400"><StatusLiveRefresh generatedAt={now.toISOString()} label={utc(now)} /></p>
        <p className="mt-8 text-sm text-zinc-400">
          <Link href="/status" className="underline underline-offset-4 hover:text-white">Status page</Link>
          {" · "}
          <a href="/status/feed.xml" className="underline underline-offset-4 hover:text-white">Incident feed</a>
        </p>
      </main>
      <Footer />
    </div>
  );
}
