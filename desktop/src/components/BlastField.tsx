/**
 * Desktop wrapper for the Blast field picture on Changes, Governed changes. The layout
 * (lib/changes/blastField.ts) and drawing (blastFieldRender.ts) are shared with the cockpit; this
 * owns which staged change is shown and the clock that moves the bake time.
 */
import { createElement, useEffect, useMemo, useState } from "react";
import "../../../lib/changes/blastField.css";
import "../../../lib/closeUp/closeUp.css";
import { bfCloseUp, buildBlastField, groupRollouts, type BfChange } from "../../../lib/changes/blastField";
import { renderBlastField, type BfH } from "../../../lib/changes/blastFieldRender";

export function BlastField({ changes, onOpenStage }: { changes: readonly BfChange[]; /** Shows that stage's row in the list below. */ onOpenStage?: (id: string) => void }) {
  const rollouts = useMemo(() => groupRollouts(changes), [changes]);
  const [picked, setPicked] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const rollout = rollouts.find((r) => r.key === picked) ?? rollouts[0];
  if (!rollout) return null;
  const scene = buildBlastField({ rollout, now });
  const closeUp = stage ? bfCloseUp(scene, stage, now) : null;
  return renderBlastField(createElement as unknown as BfH, scene, rollout, { rollouts, selectedKey: rollout.key, onSelect: (key) => { setPicked(key); setStage(null); }, pickedStage: closeUp ? stage : null, onPickStage: setStage, closeUp, onOpenStage: onOpenStage ? (id) => { onOpenStage(id); setStage(null); } : undefined });
}
