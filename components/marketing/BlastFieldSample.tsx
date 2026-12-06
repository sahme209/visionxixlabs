"use client";

import { createElement, useMemo } from "react";
import "@/lib/changes/blastField.css";
import { buildBlastField, groupRollouts } from "@/lib/changes/blastField";
import { renderBlastField, type BfH } from "@/lib/changes/blastFieldRender";
import { BF_SAMPLE_CHANGES, BF_SAMPLE_NOW } from "@/lib/marketing/blastFieldSample";

const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const time = (d: Date) => d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

/** The Blast field picture with one sample staged rollout, in the neutral public palette. Nothing is fetched. */
export function BlastFieldSample() {
  const rollouts = useMemo(() => groupRollouts(BF_SAMPLE_CHANGES), []);
  const rollout = rollouts[0];
  const scene = useMemo(() => (rollout ? buildBlastField({ rollout, now: BF_SAMPLE_NOW, formatWhen: when, formatTime: time }) : null), [rollout]);
  if (!rollout || !scene) return null;
  return (
    <div className="craft-blast-field" data-palette="neutral">
      {renderBlastField(createElement as unknown as BfH, scene, rollout, { rollouts, selectedKey: rollout.key, onSelect: () => {} })}
    </div>
  );
}
