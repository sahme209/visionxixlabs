import { describeRefundToken } from "@/lib/supportAgent/refund.server";
import { ConfirmAction } from "@/components/support/ConfirmAction";

export const dynamic = "force-dynamic";
export const metadata = { title: "Confirm your refund", robots: { index: false } };

/** Opened from the link V19 Support emails to a workspace owner. Showing the page changes nothing; the button does. */
export default async function ConfirmRefundPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  const t = typeof token === "string" ? token : "";
  const info = t ? await describeRefundToken(t) : null;
  return (
    <main className="mx-auto max-w-lg px-4 py-24 text-zinc-200">
      <h1 className="text-2xl font-semibold text-white">Confirm your refund</h1>
      {info ? (
        <>
          <p className="mt-4 text-sm text-zinc-300">V19 Support offered a full refund of <strong className="text-white">{info.amount}</strong> for unused prepaid AI credit, under our refund policy. It goes back to the original card, and the credit from that pack is removed from the workspace.</p>
          <ConfirmAction endpoint="/api/support/confirm-refund" body={{ token: t, source: "email" }} label={`Confirm refund of ${info.amount}`} doneText="Done. The refund is on its way back to your card; banks usually show it within 5 to 10 business days." />
          <p className="mt-6 text-xs text-zinc-500">If you didn&apos;t ask for this refund, close this page. Nothing changes unless you press the button. V19 Support is an AI assistant at Vision XIX Labs.</p>
        </>
      ) : (
        <p className="mt-4 text-sm text-zinc-300">This link has expired or isn&apos;t valid. Reply to the V19 Support email and ask again; it only takes a moment.</p>
      )}
    </main>
  );
}
