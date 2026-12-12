/**
 * Key lifelines: every API key drawn as a line on one true-time rail, from the day it was made to the day
 * it stops working. The part already lived is thin, the part still to come is thick, the last time it was
 * used is a tick on the line, and a key that was rotated turns dotted for the overlap it still has. Keys
 * that stop soonest sit at the top. Beside the rail is the short list of keys that need someone, most
 * urgent first, each with the one next step (rotate or revoke). Pure layout: no I/O and no clock of its
 * own. Drawn by keyLifelinesRender.ts, shared by the cockpit and the desktop app.
 */
import { buildCloseUp, closeUpSpan, type CloseUp, type CloseUpStepInput } from "../closeUp/closeUp";
import { EXPIRY_NOTICE_DAYS, UNUSED_AFTER_DAYS } from "./apiKeyRotation";

/** The fields this picture reads from a key (a subset of the API key list both apps already load). */
export interface KlKey {
  id: string; name: string; prefix: string; scopes: readonly string[]; createdBy?: string | null; env?: string | null;
  createdAt: string; expiresAt: string | null; revokedAt: string | null; rotatedAt?: string | null; lastUsedAt: string | null;
  allowedCidrs?: readonly string[] | null;
  /** Set when the key's recorded calls needed fewer permissions than it holds (lib/security/keyScopeUse.ts). */
  narrow?: { needed: readonly string[]; unused: readonly string[]; days: number } | null;
}

export type KlTone = "none" | "ok" | "wait" | "bad";
export type KlState = "live" | "handed_over" | "expired" | "revoked";

export interface KlRow {
  id: string; name: string; prefix: string; state: KlState; tone: KlTone; y: number;
  x0: number; x1: number; xNow: number | null; xUsed: number | null; xCut: number | null; clippedStart: boolean;
  note: string; detail: string;
}
export interface KlTick { x: number; label: string }
/** `swap`: a rotated key that is still being used, so something still holds the old secret. */
export type KlNeedKind = "rotate" | "swap" | "revoke" | "narrow";
export interface KlNeed { kind: KlNeedKind; keyId: string; tone: KlTone; title: string; detail: string; action: string }

export interface KlScene {
  width: number; height: number; railX0: number; railX1: number; nowX: number;
  ticks: KlTick[]; rows: KlRow[]; hidden: number; needs: KlNeed[];
  live: number; headline: string; sub: string;
}

export const KL_MAX_ROWS = 10;
const ROW_H = 40;
const TOP = 40;
const LABEL_W = 170;
const NOTE_W = 150;
const DAY = 86_400_000;
/** Keys that ended within this many days still show, so a key that just stopped isn't a mystery. */
const RECENT_END_DAYS = 14;
const URGENT_DAYS = 3;

const t = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
function daysWords(ms: number): string {
  const d = Math.max(1, Math.ceil(ms / DAY));
  return `${d} ${plural(d, "day", "days")}`;
}
function ago(ms: number): string {
  const d = Math.floor(ms / DAY);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
}
function day(ms: number, timeZone?: string): string {
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(timeZone ? { timeZone } : {}) });
}

function stateOf(k: KlKey, now: number): KlState {
  if (k.revokedAt) return "revoked";
  const end = t(k.expiresAt);
  if (Number.isFinite(end) && end <= now) return "expired";
  return k.rotatedAt ? "handed_over" : "live";
}

/** Keys that need someone, most urgent first: about to stop (rotate), or rotated but the old secret is
 *  still in use (swap), soonest end first; then nobody uses them (revoke), then they hold permissions their
 *  calls never needed (narrow). */
