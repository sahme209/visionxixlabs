/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client is passed in untyped at this boundary */
import "server-only";

/**
 * Production wiring and shared request handling for scheduled evidence delivery, so the cockpit, the
 * desktop app and the public API behave identically. Packs are signed with V19's published key
 * (audience v19:evidence-delivery, never accepted by a cloud trust policy) and written to the
 * workspace's bucket with the same short-lived federated identity as its object-storage audit stream.
 */
import { prisma } from "@/lib/db";
import { signDeployToken } from "@/lib/credentials/credentialSigner";
import { issuerUrl } from "@/lib/credentials/deployToken";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { putAuditObject } from "@/lib/audit/auditObjectSinkDeliver";
import { validateObjectConfig, type ObjectStreamKind } from "@/lib/audit/auditObjectSink";
import { readRegulatorPack } from "./regulatorPackRead";
import { createEvidenceScheduleService } from "./evidenceScheduleService";
import { EVIDENCE_DELIVERY_FORMAT, EVIDENCE_SIGNATURE_AUDIENCE } from "./evidenceScheduleShared";

export const evidenceSchedules = createEvidenceScheduleService(prisma, {
  readPack: (organizationId, framework, from, to) => readRegulatorPack(organizationId, framework, from, to) as any,
  sign: async ({ organizationId, scheduleId, framework, from, to, digest, now }) => {
    const issuer = issuerUrl();
    const claims = {
      iss: issuer, sub: `org:${organizationId}:evidence-schedule:${scheduleId}`, aud: EVIDENCE_SIGNATURE_AUDIENCE, iat: Math.floor(now.getTime() / 1000),
      format: EVIDENCE_DELIVERY_FORMAT, framework, period: { from: from.toISOString(), to: to.toISOString() }, digest: { algorithm: "sha256", value: digest },
    };
    const jws = await signDeployToken(claims).catch(() => null);
    if (!jws) return null;
    let keyId = "";
    try { keyId = String(JSON.parse(Buffer.from(jws.split(".")[0], "base64url").toString("utf8")).kid ?? ""); } catch { /* left empty */ }
    return { jws, keyId, issuer, jwksUri: `${issuer}/jwks`, audience: EVIDENCE_SIGNATURE_AUDIENCE };
  },
  putObject: async ({ organizationId, stream, key, body, now }) => {
    const v = validateObjectConfig(stream.kind as ObjectStreamKind, stream.config);
    if (!v.ok) return { ok: false, error: "config_invalid" };
    return putAuditObject({ kind: stream.kind as ObjectStreamKind, config: v.config, workspaceId: organizationId, streamName: stream.name, key: key(v.config.prefix), body, contentType: "application/json", now });
  },
  dispatch: (e) => dispatchWebhookEvent({ ...e, eventKind: e.eventKind as any, fireImmediately: true }),
  audit: (e) => appendAuditEvent(prisma as unknown as AuditEventRepo, e as any),
});

export interface EvidenceCaller { organizationId: string; userId: string }
export interface EvidenceHttpOut { status: number; body: unknown; download?: { filename: string; text: string } }
const ok = (data: unknown): EvidenceHttpOut => ({ status: 200, body: { ok: true, data } });
const err = (error: string, status: number): EvidenceHttpOut => ({ status, body: { ok: false, error } });
const out = <T>(r: { ok: true; value: T } | { ok: false; error: string; status: number }) => (r.ok ? ok(r.value) : err(r.error, r.status));
const id = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 64 ? v : null);

/** GET: the schedules, recent deliveries and bucket streams; `deliveryId` for one delivered pack as a file. */
export async function readEvidenceSchedules(organizationId: string, params: URLSearchParams): Promise<EvidenceHttpOut> {
  try {
    const deliveryId = id(params.get("deliveryId"));
    if (deliveryId) {
      const r = await evidenceSchedules.download(organizationId, deliveryId);
      if (!r.ok) return err(r.error, r.status);
      const d = r.value.delivery as { framework: string; from: string; to: string };
      return { ...ok(r.value), download: { filename: `v19-evidence-${d.framework}-${d.from.slice(0, 10)}_${d.to.slice(0, 10)}.json`, text: JSON.stringify(r.value, null, 2) } };
    }
    return ok(await evidenceSchedules.list(organizationId));
  } catch { return err("evidence_schedules_unavailable", 503); }
}

/** POST { action: "create" | "pause" | "resume" | "remove" | "run", ... } (owners and admins). */
export async function writeEvidenceSchedules(c: EvidenceCaller, body: Record<string, unknown> | null): Promise<EvidenceHttpOut> {
  if (!body) return err("invalid_payload", 400);
  try {
    switch (body.action) {
      case "create": return out(await evidenceSchedules.create(c.organizationId, c.userId, body));
      case "pause":
      case "resume": { const s = id(body.scheduleId); return s ? out(await evidenceSchedules.setEnabled(c.organizationId, c.userId, s, body.action === "resume")) : err("invalid_payload", 400); }
      case "remove": { const s = id(body.scheduleId); return s ? out(await evidenceSchedules.remove(c.organizationId, c.userId, s)) : err("invalid_payload", 400); }
      case "run": { const s = id(body.scheduleId); return s ? out(await evidenceSchedules.runNow(c.organizationId, c.userId, s)) : err("invalid_payload", 400); }
      default: return err("invalid_action", 400);
    }
  } catch { return err("evidence_schedules_unavailable", 503); }
}
