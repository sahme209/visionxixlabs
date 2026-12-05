/**
 * Embeddable status badge (pure). A small SVG customers can put in a README, wiki or runbook that
 * shows V19's current overall status and links back to /status. Text is fixed per verdict, so no
 * component detail or incident text is ever rendered into the image.
 */
import type { StatusVerdict } from "./publicStatusBuilder";

const BADGE: Record<StatusVerdict, { text: string; color: string }> = {
  operational: { text: "operational", color: "#2ea44f" },
  degraded: { text: "degraded", color: "#d4a72c" },
  down: { text: "outage", color: "#cf222e" },
  unknown: { text: "unknown", color: "#6e7781" },
};

/** Rough width for 11px Verdana-like text, enough for these fixed labels. */
const textWidth = (s: string) => Math.round(s.length * 6.6 + 10);

export function statusBadgeSvg(verdict: StatusVerdict, label = "V19 status"): string {
  const { text, color } = BADGE[verdict] ?? BADGE.unknown;
  const lw = textWidth(label), rw = textWidth(text), w = lw + rw;
  const title = `${label}: ${text}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${title}">
  <title>${title}</title>
  <linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>
  <clipPath id="r"><rect width="${w}" height="20" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#24292f"/><rect x="${lw}" width="${rw}" height="20" fill="${color}"/><rect width="${w}" height="20" fill="url(#s)"/></g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${lw / 2}" y="14">${label}</text>
    <text x="${lw + rw / 2}" y="14">${text}</text>
  </g>
</svg>
`;
}
