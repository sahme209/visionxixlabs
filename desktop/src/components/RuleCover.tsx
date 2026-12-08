/**
 * Desktop wrapper for the Cover picture (Settings → Environments): every repository against every
 * environment, one ring per pair, showing which branch deploy rule controls are required there and which
 * pairs have no rule at all. The layout (lib/releaseops/ruleCover.ts) and drawing (ruleCoverRender.ts) are
 * shared with the cockpit; this loads the data, owns the width and which ring is open. It draws nothing
 * while loading, when the read fails or before there is a repository and an environment: the list of
 * environments below reports its own failures.
 */
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../../../lib/releaseops/ruleCover.css";
import "../../../lib/closeUp/closeUp.css";
import { buildRuleCover, cvCloseUp, type CoverData } from "../../../lib/releaseops/ruleCover";
import { renderRuleCover, type CvH } from "../../../lib/releaseops/ruleCoverRender";
import { desktopClient } from "../lib/desktopClient";

/** Sent by the branch deploy rule form after a rule is added or removed, so the picture reads again. */
export const BRANCH_RULES_CHANGED = "v19:branch-rules-changed";

/**
 * A ring without a rule asks for one: the environment's Configure panel opens and its rule form starts on
 * that repository. The form may not be mounted yet, so the request waits here until the form takes it.
 */
export const BRANCH_RULE_REQUESTED = "v19:branch-rule-requested";
let requested: { repositoryId: string; environmentId: string } | null = null;
export function requestBranchRule(repositoryId: string, environmentId: string): void {
  requested = { repositoryId, environmentId };
  window.dispatchEvent(new Event(BRANCH_RULE_REQUESTED));
}
/** The repository asked for in this environment, once; null when nothing is waiting for it. */
export function takeRequestedBranchRule(environmentId: string): string | null {
  if (!requested || requested.environmentId !== environmentId) return null;
  const { repositoryId } = requested; requested = null;
  return repositoryId;
}

export function RuleCover({ revision, onOpenEnvironment, canAdd = false }: { revision?: unknown; onOpenEnvironment?: (environmentId: string) => void; canAdd?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<(CoverData & { readAt: string }) | null>(null);
  const [width, setWidth] = useState(960);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const load = useCallback(() => {
    void desktopClient.ruleCover().then((result) => setData(result.ok ? result.data : null), () => setData(null));
  }, []);
  useEffect(() => { load(); }, [load, revision]);
  useEffect(() => { window.addEventListener(BRANCH_RULES_CHANGED, load); return () => window.removeEventListener(BRANCH_RULES_CHANGED, load); }, [load]);
  const drawn = Boolean(data && data.repositories.length > 0 && data.environments.length > 0);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, [drawn]);
  // The card has 16px of padding and a 1px border on each side.
  const scene = useMemo(() => (data ? buildRuleCover({ data, width: width - 34 }) : null), [data, width]);
  const closeUp = useMemo(() => (scene && data && selectedId ? cvCloseUp(scene, selectedId, new Date(data.readAt)) : null), [scene, data, selectedId]);
  if (!scene || scene.cells.length === 0) return null;
  // A ring's id is "<repository id>:<environment id>".
  const environmentId = closeUp && selectedId ? selectedId.slice(selectedId.indexOf(":") + 1) : null;
  return <div ref={box} className="mb-4">{renderRuleCover(createElement as unknown as CvH, scene, {
    selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp,
    onOpenRules: onOpenEnvironment && environmentId ? () => onOpenEnvironment(environmentId) : undefined,
    onAddRule: canAdd && onOpenEnvironment ? (repositoryId, target) => { requestBranchRule(repositoryId, target); onOpenEnvironment(target); setSelectedId(null); } : undefined,
  })}</div>;
}