export function keyNeeds(keys: readonly KlKey[], now: Date, timeZone?: string): KlNeed[] {
  const n = now.getTime();
  const soon: KlNeed[] = []; const idle: KlNeed[] = []; const wide: KlNeed[] = [];
  for (const k of keys) {
    const st = stateOf(k, n);
    if (st === "handed_over") {
      const used = t(k.lastUsedAt); const rotated = t(k.rotatedAt); const end = t(k.expiresAt);
      // Used after it was rotated: something still holds the old secret and breaks when the overlap ends.
      if (Number.isFinite(used) && Number.isFinite(rotated) && used > rotated && Number.isFinite(end)) {
        const left = end - n;
        soon.push({ kind: "swap", keyId: k.id, tone: left <= DAY ? "bad" : "wait", action: "Show the key",
          title: `${k.name} was rotated, but the old secret was used ${ago(n - used)}`,
          detail: `Something still holds the old secret and stops working on ${day(end, timeZone)}, in ${daysWords(left)}. Put the new secret wherever this key is used, then revoke the old one.` });
      }
      continue;
    }
    if (st !== "live") continue;
    const end = t(k.expiresAt);
    const left = end - n;
    if (Number.isFinite(end) && left <= EXPIRY_NOTICE_DAYS * DAY) {
      const used = t(k.lastUsedAt);
      soon.push({ kind: "rotate", keyId: k.id, tone: left <= URGENT_DAYS * DAY ? "bad" : "wait", action: "Rotate it",
        title: `${k.name} stops working in ${daysWords(left)}`,
        detail: `On ${day(end, timeZone)}. ${Number.isFinite(used) ? `Last used ${ago(n - used)}, so something still needs it.` : "Never used; if nothing needs it, let it run out."}` });
      continue;
    }
    const since = Number.isFinite(t(k.lastUsedAt)) ? t(k.lastUsedAt) : t(k.createdAt);
    if (Number.isFinite(since) && n - since >= UNUSED_AFTER_DAYS * DAY) {
      idle.push({ kind: "revoke", keyId: k.id, tone: "wait", action: "Revoke it",
        title: k.lastUsedAt ? `Nobody has used ${k.name} in ${Math.floor((n - since) / DAY)} days` : `${k.name} has never been used`,
        detail: `It still works until ${Number.isFinite(end) ? day(end, timeZone) : "it is revoked"}. An unused key is one more secret that can leak.` });
      continue;
    }
    if (k.narrow && k.narrow.unused.length > 0 && !k.rotatedAt) {
      const u = k.narrow.unused.length;
      wide.push({ kind: "narrow", keyId: k.id, tone: "wait", action: "Narrow it",
        title: `${k.name} holds ${u} ${plural(u, "permission", "permissions")} its calls never needed`,
        detail: `In the last ${k.narrow.days} days its calls needed only ${k.narrow.needed.join(", ")}. Rotating with just those means a leaked key can do less.` });
    }
  }
  soon.sort((a, b) => t(keys.find((k) => k.id === a.keyId)?.expiresAt) - t(keys.find((k) => k.id === b.keyId)?.expiresAt));
  return [...soon, ...idle, ...wide];
}

export interface KlInput { keys: readonly KlKey[]; now: Date; width: number; timeZone?: string }

export function buildKeyLifelines(input: KlInput): KlScene {
  const now = input.now.getTime();
  const width = Math.max(560, Math.round(input.width));
  const shown = input.keys
    .map((k) => ({ k, state: stateOf(k, now), end: t(k.expiresAt), cut: t(k.revokedAt), start: t(k.createdAt) }))
    .filter((r) => Number.isFinite(r.start) && (r.state === "live" || r.state === "handed_over" || Math.min(Number.isFinite(r.cut) ? r.cut : Infinity, Number.isFinite(r.end) ? r.end : Infinity) >= now - RECENT_END_DAYS * DAY))
    // Live keys first, the one that stops soonest at the top; then keys that already ended, newest first.
    .sort((a, b) => {
      const ea = a.state === "live" || a.state === "handed_over" ? 0 : 1; const eb = b.state === "live" || b.state === "handed_over" ? 0 : 1;
      if (ea !== eb) return ea - eb;
      if (ea === 0) return (Number.isFinite(a.end) ? a.end : Infinity) - (Number.isFinite(b.end) ? b.end : Infinity) || a.k.name.localeCompare(b.k.name);
      return Math.max(b.end || 0, b.cut || 0) - Math.max(a.end || 0, a.cut || 0);
    });
  const rowsIn = shown.slice(0, KL_MAX_ROWS);
  const earliest = Math.min(now - 30 * DAY, ...rowsIn.map((r) => r.start));
  const from = Math.max(now - 120 * DAY, earliest - 2 * DAY);
  const latest = Math.max(now + 30 * DAY, ...rowsIn.map((r) => (Number.isFinite(r.end) ? r.end : now)));
  const to = Math.min(now + 120 * DAY, latest + 2 * DAY);
  const railX0 = LABEL_W; const railX1 = width - NOTE_W;
  const tx = (v: number) => railX0 + ((Math.min(Math.max(v, from), to) - from) / (to - from)) * (railX1 - railX0);

  const ticks: KlTick[] = [];
  const stepDays = (to - from) / DAY > 150 ? 30 : (to - from) / DAY > 70 ? 14 : 7;
  for (let v = now - Math.floor((now - from) / (stepDays * DAY)) * stepDays * DAY; v <= to; v += stepDays * DAY) {
    if (v >= from && Math.abs(tx(v) - tx(now)) > 34) ticks.push({ x: tx(v), label: day(v, input.timeZone) });
  }

  const rows: KlRow[] = rowsIn.map((r, i) => {
    const { k, state } = r;
    const y = TOP + i * ROW_H + ROW_H / 2;
    const end = Number.isFinite(r.end) ? r.end : to;
    const used = t(k.lastUsedAt);
    const base = { id: k.id, name: k.name, prefix: k.prefix, state, y, x0: tx(r.start), x1: tx(end), clippedStart: r.start < from, xUsed: Number.isFinite(used) ? tx(used) : null };
    const scopes = k.scopes.length ? k.scopes.join(", ") : "no permissions";
    if (state === "revoked") return { ...base, tone: "none", xNow: null, xCut: tx(r.cut), note: `Revoked ${day(r.cut, input.timeZone)}`, detail: `Revoked before it ran out. ${scopes}` };
    if (state === "expired") return { ...base, tone: "none", xNow: null, xCut: null, note: `Ran out ${day(end, input.timeZone)}`, detail: `Stopped working on its own. ${scopes}` };
    const left = end - now;
    if (state === "handed_over") return { ...base, tone: "none", xNow: tx(now), xCut: null, note: `Old key, ${daysWords(left)} left`, detail: `Rotated; the replacement is live and this one stops ${day(end, input.timeZone)}. ${scopes}` };
    const tone: KlTone = left <= URGENT_DAYS * DAY ? "bad" : left <= EXPIRY_NOTICE_DAYS * DAY ? "wait" : "ok";
    return { ...base, tone, xNow: tx(now), xCut: null, note: `${daysWords(left)} left`, detail: `Works until ${day(end, input.timeZone)}${Number.isFinite(used) ? `, last used ${ago(now - used)}` : ", never used"}. ${scopes}` };
  });

  const needs = keyNeeds(input.keys, input.now, input.timeZone);
  // A rotated key still works until its overlap ends, so it counts as working.
  const live = input.keys.filter((k) => { const st = stateOf(k, now); return st === "live" || st === "handed_over"; }).length;
  const soonest = needs.find((n) => n.kind === "rotate" || n.kind === "swap");
  const headline = live === 0 ? "No API keys are working right now" : `${live} API ${plural(live, "key works", "keys work")} right now`;
  const sub = needs.length === 0
    ? (live === 0 ? "Make one for a CI pipeline or a coding agent below." : "Every key is in use and none stops within two weeks. Nothing needs you.")
    : soonest ? `${soonest.title}. ${needs.length === 1 ? "That's the only thing that needs you." : `${needs.length} things need you, most urgent first.`}`
      : needs.every((x) => x.kind === "narrow") ? `${needs.length} ${plural(needs.length, "key holds", "keys hold")} more than ${plural(needs.length, "it uses", "they use")}.`
      : needs.every((x) => x.kind === "revoke") ? `${needs.length} ${plural(needs.length, "key nobody uses", "keys nobody uses")} can go.`
      : `${needs.length} ${plural(needs.length, "key needs", "keys need")} a look, most urgent first.`;
  const height = TOP + Math.max(1, rows.length) * ROW_H + 12;
  return { width, height, railX0, railX1, nowX: tx(now), ticks, rows, hidden: shown.length - rowsIn.length, needs, live, headline, sub };
}

