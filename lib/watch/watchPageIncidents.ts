/**
 * V19 Watch status page incidents and email subscribers (pure apart from node:crypto).
 *
 * - An incident is written by a person (never by V19 on its own): a title, an impact, the services it touches
 *   and a timeline of updates, each in one of four states. Resolved is final.
 * - Subscribers follow one page. Nothing is sent until they open the confirm link (double opt-in), and every
 *   email carries a one-click unsubscribe. Tokens are signed and name the page and the address, so a link for
 *   one page never works on another.
 * - The public view and the Atom feed show only what the person wrote, never addresses, reasons or releases.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const INCIDENT_STATES = ["investigating", "identified", "monitoring", "resolved"] as const;
export type IncidentState = (typeof INCIDENT_STATES)[number];
export const INCIDENT_IMPACTS = ["minor", "major"] as const;
export type IncidentImpact = (typeof INCIDENT_IMPACTS)[number];

export const STATE_LABEL: Record<IncidentState, string> = { investigating: "Investigating", identified: "Identified", monitoring: "Monitoring", resolved: "Resolved" };
export const IMPACT_LABEL: Record<IncidentImpact, string> = { minor: "Minor", major: "Major" };

/** At most this many updates on one incident, and open incidents per page. */
export const MAX_UPDATES = 40;
export const MAX_OPEN_PER_PAGE = 10;
/** Resolved incidents shown on the public page and in the feed. */
export const HISTORY_DAYS = 14;
export const MAX_SUBSCRIBERS_PER_PAGE = 5_000;
/** One confirm email per address and page in this window. */
export const CONFIRM_RESEND_MS = 10 * 60 * 1000;

export interface IncidentUpdate { at: string; state: IncidentState; body: string }
export interface IncidentInput { title: string; impact: IncidentImpact; serviceIds: string[]; state: IncidentState; body: string }
export type IncidentInputError = "title_invalid" | "impact_invalid" | "services_invalid" | "state_invalid" | "message_invalid";

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/\r\n/g, "\n").trim();
  // eslint-disable-next-line no-control-regex
  if (!s || s.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s)) return null;
  return s;
};

export function isIncidentState(v: unknown): v is IncidentState { return typeof v === "string" && (INCIDENT_STATES as readonly string[]).includes(v); }

/** A new incident: the page's own services only, one to twenty. */
export function validateIncident(raw: Record<string, unknown>, pageServiceIds: readonly string[]): { ok: true; value: IncidentInput } | { ok: false; error: IncidentInputError } {
  const title = clean(raw.title, 120);
  if (!title || title.includes("\n")) return { ok: false, error: "title_invalid" };
  const impact = raw.impact;
  if (impact !== "minor" && impact !== "major") return { ok: false, error: "impact_invalid" };
  const ids = raw.serviceIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 20 || ids.some((id) => typeof id !== "string" || !pageServiceIds.includes(id)) || new Set(ids).size !== ids.length) return { ok: false, error: "services_invalid" };
  const state = raw.state ?? "investigating";
  if (!isIncidentState(state)) return { ok: false, error: "state_invalid" };
  const body = clean(raw.message, 2_000);
  if (!body) return { ok: false, error: "message_invalid" };
  return { ok: true, value: { title, impact, serviceIds: ids as string[], state, body } };
}

export type UpdateError = "state_invalid" | "message_invalid" | "already_resolved" | "too_many_updates";

/** The next update on an open incident. */
export function validateUpdate(raw: Record<string, unknown>, current: { resolved: boolean; updates: number }): { ok: true; value: { state: IncidentState; body: string } } | { ok: false; error: UpdateError } {
  if (current.resolved) return { ok: false, error: "already_resolved" };
  if (current.updates >= MAX_UPDATES) return { ok: false, error: "too_many_updates" };
  if (!isIncidentState(raw.state)) return { ok: false, error: "state_invalid" };
  const body = clean(raw.message, 2_000);
  if (!body) return { ok: false, error: "message_invalid" };
  return { ok: true, value: { state: raw.state, body } };
}

/** Stored updates, oldest first; anything malformed is left out. */
export function readUpdates(raw: unknown): IncidentUpdate[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((u) => {
    if (!u || typeof u !== "object") return [];
    const o = u as Record<string, unknown>;
    return typeof o.at === "string" && Number.isFinite(Date.parse(o.at)) && isIncidentState(o.state) && typeof o.body === "string" ? [{ at: o.at, state: o.state, body: o.body }] : [];
  });
}

export interface IncidentRow { id: string; title: string; impact: string; state: string; serviceIds: string[]; updates: unknown; startedAt: Date; resolvedAt: Date | null }
export interface PublicIncident { id: string; title: string; impact: IncidentImpact; state: IncidentState; services: string[]; startedAt: string; resolvedAt: string | null; updates: IncidentUpdate[] }

/** Open incidents first (newest first), then ones resolved in the last HISTORY_DAYS. Service ids become names; unknown ones drop. */
export function publicIncidents(rows: readonly IncidentRow[], serviceNames: ReadonlyMap<string, string>, now: Date): { open: PublicIncident[]; past: PublicIncident[] } {
  const since = now.getTime() - HISTORY_DAYS * 86_400_000;
  const shaped = rows.flatMap((r): PublicIncident[] => {
    if (!isIncidentState(r.state) || (r.impact !== "minor" && r.impact !== "major")) return [];
    return [{ id: r.id, title: r.title, impact: r.impact, state: r.state, services: r.serviceIds.flatMap((id) => serviceNames.get(id) ?? []), startedAt: r.startedAt.toISOString(), resolvedAt: r.resolvedAt?.toISOString() ?? null, updates: readUpdates(r.updates) }];
  }).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return { open: shaped.filter((i) => !i.resolvedAt), past: shaped.filter((i) => i.resolvedAt && Date.parse(i.resolvedAt) >= since) };
}

