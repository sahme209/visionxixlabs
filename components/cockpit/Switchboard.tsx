"use client";
/**
 * Cockpit wrapper for the Switchboard picture on Integrations. The layout (lib/integrations/switchboard.ts)
 * and drawing (switchboardRender.ts) are pure; this holds which plug's close-up is open.
 */
import { createElement, useMemo, useState } from "react";
import "@/lib/integrations/switchboard.css";
import "@/lib/closeUp/closeUp.css";
import { buildSwitchboard, sbCloseUp, type SbConnection } from "@/lib/integrations/switchboard";
import { renderSwitchboard, type SbH } from "@/lib/integrations/switchboardRender";

export function Switchboard({ connections }: { connections: readonly SbConnection[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const scene = useMemo(() => buildSwitchboard({ connections }), [connections]);
  const closeUp = useMemo(() => (picked ? sbCloseUp(scene, picked, new Date()) : null), [scene, picked]);
  return renderSwitchboard(createElement as unknown as SbH, scene, { selectedId: closeUp ? picked : null, onSelect: setPicked, closeUp });
}
