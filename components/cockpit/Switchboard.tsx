"use client";
/**
 * Cockpit wrapper for the Switchboard picture on Integrations. The layout (lib/integrations/switchboard.ts)
 * and drawing (switchboardRender.ts) are pure; this holds which plug's close-up is open and takes the viewer from it to that tool's row.
 */
import { createElement, useMemo, useState } from "react";
import "@/lib/integrations/switchboard.css";
import "@/lib/closeUp/closeUp.css";
import { buildSwitchboard, sbCloseUp, type SbConnection } from "@/lib/integrations/switchboard";
import { renderSwitchboard, type SbH } from "@/lib/integrations/switchboardRender";

/** Opens the section that holds the row and scrolls to it; SectionTabs listens for the address change. */
function goTo(anchor: string) {
  if (window.location.hash === `#${anchor}`) window.history.replaceState(null, "", window.location.pathname + window.location.search);
  window.location.hash = anchor;
}

export function Switchboard({ connections, anchors }: { connections: readonly SbConnection[]; /** Provider → id of its row (or its group's heading) further down the page. */ anchors?: Readonly<Record<string, string>> }) {
  const [picked, setPicked] = useState<string | null>(null);
  const scene = useMemo(() => buildSwitchboard({ connections }), [connections]);
  const closeUp = useMemo(() => (picked ? sbCloseUp(scene, picked, new Date()) : null), [scene, picked]);
  return renderSwitchboard(createElement as unknown as SbH, scene, { selectedId: closeUp ? picked : null, onSelect: setPicked, closeUp,
    onGoTo: picked && anchors?.[picked] ? (provider) => { const anchor = anchors[provider]; if (anchor) goTo(anchor); setPicked(null); } : undefined });
}
