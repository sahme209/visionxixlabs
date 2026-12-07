import { readPageForLink } from "@/lib/onCall/onCallServer";

export const dynamic = "force-dynamic";
export const metadata = { title: "Acknowledge page · V19 On-call", robots: { index: false } };

const RESULTS: Record<string, { title: string; body: string }> = {
  acknowledged: { title: "Acknowledged", body: "The page stops escalating. Your team sees that you have it in V19. Resolve the incident in Tickets when it's fixed." },
  already_handled: { title: "Already handled", body: "Someone already acknowledged this page, or the incident was closed. Nothing else is needed from this link." },
  invalid: { title: "This link can't be used", body: "It has expired (links last a day) or you're no longer a member of the workspace. Acknowledge the page in the V19 desktop app or the cockpit's On-call page." },
};

/**
 * Opened from "Acknowledge this page" in a V19 On-call email. Opening the page records nothing;
 * the button does, so link-scanning mail filters can't acknowledge a page on someone's behalf.
 */
export default async function AcknowledgePage({ searchParams }: { searchParams: Promise<{ t?: string | string[]; result?: string | string[] }> }) {
  const { t, result } = await searchParams;
  const shown = typeof result === "string" ? RESULTS[result] : undefined;
  if (shown) {
    return (
      <main className="mx-auto max-w-lg px-4 py-24 text-zinc-200">
        <h1 className="text-2xl font-semibold text-white">{shown.title}</h1>
        <p className="mt-4 text-sm leading-6 text-zinc-300">{shown.body}</p>
      </main>
    );
  }
  const token = typeof t === "string" ? t : "";
  const info = token ? await readPageForLink(token) : { ok: false as const };
  if (!info.ok) {
    return (
      <main className="mx-auto max-w-lg px-4 py-24 text-zinc-200">
        <h1 className="text-2xl font-semibold text-white">{RESULTS.invalid.title}</h1>
        <p className="mt-4 text-sm leading-6 text-zinc-300">{RESULTS.invalid.body}</p>
      </main>
    );
  }
  return (
    <main className="mx-auto max-w-lg px-4 py-24 text-zinc-200">
      <p className="text-xs font-medium uppercase tracking-[0.14em] text-zinc-500">V19 On-call</p>
      <h1 className="mt-2 text-2xl font-semibold text-white">{info.title}</h1>
      <p className="mt-3 text-sm text-zinc-300"><span className="font-medium text-zinc-100">{info.severity[0].toUpperCase() + info.severity.slice(1)}</span> severity · {info.status === "triggered" ? "waiting for someone to acknowledge" : info.status === "acknowledged" ? "already acknowledged" : "closed"}</p>
      <p className="mt-2 text-sm text-zinc-400">Linked change: {info.cause?.label ?? "not recorded for this incident"}</p>
      {info.status === "triggered" ? (
        <form method="post" action="/api/on-call/ack" className="mt-8">
          <input type="hidden" name="t" value={token} />
          <button type="submit" className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-zinc-200">Acknowledge, I have it</button>
          <p className="mt-3 text-xs text-zinc-500">Acknowledging stops the page from escalating to the next person.</p>
        </form>
      ) : (
        <p className="mt-8 text-sm text-zinc-300">{RESULTS.already_handled.body}</p>
      )}
    </main>
  );
}
