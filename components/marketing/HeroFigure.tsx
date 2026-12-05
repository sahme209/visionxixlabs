"use client";

import { Branches, Padlock, Slow, Vault } from "@lucasmarkes/hairline/react";

/** Line figures for interior heroes (Hairline, MIT). Decorative: each has a plain description for screen readers. */
const FIGURES = {
  padlock: { Figure: Padlock, label: "A padlock whose shackle opens as the pointer comes near" },
  gate: { Figure: Slow, label: "Crates on a belt passing through a gate one at a time" },
  branches: { Figure: Branches, label: "A commit graph with a branch that forks and merges back" },
  vault: { Figure: Vault, label: "A vault door drawn in fine lines" },
} as const;

export function HeroFigure({ kind }: { kind: keyof typeof FIGURES }) {
  const { Figure, label } = FIGURES[kind];
  return (
    <div className="craft-hero-figure">
      <Figure theme="dark" intensity={0.6} play aria-label={label} />
    </div>
  );
}
