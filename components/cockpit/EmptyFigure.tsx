"use client";

import { useEffect, useState } from "react";
import { Branches, Plug, Slow } from "@lucasmarkes/hairline/react";

/** Line figures for the cockpit's page-sized empty states (Hairline, MIT). One figure per meaning; small lists keep the one-line empty pattern. */
const FIGURES = {
  repositories: { Figure: Branches, label: "A commit graph with a branch that forks and merges back" },
  runs: { Figure: Slow, label: "Crates on a belt passing through a gate one at a time" },
  connection: { Figure: Plug, label: "A plug and a socket drawn in fine lines" },
} as const;

export type EmptyFigureKind = keyof typeof FIGURES;

export function EmptyFigure({ kind }: { kind: EmptyFigureKind }) {
  const { Figure, label } = FIGURES[kind];
  // The figure draws in the browser only, and only where it can watch its own visibility; without it the empty state is just its words.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(typeof IntersectionObserver === "function" && typeof window.matchMedia === "function"), []);
  if (!ready) return null;
  return <Figure className="cockpit-empty-figure" theme="dark" intensity={0.4} play label={label} />;
}
