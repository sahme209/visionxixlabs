/**
 * Desktop wrapper for the Blast field picture on Changes, Governed changes. The layout
 * (lib/changes/blastField.ts) and drawing (blastFieldRender.ts) are shared with the cockpit; this
 * owns which staged change is shown and the clock that moves the bake time.
 */
import { createElement, useEffect, useMemo, useState } from "react";
import "../../../lib/changes/blastField.css";
import { buildBlastField, groupRollouts, type BfChange } from "../../../lib/changes/blastField";
import { renderBlastField, type BfH } from "../../../lib/changes/blastFieldRender";

export function BlastField({ changes }: { changes: readonly BfChange[] }) {
  const rollouts = useMemo(() => groupRollouts(changes), [changes]);
  const [picked, setPicked] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const rollout = rollouts.find((r) => r.key === picked) ?? rollouts[0];
  if (!rollout) return null;
  return renderBlastField(createElement as unknown as BfH, buildBlastField({ rollout, now }), rollout, { rollouts, selectedKey: rollout.key, onSelect: setPicked });
}
