/**
 * Deployment status badges (pure). A badge shows what is deployed to one environment of one repository
 * ("production | v2.4.0", "staging | 3f2a9c1 failed") as a small SVG for a README, wiki or status page.
 * Badges are opt-in per repository and environment, addressed by an unguessable token, and show only the
 * label, version and result: never the workspace, who deployed, or anything else.
 */

export const BADGE_TOKEN = /^[A-Za-z0-9_-]{32,64}$/;
export const MAX_LABEL = 40;
export const MAX_BADGES = 200;

export interface BadgeDeployment {
  status: string;
  conclusion: string | null;
  sourceRef: string | null;
  sourceKind: string | null;
  sourceCommitSha: string | null;
}

export interface BadgeView { label: string; message: string; color: string }

const GREY = "#6b7280", GREEN = "#16a34a", RED = "#dc2626", BLUE = "#2563eb", AMBER = "#d97706";

/** What a badge says: the version (tag, else short commit) and how its latest deployment went. */
export function badgeView(label: string, latest: BadgeDeployment | null): BadgeView {
  if (!latest) return { label, message: "not deployed", color: GREY };
  const version = latest.sourceKind === "tag" && latest.sourceRef
    ? latest.sourceRef
    : latest.sourceCommitSha ? latest.sourceCommitSha.slice(0, 7) : latest.sourceRef ?? "unknown";
  if (latest.status !== "completed") {
    if (latest.status === "tracking_unavailable") return { label, message: `${version} unknown`, color: GREY };
    return { label, message: `${version} deploying`, color: BLUE };
  }
  if (latest.conclusion === "success") return { label, message: version, color: GREEN };
  if (latest.conclusion === "cancelled") return { label, message: `${version} cancelled`, color: AMBER };
  return { label, message: `${version} failed`, color: RED };
}

export function notFoundBadge(): BadgeView {
  return { label: "V19", message: "badge not found", color: GREY };
}

/** Letters, digits, spaces and . _ : / - ( ) only, trimmed to 40 characters. */
export function validLabel(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const label = input.trim();
  return label.length >= 1 && label.length <= MAX_LABEL && /^[A-Za-z0-9 ._:/()-]+$/.test(label) ? label : null;
}

const escapeXml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Approximate rendered width of 11px Verdana: narrow and wide glyphs differ enough to matter. */
function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += /[ilj.,:;|!'()\[\]]/.test(ch) ? 3.5 : /[mwMW@]/.test(ch) ? 10 : /[A-Z0-9]/.test(ch) ? 7.5 : 6.5;
  return Math.ceil(w);
}

/** A flat two-part badge, the shape READMEs already use for build status. */
export function renderBadgeSvg(view: BadgeView): string {
  const label = escapeXml(clip(view.label, MAX_LABEL));
  const message = escapeXml(clip(view.message, 60));
  const color = /^#[0-9a-f]{6}$/i.test(view.color) ? view.color : GREY;
  const lw = textWidth(clip(view.label, MAX_LABEL)) + 12;
  const mw = textWidth(clip(view.message, 60)) + 12;
  const w = lw + mw;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${label}: ${message}">`
    + `<title>${label}: ${message}</title>`
    + `<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>`
    + `<clipPath id="r"><rect width="${w}" height="20" rx="3" fill="#fff"/></clipPath>`
    + `<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#374151"/><rect x="${lw}" width="${mw}" height="20" fill="${color}"/><rect width="${w}" height="20" fill="url(#s)"/></g>`
    + `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">`
    + `<text x="${lw / 2}" y="14">${label}</text><text x="${lw + mw / 2}" y="14">${message}</text></g></svg>`;
}
