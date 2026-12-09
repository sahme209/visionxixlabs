import Link from "next/link";
import type { ReactNode } from "react";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { StatusPreferences } from "@/components/status/StatusPreferences";
import { StatusSubscriptionAction } from "@/components/status/StatusSubscriptionAction";
import { STATUS_COMPONENTS } from "@/lib/status/statusComponents";
import { readPreferences } from "@/lib/status/subscriptions.server";
import { PREFERENCES_UNREAD } from "@/lib/status/subscriptionMessages";

export const dynamic = "force-dynamic";
export const metadata = { title: "Status emails", robots: { index: false } };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const COMPONENTS = Object.entries(STATUS_COMPONENTS).map(([id, label]) => ({ id, label }));
const missing = <p className="mt-4 text-sm text-zinc-300">This link is missing its code or has expired. Subscribe again from the <Link href="/status" className="underline underline-offset-4">status page</Link>.</p>;

function Shell({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <div className="axiom-canvas min-h-screen text-zinc-200">
      <Navigation />
      <main className="mx-auto max-w-xl px-5 pb-24 pt-32 sm:px-8">
        <Link href="/status" className="text-sm text-zinc-400 hover:text-white">← Service status</Link>
        <section className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-6 sm:p-8">
          <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-400">{eyebrow}</p>
          <h1 className="mt-3 text-2xl font-medium tracking-tight text-white sm:text-3xl">{title}</h1>
          {children}
        </section>
        <p className="mt-6 text-xs leading-5 text-zinc-400">Status emails come from V19 only when its status page changes. They never contain account details, and there is no password: the link in each email is the only way in.</p>
      </main>
      <Footer />
    </div>
  );
}

/** Opened from the confirm, settings or unsubscribe link in a status email. Showing the page records nothing. */
export default async function StatusSubscriptionPage({ searchParams }: { searchParams: Promise<{ confirm?: string | string[]; unsubscribe?: string | string[]; manage?: string | string[] }> }) {
  const sp = await searchParams;
  const confirm = one(sp.confirm), unsub = one(sp.unsubscribe), manage = one(sp.manage);

  if (manage) {
    const prefs = await readPreferences(manage).catch(() => ({ ok: false as const, error: "unavailable" as const }));
    return (
      <Shell eyebrow="V19 status emails" title="Status email settings">
        {!prefs.ok ? (prefs.error === "unavailable" ? <p role="status" className="mt-4 text-sm text-zinc-300">{PREFERENCES_UNREAD}</p> : missing) : !prefs.subscribed ? (
          <p className="mt-4 text-sm text-zinc-300">This address isn&apos;t subscribed. Subscribe again from the <Link href="/status" className="underline underline-offset-4">status page</Link>.</p>
        ) : (
          <>
            <p className="mt-4 text-sm text-zinc-300">Choose which parts of V19 you get incident and maintenance emails about.</p>
            <StatusPreferences token={manage} components={COMPONENTS} initial={prefs.components} />
          </>
        )}
      </Shell>
    );
  }

  const action = confirm ? "confirm" : unsub ? "unsubscribe" : null;
  return (
    <Shell eyebrow="V19 status emails" title={action === "unsubscribe" ? "Stop status emails" : "Confirm status emails"}>
      {action ? (
        <>
          <p className="mt-4 text-sm text-zinc-300">{action === "confirm" ? "Get one email when V19 opens an incident on its status page, when it's updated, and when it's resolved, plus scheduled maintenance notices. Every email has a link to choose components or unsubscribe in one click." : "Stop all V19 status emails to this address."}</p>
          <StatusSubscriptionAction action={action} token={action === "confirm" ? confirm : unsub} />
        </>
      ) : missing}
    </Shell>
  );
}
