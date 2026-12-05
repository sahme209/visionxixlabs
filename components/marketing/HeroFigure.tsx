"use client";

import { useEffect, useState } from "react";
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
  // The figure is only shown on wide screens, so it is only mounted (and animated) there.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(min-width: 1400px)");
    const sync = () => setWide(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return (
    <div className="craft-hero-figure">
      {wide ? <Figure theme="dark" intensity={0.6} play aria-label={label} /> : null}
    </div>
  );
}
