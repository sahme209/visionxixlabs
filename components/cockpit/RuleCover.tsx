"use client";
/**
 * Cockpit wrapper for the Cover picture on Governance → Environment rules: every repository against every
 * environment, one ring per pair, showing which branch deploy rule controls are required there and which
 * pairs have no rule at all. The layout (lib/releaseops/ruleCover.ts) and drawing (ruleCoverRender.ts) are
 * pure; this owns the width and which ring is open. Hidden until there is a repository and an environment.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "@/lib/releaseops/ruleCover.css";
import "@/lib/closeUp/closeUp.css";
import { buildRuleCover, cvCloseUp, type CoverData } from "@/lib/releaseops/ruleCover";
import { renderRuleCover, type CvH } from "@/lib/releaseops/ruleCoverRender";

/** Sent to the branch deploy rule form: start a new rule for exactly this repository and environment. */
export const ADD_BRANCH_RULE = "v19:add-branch-rule";

export function RuleCover({ data, readAt, rulesAnchor, canAdd = false }: { data: CoverData; readAt: string; rulesAnchor: string; canAdd?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // The card has 16px of padding and a 1px border on each side.
  const scene = useMemo(() => buildRuleCover({ data, width: width - 34 }), [data, width]);
  // Ages in the close-up are counted from when the server read the rules, so the first paint matches.
  const closeUp = useMemo(() => (selectedId ? cvCloseUp(scene, selectedId, new Date(readAt)) : null), [scene, selectedId, readAt]);
  if (scene.cells.length === 0) return null;
  return <div ref={box} className="mt-4">{renderRuleCover(createElement as unknown as CvH, scene, {
    selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp,
    onOpenRules: () => document.getElementById(rulesAnchor)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }),
    onAddRule: canAdd ? (repositoryId, environmentId) => { window.dispatchEvent(new CustomEvent(ADD_BRANCH_RULE, { detail: { repositoryId, environmentId } })); setSelectedId(null); } : undefined,
  })}</div>;
}
