import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { founderContext } from "@/lib/founder/founderAccess";
import { saveFounderDoc } from "@/lib/founder/founderDocs";
import { CHANNEL_IDS } from "@/lib/founder/marketing/channels";
import { saveChannelKeys } from "@/lib/founder/marketing/credentials.server";
import { audit, runMarketingAutopilot } from "@/lib/founder/marketing/marketingRun.server";
import { applyFounderAction, MARKETING_DOC, readMarketingState, type FounderAction } from "@/lib/founder/marketing/queue";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });

const id = z.string().regex(/^mp_[a-f0-9-]{6,40}$/);
const channel = z.enum(CHANNEL_IDS);
const schema = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["approve", "skip", "reopen"]), id, expectedVersion: z.number().int().min(0) }).strict(),
  z.object({ kind: z.literal("edit"), id, text: z.string().min(1).max(60_000), title: z.string().max(200).optional(), expectedVersion: z.number().int().min(0) }).strict(),
  z.object({
    kind: z.literal("settings"), expectedVersion: z.number().int().min(0),
    settings: z.object({
      paused: z.boolean().optional(), mode: z.enum(["auto", "review"]).optional(), articleDay: z.number().int().min(0).max(6).optional(),
      days: z.array(z.number().int().min(0).max(6)).max(7).optional(), hour: z.number().int().min(0).max(23).optional(), minute: z.number().int().min(0).max(59).optional(),
      channels: z.partialRecord(channel, z.boolean()).optional(),
    }).strict(),
  }).strict(),
  z.object({ kind: z.literal("keys"), channel, values: z.record(z.string().regex(/^[a-zA-Z]{1,30}$/), z.string().max(2_000)).nullable() }).strict(),
  z.object({ kind: z.literal("run") }).strict(),
]);

/**
 * PUT: the founder's marketing controls. Approve, skip, edit or reopen a queued post, change the
 * schedule, connect or disconnect a channel, or run the autopilot now. Founder only; every change is
 * a new document version and an audit entry. Keys are encrypted and never returned.
 */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const founder = await founderContext();
  if (!founder) return fail("not_found", 404);
  const raw = await request.text();
  if (raw.length > 80_000) return fail("payload_too_large", 413);
  let json: unknown; try { json = JSON.parse(raw); } catch { return fail("invalid_payload", 400); }
  const body = schema.safeParse(json);
  if (!body.success) return fail("invalid_payload", 400);
  const b = body.data;
  try {
    if (b.kind === "run") {
      const report = await runMarketingAutopilot();
      await audit("marketing.run_requested", { report }, founder.email);
      return NextResponse.json({ ok: true, data: { report } }, { headers: noStore });
    }
    if (b.kind === "keys") {
      const r = await saveChannelKeys(b.channel, b.values, founder.email);
      if (r !== "saved") return fail(r, r === "invalid" ? 400 : r === "changed" ? 409 : 503);
      await audit(b.values ? "marketing.channel_connected" : "marketing.channel_disconnected", { channel: b.channel }, founder.email);
      return NextResponse.json({ ok: true, data: { channel: b.channel, connected: b.values !== null } }, { headers: noStore });
    }
    const action = b as unknown as FounderAction & { expectedVersion: number };
    const nowIso = new Date().toISOString();
    let refused = false;
    const saved = await saveFounderDoc(MARKETING_DOC, b.expectedVersion, founder.email, `Marketing: ${b.kind}${"id" in b ? ` ${b.id}` : ""}`, (cur) => {
      const next = applyFounderAction(readMarketingState(cur), action, nowIso);
      if (!next) refused = true;
      return next;
    });
    if (!saved) return refused ? fail("not_allowed", 409, { detail: "That post was already sent or can't be approved with open issues. Edit it first." }) : fail("marketing_changed", 409, { detail: "The queue changed since you opened it. Reload to see the latest." });
    await audit(`marketing.${b.kind === "settings" ? "settings_changed" : `post_${b.kind === "edit" ? "edited" : b.kind === "approve" ? "approved" : b.kind === "skip" ? "skipped" : "reopened"}`}`, { ...("id" in b ? { id: b.id } : { settings: Object.keys(b.settings) }) }, founder.email);
    return NextResponse.json({ ok: true, data: { version: saved.version, state: saved.document } }, { headers: noStore });
  } catch {
    return fail("marketing_unavailable", 503);
  }
}
