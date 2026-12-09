/**
 * The Agent's aura: the numbers behind the light that rises from behind the message box. Pure, so the
 * drawing in AgentAura.tsx stays a thin loop. The aura shows state only (idle, listening, hearing,
 * working) and leans toward the colours of the abilities a draft would use; it never reads, sends
 * or decides anything.
 */
import type { AgentCoreAbility, AgentCoreMode } from "./agentCoreSignals";

export type AuraColour = readonly [number, number, number];

/** Five lights, cool only: ice, azure, violet, pearl, teal. No warm hue belongs here. */
export const AURA_BASE: readonly AuraColour[] = [[110, 190, 255], [84, 112, 255], [156, 112, 255], [214, 228, 255], [70, 214, 206]];
/** Deeper versions for the light theme, where light cannot be added to a pale page. */
export const AURA_BASE_LIGHT: readonly AuraColour[] = [[56, 132, 230], [58, 84, 220], [124, 84, 226], [120, 150, 220], [30, 160, 160]];

export const AURA_ABILITY: Record<AgentCoreAbility, AuraColour> = {
  tools: [110, 190, 255],
  connectors: [70, 214, 206],
  helpers: [156, 112, 255],
  watching: [84, 112, 255],
};

/** The colour each light drifts toward: its own, or mostly an ability colour while a draft would use one. */
export function auraTargets(lit: readonly AgentCoreAbility[], base: readonly AuraColour[] = AURA_BASE): AuraColour[] {
  if (lit.length === 0) return base.map(colour => colour);
  return base.map((colour, index) => {
    const want = AURA_ABILITY[lit[index % lit.length]];
    return [want[0] * 0.7 + colour[0] * 0.3, want[1] * 0.7 + colour[1] * 0.3, want[2] * 0.7 + colour[2] * 0.3] as const;
  });
}

/**
 * How high the light stands, 0 to 1. `bump` is the fading trace of the last keystroke (1 right after
 * it); `level` is the microphone level when there is one; `seconds` makes working and hearing breathe.
 */
export function auraEnergy(mode: AgentCoreMode, bump: number, level: number, seconds: number): number {
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  // Speaking moves the light three ways: the microphone level when the app has one, a lift for each
  // word that lands in the box (`bump`), and a slow breath so an open microphone is never a still picture.
  if (mode === "hearing") return clamp(Math.max(0.42 + 0.08 * Math.sin(seconds * 2.4) + 0.4 * clamp(bump), level * 1.6));
  if (mode === "working") return clamp(0.55 + 0.15 * Math.sin(seconds * 1.6));
  if (mode === "listening") return clamp(0.35 + 0.5 * clamp(bump));
  return clamp(0.5 * clamp(bump));
}

/** One step of a colour toward its target, so a lean fades in instead of snapping. */
export function auraStep(current: AuraColour, target: AuraColour, rate: number): AuraColour {
  return [current[0] + (target[0] - current[0]) * rate, current[1] + (target[1] - current[1]) * rate, current[2] + (target[2] - current[2]) * rate];
}
