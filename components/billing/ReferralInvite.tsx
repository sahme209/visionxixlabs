"use client";

import { useState } from "react";

/** A workspace's invite link with a copy button, the reward terms and what it has earned. */
export function ReferralInvite({ link, terms, rewardLabel, earned, maxRewards }: { link: string; terms: readonly string[]; rewardLabel: string; earned: number; maxRewards: number }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  return (
    <section aria-labelledby="invite-heading" className="mt-5 rounded-xl border border-white/8 bg-[#171717] p-5">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
        <div>
          <h2 id="invite-heading" className="text-base font-medium">Invite another team</h2>
          <p className="mt-1 text-xs text-zinc-500">Share this link. When the team you invite becomes a customer, both workspaces get {rewardLabel} of AI credit.</p>
        </div>
        <span className="text-xs text-zinc-400">{earned} of {maxRewards} invite rewards earned</span>
      </div>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input readOnly value={link} aria-label="Your invite link" onFocus={(e) => e.currentTarget.select()} className="min-h-9 flex-1 rounded-lg border border-white/10 bg-white/4 px-3 font-mono text-xs text-zinc-200" />
        <button type="button" onClick={copy} className="min-h-9 rounded-lg border border-white/10 bg-[#202020] px-4 text-xs font-medium text-zinc-100 hover:bg-white/10">{copied ? "Copied" : "Copy link"}</button>
      </div>
      <details className="mt-3 text-[11px] leading-5 text-zinc-400">
        <summary className="cursor-pointer text-zinc-300">How the reward works</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">{terms.map((t) => <li key={t}>{t}</li>)}</ul>
      </details>
    </section>
  );
}