/** The close-up of one key: made, last used, rotated, revoked or run out, to the second, and when it stops. */
export function klCloseUp(keys: readonly KlKey[], id: string, now: Date, timeZone?: string): CloseUp | null {
  const k = keys.find((x) => x.id === id);
  if (!k) return null;
  const n = now.getTime();
  const state = stateOf(k, n);
  const steps: CloseUpStepInput[] = [{ at: k.createdAt, label: "Key made", by: k.createdBy ?? undefined }];
  if (k.lastUsedAt) steps.push({ at: k.lastUsedAt, label: "Last used", tone: "ok" });
  else steps.push({ label: "Never used", note: "Nothing has called V19 with this key yet.", tone: "none" });
  if (k.rotatedAt) steps.push({ at: k.rotatedAt, label: "Rotated; a replacement took over", note: "This key keeps working only for the overlap chosen." });
  if (state === "revoked") steps.push({ at: k.revokedAt, label: "Revoked", tone: "bad" });
  else if (state === "expired") steps.push({ at: k.expiresAt, label: "Ran out", by: "V19, by itself" });
  else if (k.expiresAt) steps.push({ at: k.expiresAt, label: "Stops working", by: "V19, by itself", planned: true, tone: n + URGENT_DAYS * DAY >= t(k.expiresAt) ? "bad" : "none" });
  const end = t(k.expiresAt);
  return buildCloseUp({
    id: k.id, kicker: "One API key", title: `${k.name} · ${k.prefix}…`, steps, now, timeZone,
    tone: state === "live" ? (Number.isFinite(end) && end - n <= URGENT_DAYS * DAY ? "bad" : Number.isFinite(end) && end - n <= EXPIRY_NOTICE_DAYS * DAY ? "wait" : "ok") : "none",
    facts: [
      (state === "live" || state === "handed_over") && Number.isFinite(end) && { label: "Left", value: closeUpSpan(end - n) },
      { label: "Can", value: k.scopes.length ? k.scopes.join(", ") : "nothing" },
      { label: "From", value: k.allowedCidrs && k.allowedCidrs.length ? k.allowedCidrs.join(", ") : "any address" },
      !!k.env && { label: "Kind", value: k.env === "test" ? "test key" : "live key" },
      { label: "Record", value: k.id, mono: true },
    ],
  });
}
