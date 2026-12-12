/**
 * Deploy calendar over HTTP, shared by the desktop app (/api/desktop/deploy-calendar*) and the cockpit
 * (/api/control/deploy-calendar*). Routes resolve the caller; this file validates and answers.
 */
import "server-only";

import { NextResponse } from "next/server";
import { SITE_URL } from "@/lib/seo";
import { parsePolicyChange } from "./calendarKernel";
import { FEED_PATH } from "./calendarFeed";
import { bookSlot, cancelSlot, changeSlot, freeSlot, handOverSlot, createFeedLink, listFeedLinks, readCalendar, revokeFeedLink, savePolicy, setSlotRule } from "./calendarStore";

export interface CalendarCaller { organizationId: string; userId: string; canManage: boolean }

const noStore = { "Cache-Control": "private, no-store" };
const send = (status: number, body: unknown) => NextResponse.json(body, { status, headers: noStore });
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const obj = (body: unknown) => (body && typeof body === "object" ? body as Record<string, unknown> : {});

export async function calendarResponse(caller: CalendarCaller): Promise<NextResponse> {
  const data = await readCalendar(caller.organizationId, caller.userId).catch(() => null);
  if (!data) return send(503, { ok: false, error: "deploy_calendar_unavailable" });
  return send(200, { ok: true, data: { ...data, canManage: caller.canManage } });
}

export async function bookSlotResponse(caller: CalendarCaller, body: unknown): Promise<NextResponse> {
  const r = await bookSlot({ organizationId: caller.organizationId, userId: caller.userId, body });
  if (!r.ok) return send(r.status, { ok: false, error: r.error });
  return send(201, { ok: true, data: { slot: r.slot, verdict: r.check.verdict, ...(r.series ? { series: { id: r.series.id, every: r.series.every, booked: r.series.slots.length, skipped: r.series.skipped, beyond: r.series.beyond, warned: r.series.warned } } : {}) } });
}

export async function cancelSlotResponse(caller: CalendarCaller, body: unknown): Promise<NextResponse> {
  const b = obj(body);
  if (typeof b.slotId !== "string" || !ID.test(b.slotId)) return send(404, { ok: false, error: "slot_not_found" });
  const r = await cancelSlot({ organizationId: caller.organizationId, userId: caller.userId, canManage: caller.canManage, slotId: b.slotId, series: b.series === true });
  return r.ok ? send(200, { ok: true, data: { cancelled: true, count: r.cancelled } }) : send(r.status, { ok: false, error: r.error });
}

/** { slotId, title?, repositoryFullName?, ref?, note?, startsAt?, endsAt? }: change a booked slot in place. */
export async function changeSlotResponse(caller: CalendarCaller, body: unknown): Promise<NextResponse> {
  const b = obj(body);
  if (typeof b.slotId !== "string" || !ID.test(b.slotId)) return send(404, { ok: false, error: "slot_not_found" });
  const r = await changeSlot({ organizationId: caller.organizationId, userId: caller.userId, canManage: caller.canManage, slotId: b.slotId, body });
  return r.ok ? send(200, { ok: true, data: { slot: r.slot, verdict: r.check?.verdict ?? null, changed: r.changed } }) : send(r.status, { ok: false, error: r.error });
}

/** { slotId, toUserId }: hand a slot to a teammate. */
export async function handOverSlotResponse(caller: CalendarCaller, body: unknown): Promise<NextResponse> {
  const b = obj(body);
  if (typeof b.slotId !== "string" || !ID.test(b.slotId)) return send(404, { ok: false, error: "slot_not_found" });
  if (typeof b.toUserId !== "string" || !ID.test(b.toUserId)) return send(404, { ok: false, error: "slot_person_not_found" });
  const r = await handOverSlot({ organizationId: caller.organizationId, userId: caller.userId, canManage: caller.canManage, slotId: b.slotId, toUserId: b.toUserId });
  return r.ok ? send(200, { ok: true, data: { slot: r.slot } }) : send(r.status, { ok: false, error: r.error });
}

/** { slotId }: end an open slot now. */
export async function freeSlotResponse(caller: CalendarCaller, body: unknown): Promise<NextResponse> {
  const b = obj(body);
  if (typeof b.slotId !== "string" || !ID.test(b.slotId)) return send(404, { ok: false, error: "slot_not_found" });
  const r = await freeSlot({ organizationId: caller.organizationId, userId: caller.userId, canManage: caller.canManage, slotId: b.slotId });
  return r.ok ? send(200, { ok: true, data: { slot: r.slot, freedMinutes: Math.round(r.freedMs / 60_000) } }) : send(r.status, { ok: false, error: r.error });
}

export async function policyResponse(caller: CalendarCaller, body: unknown): Promise<NextResponse> {
  const policy = parsePolicyChange(body);
  if (!policy) return send(400, { ok: false, error: "calendar_policy_invalid" });
  const r = await savePolicy({ organizationId: caller.organizationId, userId: caller.userId, canManage: caller.canManage, policy });
  return r.ok ? send(200, { ok: true, data: { saved: true } }) : send(r.status, { ok: false, error: r.error });
}

/** Owners and admins: { environmentId, required } switches "needs a booked slot" for one environment. */
export async function slotRuleResponse(caller: CalendarCaller, body: unknown): Promise<NextResponse> {
  const b = obj(body);
  if (typeof b.environmentId !== "string" || !ID.test(b.environmentId) || typeof b.required !== "boolean") return send(400, { ok: false, error: "slot_rule_invalid" });
  const r = await setSlotRule({ organizationId: caller.organizationId, userId: caller.userId, canManage: caller.canManage, environmentId: b.environmentId, required: b.required });
  return r.ok ? send(200, { ok: true, data: { required: b.required, changed: r.changed } }) : send(r.status, { ok: false, error: r.error });
}

/** The subscription link, shown once: https for copying, webcal for one-click subscribe. */
export async function createFeedResponse(caller: CalendarCaller): Promise<NextResponse> {
  const r = await createFeedLink({ organizationId: caller.organizationId, userId: caller.userId });
  if (!r.ok) return send(r.status, { ok: false, error: r.error });
  const url = `${SITE_URL}${FEED_PATH}/${r.token}`;
  return send(201, { ok: true, data: { url, webcalUrl: url.replace(/^https?:/, "webcal:") } });
}

export async function revokeFeedResponse(caller: CalendarCaller, body: unknown): Promise<NextResponse> {
  const b = obj(body);
  if (b.feedId !== undefined && (typeof b.feedId !== "string" || !ID.test(b.feedId))) return send(404, { ok: false, error: "feed_not_found" });
  const feedId = b.feedId as string | undefined;
  const r = await revokeFeedLink({ organizationId: caller.organizationId, userId: caller.userId, canManage: caller.canManage, feedId });
  return r.ok ? send(200, { ok: true, data: { revoked: true } }) : send(r.status, { ok: false, error: r.error });
}

export async function feedListResponse(caller: CalendarCaller): Promise<NextResponse> {
  if (!caller.canManage) return send(403, { ok: false, error: "calendar_manage_required" });
  const rows = await listFeedLinks(caller.organizationId).catch(() => null);
  return rows ? send(200, { ok: true, data: { links: rows } }) : send(503, { ok: false, error: "deploy_calendar_unavailable" });
}