/** A page with an open incident never reads "All systems operational": the worst open impact caps the headline. */
export function headlineWithIncidents<S extends "operational" | "degraded" | "down" | "unknown">(measured: S, open: readonly PublicIncident[]): S | "degraded" | "down" {
  if (open.length === 0) return measured;
  if (open.some((i) => i.impact === "major") && measured !== "down") return "down" as const;
  return measured === "operational" || measured === "unknown" ? "degraded" as const : measured;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** An Atom feed of the page's incidents: one entry per incident, its latest update as the summary. */
export function incidentAtomFeed(input: { title: string; pageUrl: string; incidents: readonly PublicIncident[]; now: Date }): string {
  const updated = input.incidents.reduce((m, i) => { const last = i.updates.at(-1)?.at ?? i.startedAt; return last > m ? last : m; }, input.now.toISOString());
  const entries = input.incidents.map((i) => {
    const last = i.updates.at(-1);
    const body = i.updates.map((u) => `${STATE_LABEL[u.state]} (${u.at.slice(0, 16).replace("T", " ")} UTC): ${u.body}`).reverse().join("\n\n");
    return `  <entry>\n    <id>${xml(`${input.pageUrl}#incident-${i.id}`)}</id>\n    <title>${xml(`${i.title} (${STATE_LABEL[i.state]})`)}</title>\n    <updated>${xml(last?.at ?? i.startedAt)}</updated>\n    <published>${xml(i.startedAt)}</published>\n    <link href="${xml(`${input.pageUrl}#incident-${i.id}`)}"/>\n    <content type="text">${xml(body)}</content>\n  </entry>`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">\n  <id>${xml(input.pageUrl)}</id>\n  <title>${xml(`${input.title} incidents`)}</title>\n  <updated>${xml(updated)}</updated>\n  <link href="${xml(input.pageUrl)}"/>\n  <link rel="self" href="${xml(`${input.pageUrl}/feed.xml`)}"/>\n${entries.join("\n")}${entries.length ? "\n" : ""}</feed>\n`;
}

/** The email for an opened or updated incident. Only what the person wrote, plus the page and unsubscribe links. */
export function incidentEmailText(input: { pageTitle: string; pageUrl: string; incident: { title: string; impact: IncidentImpact; services: string[] }; update: IncidentUpdate; opened: boolean; unsubscribeUrl: string }): { subject: string; text: string } {
  const word = input.update.state === "resolved" ? "Resolved" : input.opened ? "New incident" : `Update: ${STATE_LABEL[input.update.state].toLowerCase()}`;
  return {
    subject: `[${input.pageTitle}] ${word}: ${input.incident.title}`,
    text: [
      `${input.incident.title}`,
      `${IMPACT_LABEL[input.incident.impact]} impact${input.incident.services.length ? ` on ${input.incident.services.join(", ")}` : ""}.`,
      "",
      `${STATE_LABEL[input.update.state]}: ${input.update.body}`,
      "",
      `Follow it on the status page: ${input.pageUrl}`,
      "",
      `You get this because you subscribed to ${input.pageTitle}. Stop these emails: ${input.unsubscribeUrl}`,
    ].join("\n"),
  };
}

export function confirmEmailText(input: { pageTitle: string; confirmUrl: string }): { subject: string; text: string } {
  return {
    subject: `Confirm incident emails from ${input.pageTitle}`,
    text: [`Someone asked to get incident emails from the ${input.pageTitle} status page at this address.`, "", `Confirm: ${input.confirmUrl}`, "", "If it wasn't you, ignore this email and nothing more is sent."].join("\n"),
  };
}

const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[a-z0-9.-]{1,189}\.[a-z]{2,}$/;
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}

export type SubscribeDecision = "send_confirm" | "quiet";
/** Same outward answer either way; only whether a confirm email goes out differs. */
export function decideSubscribe(row: { confirmedAt: Date | null; unsubscribedAt: Date | null; confirmSentAt: Date | null } | null, now: Date): SubscribeDecision {
  if (!row) return "send_confirm";
  if (row.confirmedAt && !row.unsubscribedAt) return "quiet";
  if (row.confirmSentAt && now.getTime() - row.confirmSentAt.getTime() < CONFIRM_RESEND_MS) return "quiet";
  return "send_confirm";
}

type TokenKind = "confirm" | "unsubscribe";
const TTL: Record<TokenKind, number> = { confirm: 7 * 86_400_000, unsubscribe: 10 * 365 * 86_400_000 };
const mac = (secret: string, kind: TokenKind, body: string) => createHmac("sha256", secret).update(`v19-watch-page:${kind}:${body}`).digest("base64url");

export function issuePageToken(secret: string, kind: TokenKind, pageId: string, email: string, now = new Date()): string {
  const body = Buffer.from(JSON.stringify({ p: pageId, e: email, exp: now.getTime() + TTL[kind] }), "utf8").toString("base64url");
  return `${body}.${mac(secret, kind, body)}`;
}

/** The page and address when the token is authentic, unexpired and of this kind. */
export function verifyPageToken(secret: string, kind: TokenKind, token: unknown, now = new Date()): { pageId: string; email: string } | null {
  if (typeof token !== "string" || token.length > 1_000) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const expected = Buffer.from(mac(secret, kind, body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  let p: unknown;
  try { p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  if (typeof o.exp !== "number" || o.exp <= now.getTime() || typeof o.p !== "string" || o.p.length > 64 || typeof o.e !== "string" || !normalizeEmail(o.e)) return null;
  return { pageId: o.p, email: o.e };
}
