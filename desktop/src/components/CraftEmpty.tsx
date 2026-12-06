import type { ReactNode } from "react";

type Figure = "repositories" | "tickets" | "changes";

/** Thin isometric line drawings, one per kind of page. Decorative: the title carries the meaning. */
const FIGURES: Record<Figure, ReactNode> = {
  // A branch leaving the main line and coming back.
  repositories: (
    <>
      <path d="M28 76 L92 44 L156 76 L92 108 Z" />
      <path className="craft-empty-figure-soft" d="M28 76 V88 L92 120 L156 88 V76" />
      <path d="M60 76 H124" />
      <path d="M76 76 C76 60 92 64 100 58" />
      <circle cx="60" cy="76" r="3.5" /><circle cx="124" cy="76" r="3.5" /><circle cx="103" cy="56" r="3.5" />
    </>
  ),
  // A short stack of tickets.
  tickets: (
    <>
      <path className="craft-empty-figure-soft" d="M36 92 L92 64 L148 92 L92 120 Z" />
      <path className="craft-empty-figure-soft" d="M36 80 L92 52 L148 80 L92 108 Z" />
      <path d="M36 66 L92 38 L148 66 L92 94 Z" />
      <path d="M72 62 L96 50" /><path d="M82 70 L118 52" />
    </>
  ),
  // A timeline with one marked event.
  changes: (
    <>
      <path d="M28 76 L92 44 L156 76 L92 108 Z" />
      <path className="craft-empty-figure-soft" d="M28 76 V88 L92 120 L156 88 V76" />
      <path d="M52 76 L132 76" />
      <path d="M68 72 V80" /><path d="M92 68 V84" /><path d="M116 72 V80" />
      <circle cx="92" cy="60" r="3.5" />
    </>
  ),
};

/**
 * Page-sized empty state: a quiet line figure, one title, one sentence and at most one action.
 * For "nothing here" inside a card or list use `craft-empty-line` instead.
 */
export function CraftEmpty({ figure, title, children, action }: { figure: Figure; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="craft-empty">
      <svg aria-hidden="true" className="craft-empty-figure" viewBox="0 0 184 152" fill="none" strokeLinecap="round" strokeLinejoin="round">{FIGURES[figure]}</svg>
      <p className="craft-empty-title">{title}</p>
      {children && <p className="craft-empty-text">{children}</p>}
      {action && <div className="craft-empty-action">{action}</div>}
    </div>
  );
}
