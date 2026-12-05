/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client is passed in untyped at this boundary */
import "server-only";

/**
 * Production wiring and shared request handling for audit retention and legal holds, so the cockpit,
 * the desktop app and the public API behave identically. Callers authenticate; the service checks the
 * person's membership role for every change.
 */
import { prisma } from "@/lib/db";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { createAuditRetentionService } from "./retentionService";

const signingKey = () => { const k = process.env.AUDIT_SIGNING_KEY?.trim(); return k && k.length >= 32 ? k : null; };

export const auditRetention = createAuditRetentionService(prisma, {
  signingKey,
  dispatch: (e) => dispatchWebhookEvent({ ...e, eventKind: e.eventKind as any, fireImmediately: true }),
  audit: (e) => appendAuditEvent(prisma as unknown as AuditEventRepo, e as any),
});

export interface RetentionCaller { organizationId: string; userId: string }
export interface RetentionHttpOut { status: number; body: unknown }

const ok = (data: unknown): RetentionHttpOut => ({ status: 200, body: { ok: true, data } });
const err = (error: string, status: number): RetentionHttpOut => ({ status, body: { ok: false, error } });

export async function readRetention(organizationId: string): Promise<RetentionHttpOut> {
  try { return ok(await auditRetention.view(organizationId)); } catch { return err("audit_retention_unavailable", 503); }
}

/** POST body: { action: "policy", retentionDays, requireStreamed } | { action: "hold", name, reason, matter?, fromDate?, toDate? } | { action: "release", holdId, note }. */
export async function writeRetention(c: RetentionCaller, body: Record<string, unknown> | null): Promise<RetentionHttpOut> {
  if (!body) return err("invalid_payload", 400);
  try {
    switch (body.action) {
      case "policy": {
        const r = await auditRetention.setPolicy(c.organizationId, c.userId, { retentionDays: body.retentionDays === undefined ? null : body.retentionDays, requireStreamed: body.requireStreamed });
        return r.ok ? ok(r.value) : err(r.error, r.status);
      }
      case "hold": {
        const r = await auditRetention.placeHold(c.organizationId, c.userId, body);
        return r.ok ? ok(r.value) : err(r.error, r.status);
      }
      case "release": {
        if (typeof body.holdId !== "string" || !body.holdId || body.holdId.length > 64) return err("invalid_payload", 400);
        const r = await auditRetention.releaseHold(c.organizationId, c.userId, body.holdId, body.note);
        return r.ok ? ok(r.value) : err(r.error, r.status);
      }
      default: return err("invalid_action", 400);
    }
  } catch { return err("audit_retention_unavailable", 503); }
}
