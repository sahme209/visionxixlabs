import { useEffect, useRef } from "react";
import "./AgentCore.css";
import { AGENT_CORE_LABEL, type AgentCoreAbility, type AgentCoreMode } from "../lib/agentCoreSignals";

export type AgentCoreCallout = { id: AgentCoreAbility; label: string; value: string; note: string };

const CX = 160;
const CY = 160;
const WAVE_R = 128;
const ARC_R = 118;
const TICKS = Array.from({ length: 72 }, (_, index) => {
  const angle = (index * Math.PI) / 36;
  const outer = index % 6 === 0 ? 146 : 142;
  return { x1: CX + Math.cos(angle) * 138, y1: CY + Math.sin(angle) * 138, x2: CX + Math.cos(angle) * outer, y2: CY + Math.sin(angle) * outer, major: index % 6 === 0 };
});

function arcPath(radius: number, fromDeg: number, toDeg: number): string {
  const a0 = (fromDeg * Math.PI) / 180;
  const a1 = (toDeg * Math.PI) / 180;
  const large = (((toDeg - fromDeg) % 360) + 360) % 360 > 180 ? 1 : 0;
  return `M${(CX + Math.cos(a0) * radius).toFixed(1)} ${(CY + Math.sin(a0) * radius).toFixed(1)} A${radius} ${radius} 0 ${large} 1 ${(CX + Math.cos(a1) * radius).toFixed(1)} ${(CY + Math.sin(a1) * radius).toFixed(1)}`;
}

function wavePath(amplitude: number, seconds: number, voice: boolean): string {
  let path = "";
  for (let index = 0; index <= 120; index += 1) {
    const theta = (index / 120) * Math.PI * 2;
    const shape = voice ? Math.sin(theta * 7 + seconds * 8) * Math.sin(theta * 3 - seconds * 5) : Math.sin(theta * 9 + seconds * 14);
    const radius = WAVE_R + amplitude * 9 * shape;
    path += `${index ? "L" : "M"}${(CX + Math.cos(theta) * radius).toFixed(1)} ${(CY + Math.sin(theta) * radius).toFixed(1)}`;
  }
  return `${path}Z`;
}

/**
 * The Agent's Core: the capsule inside an instrument ring that answers the person. Each keystroke
 * sends a ripple round the ring, speech turns the ring into a voice wave (driven by the real
 * microphone level when there is one), a light sweeps faster as the Agent pays attention, and the
 * ability callouts light up when the draft would use them. It shows state only: it never reads,
 * sends or decides anything. With reduced motion the ring is drawn once and stays still.
 * `compact` draws the ring alone at 44px for the working rows inside a chat: the sweep runs fast
 * while the Agent works and each new step or streamed word sends a ripple round it.
 */
export function AgentCore({ mode, pulseKey, level, lit = [], callouts = [], compact = false }: { mode: AgentCoreMode; pulseKey: number; level?: number; lit?: readonly AgentCoreAbility[]; callouts?: readonly AgentCoreCallout[]; compact?: boolean }) {
  const wave = useRef<SVGPathElement | null>(null);
  const sweep = useRef<SVGPathElement | null>(null);
  const live = useRef({ mode, level: level ?? 0, amplitude: 0 });
  live.current.mode = mode;
  live.current.level = level ?? 0;
  const firstPulse = useRef(true);
  useEffect(() => {
    if (firstPulse.current) { firstPulse.current = false; return; }
    live.current.amplitude = 1;
  }, [pulseKey]);
  useEffect(() => {
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still || typeof window.requestAnimationFrame !== "function") return;
    let frame = 0;
    let rotation = -90;
    const started = performance.now();
    const draw = (now: number) => {
      const state = live.current;
      const seconds = (now - started) / 1000;
      const voice = state.mode === "hearing";
      state.amplitude *= 0.9;
      const heard = state.level > 0 ? Math.min(1, state.level * 1.6) : (0.55 + 0.45 * Math.sin(seconds * 9)) * (0.6 + 0.4 * Math.sin(seconds * 23));
      const amplitude = voice ? Math.max(heard, state.amplitude) : state.amplitude;
      if (wave.current) {
        wave.current.setAttribute("d", wavePath(amplitude, seconds, voice));
        wave.current.style.opacity = String(Math.min(0.9, 0.1 + amplitude));
      }
      rotation += state.mode === "working" ? 7 : state.mode === "idle" ? 0.25 : 1.2;
      if (sweep.current) sweep.current.setAttribute("d", arcPath(ARC_R, rotation, rotation + (state.mode === "working" ? 70 : 26)));
      frame = window.requestAnimationFrame(draw);
    };
    frame = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const left = callouts.filter((_, index) => index % 2 === 0);
  const right = callouts.filter((_, index) => index % 2 === 1);
  const column = (items: readonly AgentCoreCallout[], side: "left" | "right") => (
    <div className={`agent-core-callouts agent-core-callouts-${side}`}>
      {items.map(item => <div key={item.id} className="agent-core-callout" data-lit={lit.includes(item.id) ? "true" : undefined}>
        <dt>{item.label}</dt>
        <dd className="agent-core-value">{item.value}</dd>
        <dd className="agent-core-note">{item.note}</dd>
      </div>)}
    </div>
  );
  const Ring = compact ? "span" : "div";
  const ring = (
    <Ring className="agent-core-ring" aria-hidden="true">
      <svg viewBox="0 0 320 320" width="320" height="320">
        {TICKS.map((tick, index) => <line key={index} className={tick.major ? "agent-core-tick agent-core-tick-major" : "agent-core-tick"} x1={tick.x1} y1={tick.y1} x2={tick.x2} y2={tick.y2} />)}
        <path className="agent-core-arc agent-core-arc-top" d={arcPath(ARC_R, -150, -30)} />
        <path className="agent-core-arc agent-core-arc-bottom" d={arcPath(ARC_R, 30, 150)} />
        <path className="agent-core-arc agent-core-arc-inner" d={arcPath(98, 200, 340)} />
        <path className="agent-core-arc agent-core-arc-dashed" d={arcPath(98, 20, 160)} />
        <circle className="agent-core-arc agent-core-arc-hub" cx={CX} cy={CY} r="74" />
        <path ref={wave} className="agent-core-wave" d={wavePath(0, 0, false)} />
        <path ref={sweep} className="agent-core-sweep" d={arcPath(ARC_R, -90, -64)} />
        <g className="agent-core-capsule">
          <path className="agent-core-track" d={`M${CX - 54} ${CY} H${CX - 34}`} />
          <path className="agent-core-track" d={`M${CX + 34} ${CY} H${CX + 54}`} />
          <rect className="agent-core-body" x={CX - 33} y={CY - 20} width="66" height="40" rx="20" />
          <rect className="agent-core-light" x={CX - 13} y={CY - 6.5} width="26" height="13" rx="6.5" />
        </g>
      </svg>
      {!compact && <span className="agent-core-state">{AGENT_CORE_LABEL[mode]}</span>}
    </Ring>
  );
  if (compact) return <span className="agent-core agent-core-compact" data-mode={mode}>{ring}</span>;
  return (
    <dl className="agent-core" data-mode={mode} aria-label="What the Agent can reach">
      {column(left, "left")}
      {ring}
      {column(right, "right")}
    </dl>
  );
}
