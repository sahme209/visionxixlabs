import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { ChangeRecordChoice } from "./ChangeRecordChoice";

export const dynamic = "force-dynamic";
export const metadata = { title: "Weekly change record emails", robots: { index: false } };

/** Opened from the link in a Monday change record. Showing the page changes nothing. */
export default async function ChangeRecordStopPage({ searchParams }: { searchParams: Promise<{ t?: string | string[] }> }) {
  const t = (await searchParams).t;
  const token = typeof t === "string" ? t : "";
  return (
    <div className="axiom-canvas min-h-screen text-zinc-200">
      <Navigation />
      <main className="mx-auto max-w-xl px-5 pb-24 pt-32 sm:px-8">
        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 sm:p-8">
          <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-400">V19 change record</p>
          <h1 className="mt-3 text-2xl font-medium tracking-tight text-white sm:text-3xl">Stop the Monday email</h1>
          <p className="mt-4 text-sm text-zinc-300">The weekly change record counts your deployments, governed changes and the production changes nobody approved. Stopping it changes nothing in your workspace; the same record stays on the Changes page.</p>
          {token ? <ChangeRecordChoice token={token} /> : <p className="mt-4 text-sm text-zinc-300">This link is missing its code. Use the link in the latest email.</p>}
        </section>
      </main>
      <Footer />
    </div>
  );
}
