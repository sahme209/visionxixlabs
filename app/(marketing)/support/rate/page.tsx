import { describeRatingToken } from "@/lib/supportAgent/conversation.server";
import { RateAnswer } from "@/components/support/RateAnswer";

export const dynamic = "force-dynamic";
export const metadata = { title: "Did this solve it?", robots: { index: false } };

/** Opened from the "Did this solve it?" link under a V19 Support email. Showing the page records nothing. */
export default async function RateAnswerPage({ searchParams }: { searchParams: Promise<{ t?: string | string[] }> }) {
  const { t } = await searchParams;
  const token = typeof t === "string" ? t : "";
  const info = token ? await describeRatingToken(token) : { ok: false as const };
  return (
    <main className="mx-auto max-w-lg px-4 py-24 text-zinc-200">
      <h1 className="text-2xl font-semibold text-white">Did this solve it?</h1>
      {info.ok ? (
        <>
          <p className="mt-4 text-sm text-zinc-300">Tell V19 Support whether its answer fixed the problem. If it didn&apos;t, say what&apos;s still wrong and it will answer again by email. If it still isn&apos;t solved after that, a person on our team takes over.</p>
          <RateAnswer token={token} alreadyRated={info.alreadyRated} />
          <p className="mt-6 text-xs text-zinc-500">V19 Support is an AI assistant at Vision XIX Labs.</p>
        </>
      ) : (
        <p className="mt-4 text-sm text-zinc-300">This link has expired or isn&apos;t valid. Reply to the V19 Support email instead; it reads every reply.</p>
      )}
    </main>
  );
}
