import Link from "next/link";
import { StatusSubscriptionAction } from "@/components/status/StatusSubscriptionAction";

export const dynamic = "force-dynamic";
export const metadata = { title: "Status emails", robots: { index: false } };

/** Opened from the confirm or unsubscribe link in a status email. Showing the page records nothing. */
export default async function StatusSubscriptionPage({ searchParams }: { searchParams: Promise<{ confirm?: string | string[]; unsubscribe?: string | string[] }> }) {
  const sp = await searchParams;
  const confirm = typeof sp.confirm === "string" ? sp.confirm : "";
  const unsub = typeof sp.unsubscribe === "string" ? sp.unsubscribe : "";
  const action = confirm ? "confirm" : unsub ? "unsubscribe" : null;
  return (
    <main className="mx-auto max-w-lg px-4 py-24 text-zinc-200">
      <h1 className="text-2xl font-semibold text-white">{action === "unsubscribe" ? "Stop status emails" : "Confirm status emails"}</h1>
      {action ? (
        <>
          <p className="mt-4 text-sm text-zinc-300">{action === "confirm" ? "Get one email when V19 opens an incident on its status page, when it's updated, and when it's resolved. Every email has a one-click unsubscribe." : "Stop all V19 status emails to this address."}</p>
          <StatusSubscriptionAction action={action} token={action === "confirm" ? confirm : unsub} />
        </>
      ) : (
        <p className="mt-4 text-sm text-zinc-300">This link is missing its code. Subscribe again from the <Link href="/status" className="underline underline-offset-4">status page</Link>.</p>
      )}
    </main>
  );
}
