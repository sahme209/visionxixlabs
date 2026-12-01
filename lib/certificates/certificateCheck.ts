import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { alertTransition, expiryStatus } from "./certificateInventory";
import { probeEndpointCertificate, type ProbeResult } from "./certificateProbe";

const MAX_PER_RUN = 500;
const MAX_PROBES_PER_RUN = 150;

type Probe = (host: string, port: number) => Promise<ProbeResult>;

/**
 * The daily pass: re-read each endpoint certificate (a renewed certificate is picked up without anyone
 * uploading it), then announce each certificate that newly became expiring or expired, once per level.
 */
export async function checkCertificates(now = new Date(), probe: Probe = probeEndpointCertificate): Promise<{ checked: number; probed: number; probeFailures: number; announced: number }> {
  const certs = await prisma.certificate.findMany({
    where: { archivedAt: null },
    orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } },
    take: MAX_PER_RUN,
    select: { id: true, organizationId: true, name: true, source: true, host: true, port: true, environment: true, warnDays: true, fingerprint256: true, notAfter: true, subject: true, alertLevel: true },
  });
  let probed = 0, probeFailures = 0, announced = 0;
  for (const c of certs) {
    let notAfter = c.notAfter;
    let alertLevel = c.alertLevel;
    if (c.source === "endpoint" && c.host && probed < MAX_PROBES_PER_RUN) {
      probed++;
      const r = await probe(c.host, c.port ?? 443).catch((): ProbeResult => ({ ok: false, error: "probe_failed" }));
      if (r.ok) {
        // A different certificate is now served: record it and start its announcements afresh.
        if (r.facts.fingerprint256 !== c.fingerprint256) alertLevel = "ok";
        notAfter = r.facts.notAfter;
        await prisma.certificate.update({ where: { id: c.id }, data: { ...r.facts, trusted: r.trusted, lastCheckedAt: now, lastError: null, alertLevel } });
      } else {
        probeFailures++;
        await prisma.certificate.update({ where: { id: c.id }, data: { lastCheckedAt: now, lastError: r.error } });
      }
    } else if (c.source !== "endpoint") {
      await prisma.certificate.update({ where: { id: c.id }, data: { lastCheckedAt: now } });
    }
    const status = expiryStatus(notAfter, now, c.warnDays);
    const t = alertTransition(alertLevel, status.level);
    if (t.level !== alertLevel) await prisma.certificate.update({ where: { id: c.id }, data: { alertLevel: t.level } });
    if (!t.notify) continue;
    announced++;
    const summary = t.notify === "certificate.expired"
      ? `Certificate ${c.name} expired on ${notAfter.toISOString().slice(0, 10)}`
      : `Certificate ${c.name} expires in ${status.daysLeft} day${status.daysLeft === 1 ? "" : "s"} (${notAfter.toISOString().slice(0, 10)})`;
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: c.organizationId, kind: t.notify, subjectKind: "certificate", subjectId: c.name, outcome: t.notify === "certificate.expired" ? "error" : "ok", summary, actorUserId: null, detailJson: { environment: c.environment, notAfter: notAfter.toISOString(), daysLeft: status.daysLeft } }); } catch { /* best-effort */ }
    try { await dispatchWebhookEvent({ organizationId: c.organizationId, eventKind: t.notify, data: { name: c.name, environment: c.environment, subject: c.subject, source: c.source, host: c.host, notAfter: notAfter.toISOString(), daysLeft: status.daysLeft }, fireImmediately: true }); } catch { /* best-effort */ }
  }
  return { checked: certs.length, probed, probeFailures, announced };
}
