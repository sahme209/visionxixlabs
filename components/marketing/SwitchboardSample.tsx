"use client";

import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "@/lib/integrations/switchboard.css";
import { buildSwitchboard, type SbConnection } from "@/lib/integrations/switchboard";
import { renderSwitchboard, type SbH } from "@/lib/integrations/switchboardRender";

/** A sample workspace: seven connected tools. Nothing is fetched and nothing is connected. */
const SAMPLE: readonly SbConnection[] = ["github", "circleci", "slack", "linear", "aws", "datadog", "pagerduty"].map((provider) => ({ provider, tone: "ok", state: "Connected" }));

/** The Switchboard picture with sample connections, in the neutral public palette. */
export function SwitchboardSample() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1040);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(760, Math.round(entry.contentRect.width) - 32)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scene = useMemo(() => buildSwitchboard({ connections: SAMPLE, width }), [width]);
  return (
    <div ref={box} className="craft-switchboard" data-palette="neutral">
      {renderSwitchboard(createElement as unknown as SbH, scene)}
    </div>
  );
}
