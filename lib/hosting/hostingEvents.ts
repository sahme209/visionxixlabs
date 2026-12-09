/**
 * V19 Hosting custom events: things an app's own page counts with `v19.track(name, props)` (a sign-up, a checkout,
 * a button press), shown in the Analytics tab beside page views. Like Vercel Web Analytics custom events.
 * Pure; safe in the browser.
 *
 * Rules:
 * - A name is 1–64 characters of letters, numbers, spaces and _ . : / -. Anything else drops the event.
 * - At most 8 properties. A key is a letter then letters, digits or _ (up to 40). A value is a string (trimmed, up to
 *   100 characters), a finite number or true/false. Other keys and values are dropped, never stored.
 * - Personal data is dropped, not stored: values that look like an email address, a long run of digits (phone or
 *   card numbers), a credential, or keys named like one (password, token, secret …).
 * - The page path is grouped the same way as Speed Insights (no query, ids as ":id").
 * - Nothing about the visitor is kept: no IP, cookie, user agent or id.
 */
import { normalizePath, type Device } from "@/lib/hosting/hostingVitals";
import { looksSecret } from "@/lib/hosting/hostingEnvPaste";

export const MAX_EVENT_BYTES = 2048;
export const MAX_PROPS = 8;
export const EVENTS_RETENTION_MS = 30 * 86_400_000;
export const MAX_EVENTS_SHOWN = 20;
const NAME_RE = /^[\p{L}\p{N} _.:/-]{1,64}$/u;
const KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const LONG_DIGITS_RE = /\d[\d -]{7,}\d/;

export type PropValue = string | number | boolean;
export interface EventBeacon { appId: string; path: string; device: Device; name: string; props: Record<string, PropValue>; dropped: number }

/** Why a property was left out, or null when it is kept. */
export function propProblem(key: string, value: unknown): "key" | "value" | "personal" | null {
  if (!KEY_RE.test(key)) return "key";
  if (looksSecret(key.toUpperCase(), "")) return "personal";
  if (typeof value === "boolean") return null;
  if (typeof value === "number") return Number.isFinite(value) ? null : "value";
  if (typeof value !== "string") return "value";
  const v = value.trim();
  if (!v || v.length > 100) return "value";
  if (EMAIL_RE.test(v) || LONG_DIGITS_RE.test(v) || looksSecret("", v)) return "personal";
  return null;
}

/** Reads what the script sends: {"a":appId,"p":path,"d":"m"|"d","e":name,"x":{...}}. Null when unusable. */
export function parseEventBeacon(text: string): EventBeacon | null {
  if (text.length > MAX_EVENT_BYTES) return null;
  let body: unknown;
  try { body = JSON.parse(text); } catch { return null; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as { a?: unknown; p?: unknown; d?: unknown; e?: unknown; x?: unknown };
  if (typeof b.a !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(b.a)) return null;
  const path = normalizePath(b.p);
  if (!path || typeof b.e !== "string") return null;
  const name = b.e.trim().replace(/\s+/g, " ");
  if (!NAME_RE.test(name)) return null;
  const props: Record<string, PropValue> = {};
  let dropped = 0;
  if (b.x && typeof b.x === "object" && !Array.isArray(b.x)) {
    for (const [key, value] of Object.entries(b.x as Record<string, unknown>)) {
      if (Object.keys(props).length >= MAX_PROPS || propProblem(key, value)) { dropped++; continue; }
      props[key] = typeof value === "string" ? value.trim() : (value as number | boolean);
    }
  }
  return { appId: b.a, path, device: b.d === "m" ? "mobile" : "desktop", name, props, dropped };
}

export interface Counted { name: string; count: number }
export interface EventRow { name: string; path: string; props: unknown }
export interface EventSummary {
  name: string;
  count: number;
  /** Percent change against the same length of time before; null when there was nothing before. */
  change: number | null;
  pages: Counted[];
  properties: Array<{ key: string; values: Counted[]; other: number }>;
}
export interface EventsSummary { total: number; names: number; events: EventSummary[]; headline: string }

function top(map: Map<string, number>, n: number): Counted[] {
  return [...map.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, n);
}

const valueText = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null);

/**
 * Events grouped by name, most counted first (at most 20), each with its change against the period before, the pages
 * it happened on and, per property, the 5 most common values (the rest counted as "other").
 */
export function summarizeEvents(rows: EventRow[], previous: Counted[]): EventsSummary {
  const byName = new Map<string, EventRow[]>();
  for (const r of rows) { const list = byName.get(r.name); if (list) list.push(r); else byName.set(r.name, [r]); }
  const before = new Map(previous.map((p) => [p.name, p.count]));
  const events: EventSummary[] = [...byName.entries()].map(([name, list]) => {
    const pages = new Map<string, number>();
    const props = new Map<string, Map<string, number>>();
    for (const r of list) {
      pages.set(r.path, (pages.get(r.path) ?? 0) + 1);
      if (r.props && typeof r.props === "object" && !Array.isArray(r.props)) {
        for (const [k, v] of Object.entries(r.props as Record<string, unknown>)) {
          const text = valueText(v);
          if (text === null) continue;
          const m = props.get(k) ?? new Map<string, number>();
          m.set(text, (m.get(text) ?? 0) + 1);
          props.set(k, m);
        }
      }
    }
    const prev = before.get(name) ?? 0;
    return {
      name,
      count: list.length,
      change: prev ? Math.round(((list.length - prev) / prev) * 100) : null,
      pages: top(pages, 5),
      properties: [...props.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([key, m]) => {
        const values = top(m, 5);
        const all = [...m.values()].reduce((a, c) => a + c, 0);
        return { key, values, other: all - values.reduce((a, c) => a + c.count, 0) };
      }),
    };
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const total = rows.length;
  const shown = events.slice(0, MAX_EVENTS_SHOWN);
  let headline: string;
  if (!total) headline = "No custom events yet. Call v19.track() from the app's pages to count what visitors do.";
  else {
    const first = shown[0]!;
    headline = `${total.toLocaleString("en-US")} ${total === 1 ? "event" : "events"} across ${events.length} ${events.length === 1 ? "name" : "names"}. Most counted: ${first.name} (${first.count.toLocaleString("en-US")}).`;
  }
  return { total, names: events.length, events: shown, headline };
}

/** An example call a person copies into the app's code. */
export function trackExample(): string {
  return `window.v19?.track("Signup", { plan: "pro" })`;
}
