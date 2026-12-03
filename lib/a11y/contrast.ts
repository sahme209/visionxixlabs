/**
 * WCAG 2.2 contrast helpers (success criteria 1.4.3 and 1.4.11).
 * Pure functions: no DOM, no I/O. Used by the design-token contrast tests
 * that run in CI for the website, the V19 cockpit and the desktop app.
 */
export type Rgb = readonly [number, number, number];

export function parseColor(value: string): Rgb {
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);
  if (hex) {
    const raw = hex[1].length === 3 ? hex[1].split("").map(c => c + c).join("") : hex[1];
    return [0, 2, 4].map(i => parseInt(raw.slice(i, i + 2), 16)) as unknown as Rgb;
  }
  const triple = /^(?:rgb\()?\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*\)?$/.exec(text);
  if (triple) return [Number(triple[1]), Number(triple[2]), Number(triple[3])];
  throw new Error(`unsupported_color:${value}`);
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(color: string | Rgb): number {
  const [r, g, b] = typeof color === "string" ? parseColor(color) : color;
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(foreground: string | Rgb, background: string | Rgb): number {
  const a = relativeLuminance(foreground), b = relativeLuminance(background);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/** WCAG 2.2 AA thresholds. */
export const AA_NORMAL_TEXT = 4.5;
export const AA_LARGE_TEXT = 3;
export const AA_NON_TEXT = 3;
