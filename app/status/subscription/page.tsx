import Link from "next/link";
import { StatusPreferences } from "@/components/status/StatusPreferences";
import { StatusSubscriptionAction } from "@/components/status/StatusSubscriptionAction";
import { STATUS_COMPONENTS } from "@/lib/status/statusComponents";
import { readPreferences } from "@/lib/status/subscriptions.server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Status emails", robots: { index: false } };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const COMPONENTS = Object.entries(STATUS_COMPONENTS).map(([id, label]) => ({ id, label }));
const missing = <p className="mt-4 text-sm text-zinc-300">This link is missing its code or has expired. Subscribe again from the <Link href="/status" className="underline underline-offset-4">status page</Link>.</p>;

/** Opened from the confirm, settings or unsubscribe link in a status email. Showing the page records nothing. */
export default async function StatusSubscriptionPage({ searchParams }: { searchParams: Promise<{ confirm?: string | string[]; unsubscribe?: string | string[]; manage?: string | string[] }> }) {
  const sp = await searchParams;
  const confirm = one(sp.confirm), unsub = one(sp.unsubscribe), manage = one(sp.manage);

  if (manage) {
    const prefs = await readPreferences(manage).catch(() => ({ ok: false as const, error: "unavailable" as const }));
    return (
      <main className="mx-auto max-w-lg px-4 py-24 text-zinc-200">
        <h1 className="text-2xl font-semibold text-white">Status email settings</h1>
        {!prefs.ok ? missing : !prefs.subscribed ? (
          <p className="mt-4 text-sm text-zinc-300">This address isn&apos;t subscribed. Subscribe again from the <Link href="/status" className="underline underline-offset-4">status page</Link>.</p>
        ) : (
          <>
            <p className="mt-4 text-sm text-zinc-300">Choose which parts of V19 you get incident and maintenance emails about.</p>
            <StatusPreferences token={manage} components={COMPONENTS} initial={prefs.components} />
          </>
        )}
      </main>
    );
  }

  const action = confirm ? "confirm" : unsub ? "unsubscribe" : null;
  return (
    <main className="mx-auto max-w-lg px-4 py-24 text-zinc-200">
      <h1 className="text-2xl font-semibold text-white">{action === "unsubscribe" ? "Stop status emails" : "Confirm status emails"}</h1>
      {action ? (
        <>
          <p className="mt-4 text-sm text-zinc-300">{action === "confirm" ? "Get one email when V19 opens an incident on its status page, when it's updated, and when it's resolved, plus scheduled maintenance notices. Every email has a link to choose components or unsubscribe in one click." : "Stop all V19 status emails to this address."}</p>
          <StatusSubscriptionAction action={action} token={action === "confirm" ? confirm : unsub} />
        </>
      ) : missing}
    </main>
  );
}
