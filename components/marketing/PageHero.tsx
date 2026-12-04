import type { ReactNode } from "react";

/** Left-aligned interior-page header on the public rail, using the shared public type and spacing roles. */
export function PageHero({ eyebrow, title, muted, lead, note, actions, children }: {
  eyebrow: string; title: ReactNode; muted?: ReactNode; lead: ReactNode; note?: ReactNode; actions?: ReactNode; children?: ReactNode;
}) {
  return (
    <header className="public-page-hero flex flex-col items-start gap-6 border-b border-white/[0.07] pb-12 text-left">
      <div>
        <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-500">{eyebrow}</p>
        <h1 className="mt-5 max-w-[18ch] text-[36px] font-medium leading-[1.04] tracking-[-0.04em] sm:text-[42px] lg:text-[54px] text-zinc-50">
          {title}{muted ? <><br /><span className="text-zinc-500">{muted}</span></> : null}
        </h1>
      </div>
      <div className="max-w-[640px] lg:pb-2">
        <p className="text-base leading-7 text-zinc-300 sm:text-[18px]">{lead}</p>
        {actions ? <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">{actions}</div> : null}
        {note ? <p className="mt-5 text-[13px] leading-6 text-zinc-400">{note}</p> : null}
        {children}
      </div>
    </header>
  );
}
