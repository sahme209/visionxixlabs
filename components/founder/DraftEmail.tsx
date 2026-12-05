import type { NextAction } from "@/lib/founder/accountInsights";
import { BTN_PRIMARY } from "./buttons";

/** How each kind of next action looks: a colored dot and a quiet border, never a tinted box. */
export const ACTION_TONE: Record<NextAction["tone"], { label: string; cls: string; dot: string }> = {
  urgent: { label: "Do now", cls: "border-rose-300/30", dot: "bg-rose-400" },
  opportunity: { label: "Opportunity", cls: "border-white/12", dot: "bg-sky-400" },
  steady: { label: "Keep it healthy", cls: "border-white/12", dot: "bg-emerald-400" },
};

/** The note written from the account's records, and the one button that opens it in the founder's own mail app. */
export function DraftEmail({ draft }: { draft: NonNullable<NextAction["draft"]> }) {
  return (
    <figure aria-label="Draft email" className="mt-4 max-w-3xl rounded-xl border border-white/10 bg-black/30 p-4 text-sm">
      <figcaption className="text-xs text-zinc-500">Draft from this account&apos;s records · to {draft.to} · subject &ldquo;{draft.subject}&rdquo;</figcaption>
      <p className="mt-2 whitespace-pre-line leading-relaxed text-zinc-200">{draft.body}</p>
    </figure>
  );
}

/** The primary action button: "Open the draft in email" for a draft, else the action's own label. `note` adds the line that nothing is sent; a page that already says so once can leave it off. */
export function ActionButton({ a, note = true }: { a: NextAction; note?: boolean }) {
  if (!a.href || !a.hrefLabel) return null;
  return (
    <>
      <a href={a.href} {...(a.href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})} className={`mt-3 ${BTN_PRIMARY}`}>{a.draft ? "Open the draft in email" : a.hrefLabel}<span aria-hidden>→</span></a>
      {a.draft && note && <p className="mt-2 text-xs text-zinc-500">Opens in your own mail app, ready to edit. Nothing is sent until you send it.</p>}
    </>
  );
}
