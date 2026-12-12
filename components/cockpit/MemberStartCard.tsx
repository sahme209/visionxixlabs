"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { MemberStart } from "@/lib/onboarding/memberStart";

const hiddenKey = (workspace: string) => `v19.cockpit.member-start-hidden.${workspace}`;

/**
 * Overview's first card for a person invited as an operator, approver or auditor: the job their
 * role was given, what it can and cannot do, where they stand on Production and where to start.
 * Shown instead of the owner setup steps, which they cannot act on. Hidden per workspace.
 */
export function MemberStartCard({ start, workspace }: { start: MemberStart; workspace: string }) {
  // Unknown until the browser has been asked, so a hidden card never flashes.
  const [hidden, setHidden] = useState<boolean | null>(null);
  useEffect(() => { try { setHidden(localStorage.getItem(hiddenKey(workspace)) === "1"); } catch { setHidden(false); } }, [workspace]);
  if (hidden !== false) return null;
  return (
    <section aria-labelledby="member-start-heading" className="cockpit-card mt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-2xl">
          <h2 id="member-start-heading" className="text-sm font-medium">{start.title}</h2>
          <p className="mt-1 text-xs leading-5 text-zinc-400">{start.summary}</p>
        </div>
        <button type="button" className="text-xs text-zinc-400 hover:text-white" onClick={() => { try { localStorage.setItem(hiddenKey(workspace), "1"); } catch { /* best-effort */ } setHidden(true); }}>Hide</button>
      </div>
      {start.production && <p className="mt-3 max-w-2xl text-[13px] leading-5 text-zinc-200">{start.production}</p>}
      {start.waiting && <p className="mt-2 max-w-2xl text-[13px] leading-5 text-zinc-200">{start.waiting}</p>}
      <div className="mt-4 grid gap-5 sm:grid-cols-2">
        <div>
          <h3 className="text-xs font-medium text-zinc-400">You can</h3>
          <ul className="mt-1.5 grid gap-1 text-xs leading-5 text-zinc-200">{start.can.map((line) => <li key={line} className="flex gap-2"><span aria-hidden="true" className="text-emerald-400">✓</span>{line}</li>)}</ul>
        </div>
        <div>
          <h3 className="text-xs font-medium text-zinc-400">You cannot</h3>
          <ul className="mt-1.5 grid gap-1 text-xs leading-5 text-zinc-200">{start.cannot.map((line) => <li key={line} className="flex gap-2"><span aria-hidden="true" className="text-zinc-500">–</span>{line}</li>)}</ul>
        </div>
      </div>
      <ol aria-label="Where to start" className="mt-4 grid gap-2">
        {start.actions.map((action, i) => (
          <li key={action.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/12 bg-white/[0.05] p-4">
            <div className="min-w-0 max-w-2xl">
              <h3 className="text-[13px] font-medium text-zinc-100">{action.label}</h3>
              <p className="mt-1 text-xs leading-5 text-zinc-400">{action.detail}</p>
            </div>
            <Link href={action.href} className={`cockpit-btn shrink-0 ${i === 0 ? "cockpit-btn-primary" : ""}`}>{action.label}</Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
