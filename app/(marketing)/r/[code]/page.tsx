import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { REFERRAL, REFERRAL_TERMS, isReferralCode, referralUsd } from "@/lib/growth/referral";
import { referrerFor, type ReferralDb } from "@/lib/growth/referralStore";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "You're invited to V19",
  description: "Accept an invite to V19, one system for every production change: the deploy, the approval and the evidence. Both teams get AI credit after your first purchase.",
  robots: { index: false, follow: false },
};

async function knownCode(code: string): Promise<boolean> {
  if (!isReferralCode(code)) return false;
  try { return !!(await referrerFor(prisma as unknown as ReferralDb, code)); } catch { return false; }
}

export default async function ReferralPage({ params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toLowerCase();
  const valid = await knownCode(code);
  const days = REFERRAL.cookieMaxAgeSeconds / 86_400;
  return (
    <main className="mx-auto max-w-[720px] px-5 pb-24 pt-16 sm:px-8 sm:pt-24">
      <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-400">Invite</p>
      {valid ? (
        <>
          <h1 className="mt-5 text-[clamp(2rem,4.5vw,3rem)] font-medium leading-[1.08] tracking-tighter text-zinc-100">A V19 team invited you</h1>
          <p className="mt-6 text-base leading-7 text-zinc-400">V19 puts every production change through one approved, recorded path, on top of the GitHub Actions you already use. It is free to start, with no price per user. Accept the invite, and once you become a customer you and the team that invited you each get {referralUsd(REFERRAL.rewardCents)} of AI credit.</p>
          <form method="post" action="/api/referral/accept" className="mt-8 flex flex-wrap gap-3">
            <input type="hidden" name="code" value={code} />
            <button type="submit" className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Accept the invite and download V19</button>
            <Link href="/download" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Continue without the invite</Link>
          </form>
          <p className="mt-4 text-xs leading-5 text-zinc-500">Accepting stores the invite code in one cookie on this device for {days} days. It is used only to link your new account to the team that invited you.</p>
          <section aria-labelledby="terms" className="mt-12">
            <h2 id="terms" className="text-base font-medium text-zinc-100">How the reward works</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-zinc-400">{REFERRAL_TERMS.map((t) => <li key={t}>{t}</li>)}</ul>
          </section>
        </>
      ) : (
        <>
          <h1 className="mt-5 text-[clamp(2rem,4.5vw,3rem)] font-medium leading-[1.08] tracking-tighter text-zinc-100">This invite link isn&apos;t valid</h1>
          <p className="mt-6 text-base leading-7 text-zinc-400">Check the link with the person who sent it. You can still use V19 without an invite.</p>
          <div className="mt-8"><Link href="/download" className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Download V19</Link></div>
        </>
      )}
    </main>
  );
}
