import { createElement, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { flightScene, type FlightGraphIn } from "../../../lib/pipelineRuns/flightPath";
import { layersScene } from "../../../lib/pipelineRuns/layersScene";
import { renderFlight, renderLayers, type H } from "../../../lib/pipelineRuns/flightPathRender";
import "../../../lib/pipelineRuns/flightPath.css";

/**
 * The run as a flight path (one track at true time scale) or as layers (one floor per
 * environment). Both are drawn from the same run graph as the stage map; choosing a
 * stage opens the same detail panel. The drawing itself is shared with the cockpit.
 */
export function PipelineFlight({ graph, view, selected, onSelect }: { graph: FlightGraphIn; view: "flight" | "layers"; selected: string | null; onSelect: (id: string | null) => void }) {
  const uid = `fp${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [hover, setHover] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const flight = useMemo(() => (view === "flight" ? flightScene(graph) : null), [graph, view]);
  const layers = useMemo(() => (view === "layers" ? layersScene(graph) : null), [graph, view]);
  const at = flight?.capsule?.x ?? null, width = flight?.width ?? 0;
  // A long run scrolls sideways: keep the change itself in view.
  useEffect(() => {
    const scroller = box.current?.querySelector<HTMLElement>(".fp-scroll");
    const svg = scroller?.querySelector("svg");
    if (!scroller || !svg || at == null || !width) return;
    scroller.scrollLeft = Math.max(0, at * (svg.clientWidth / width) - scroller.clientWidth * 0.62);
  }, [at, width]);
  const options = { uid, selected, hover, onSelect: (id: string) => onSelect(id === selected ? null : id), onHover: setHover };
  return <div ref={box}>{(flight ? renderFlight(createElement as H, flight, options) : layers ? renderLayers(createElement as H, layers, options) : null) as ReactNode}</div>;
}
