import { useEffect, useRef } from "react";
import { AURA_BASE, AURA_BASE_LIGHT, auraEnergy, auraStep, auraTargets, type AuraColour } from "../lib/agentAura";
import type { AgentCoreAbility, AgentCoreMode } from "../lib/agentCoreSignals";

/** Drawn at half size and stretched: the aura is soft light, so the browser's smoothing is the blur. */
const SCALE = 0.5;
const FRAME_MS = 1000 / 30;

function paint(ctx: CanvasRenderingContext2D, width: number, height: number, box: { cx: number; top: number; width: number }, seconds: number, energy: number, strength: number, colours: readonly AuraColour[], ripples: readonly number[], light: boolean) {
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.globalCompositeOperation = light ? "source-over" : "lighter";
  const blob = (x: number, y: number, radius: number, colour: AuraColour, alpha: number) => {
    const rgb = `${colour[0] | 0},${colour[1] | 0},${colour[2] | 0}`;
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, `rgba(${rgb},${alpha})`);
    gradient.addColorStop(0.45, `rgba(${rgb},${alpha * 0.38})`);
    gradient.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  };
  // The light is as wide as the message box and low: one wide, shallow rise, not a ball.
  const stretch = Math.max(1.2, (box.width / 760) * 2.6);
  ctx.save();
  ctx.translate(box.cx, box.top + 10);
  ctx.scale(stretch, 1);
  for (let index = 0; index < colours.length; index += 1) {
    const x = Math.sin(seconds * (0.12 + index * 0.03) + index * 1.9) * (120 + 20 * energy);
    const y = -22 - 10 * Math.sin(seconds * 0.3 + index) - 28 * energy;
    blob(x, y, 132 + 12 * Math.sin(seconds * 0.27 + index) + 44 * energy, colours[index], (0.13 + 0.09 * energy) * strength);
  }
  for (const start of ripples) {
    const progress = (seconds - start) / 1.4;
    if (progress < 0 || progress > 1) continue;
    blob(0, -10 - 60 * progress, 90 + 60 * progress, light ? [90, 120, 220] : [225, 238, 255], 0.09 * (1 - progress) * strength);
  }
  ctx.restore();
  // Nothing shines below the top edge of the message box: the light comes from behind it.
  ctx.globalCompositeOperation = "destination-out";
  const fade = ctx.createLinearGradient(0, box.top + 6, 0, box.top + 90);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(1, "rgba(0,0,0,1)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, box.top + 6, width, height);
  ctx.globalCompositeOperation = "source-over";
}

/**
 * The Agent's aura: soft light that rises from behind the message box. It stands a little higher
 * with each keystroke, follows the microphone while the person speaks, breathes while the Agent
 * works, and leans toward the colour of an ability the draft would use. It fills its parent (the
 * chat column) behind everything else and finds the message box by `.agent-composer-box`. It shows
 * state only. With reduced motion it is drawn once per change and stays still.
 */
export function AgentAura({ mode, pulseKey, level = 0, lit = [], strength = 1 }: { mode: AgentCoreMode; pulseKey: number; level?: number; lit?: readonly AgentCoreAbility[]; strength?: number }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const live = useRef({ mode, level, lit, strength, bump: 0, ripples: [] as number[], lastRipple: -1, seconds: 0, redraw: () => {} });
  live.current.mode = mode;
  live.current.level = level;
  live.current.lit = lit;
  live.current.strength = strength;
  const firstPulse = useRef(true);
  useEffect(() => {
    if (firstPulse.current) { firstPulse.current = false; return; }
    const state = live.current;
    state.bump = 1;
    if (state.seconds - state.lastRipple > 0.42) { state.ripples.push(state.seconds); state.lastRipple = state.seconds; }
  }, [pulseKey]);
  const litKey = lit.join(",");
  useEffect(() => { live.current.redraw(); }, [mode, litKey, strength]);
  useEffect(() => {
    const element = canvas.current;
    const host = element?.parentElement;
    if (!element || !host || typeof window.requestAnimationFrame !== "function" || /jsdom/i.test(window.navigator.userAgent)) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try { ctx = element.getContext("2d"); } catch { ctx = null; }
    if (!ctx) return;
    const context = ctx;
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const state = live.current;
    let colours: AuraColour[] = AURA_BASE.map(colour => colour);
    let energy = 0;
    let shownEdge = -1;
    const frameOnce = (seconds: number, settle: boolean) => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      const composer = host.querySelector<HTMLElement>(".agent-composer-box");
      if (!width || !height || !composer) { context.clearRect(0, 0, element.width, element.height); return; }
      const wantWidth = Math.max(1, Math.round(width * SCALE));
      const wantHeight = Math.max(1, Math.round(height * SCALE));
      if (element.width !== wantWidth || element.height !== wantHeight) { element.width = wantWidth; element.height = wantHeight; }
      const hostBox = host.getBoundingClientRect();
      const composerBox = composer.getBoundingClientRect();
      const light = document.documentElement.dataset.theme === "light";
      const targets = auraTargets(state.lit, light ? AURA_BASE_LIGHT : AURA_BASE);
      colours = colours.map((colour, index) => auraStep(colour, targets[index], settle ? 1 : 0.05));
      const want = auraEnergy(state.mode, state.bump, state.level, seconds);
      energy = settle ? want : energy + (want - energy) * 0.1;
      state.ripples = state.ripples.filter(start => seconds - start < 1.4);
      paint(context, width, height, { cx: composerBox.left - hostBox.left + composerBox.width / 2, top: composerBox.top - hostBox.top, width: composerBox.width }, seconds, energy, state.strength * (light ? 1.2 : 1), colours, state.ripples, light);
      const edge = Math.round((0.3 + 0.6 * energy) * 50) / 50;
      if (edge !== shownEdge) { shownEdge = edge; host.style.setProperty("--agent-aura-edge", String(edge)); }
    };
    if (still) {
      state.redraw = () => frameOnce(0, true);
      frameOnce(0, true);
      const onResize = () => frameOnce(0, true);
      window.addEventListener("resize", onResize);
      return () => { window.removeEventListener("resize", onResize); state.redraw = () => {}; host.style.removeProperty("--agent-aura-edge"); };
    }
    let frame = 0;
    let last = 0;
    const loop = (now: number) => {
      frame = window.requestAnimationFrame(loop);
      if (now - last < FRAME_MS - 2) return;
      // One clock that runs a little faster while the Agent works, so the drift never jumps.
      state.seconds += Math.min(0.1, last ? (now - last) / 1000 : 0) * (state.mode === "working" ? 1.8 : 1);
      last = now;
      state.bump *= 0.955;
      // A voice sends its own ripple, so speaking moves the light the way typing does.
      if (state.mode === "hearing" && state.level > 0.2 && state.seconds - state.lastRipple > 0.7) { state.ripples.push(state.seconds); state.lastRipple = state.seconds; }
      frameOnce(state.seconds, false);
    };
    frame = window.requestAnimationFrame(loop);
    return () => { window.cancelAnimationFrame(frame); host.style.removeProperty("--agent-aura-edge"); };
  }, []);
  return <canvas ref={canvas} className="agent-aura" aria-hidden="true" />;
}
