import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { alertTransition, expiryStatus } from "./certificateInventory";
import { probeEndpointCertificate, type ProbeResult } from "./certificateProbe";

const MAX_PER_RUN = 500;
const MAX_PROBES_PER_RUN = 150;
/** Endpoints probed at once (each probe gives up after 10 s). */
export const CERT_PROBE_CONCURRENCY = 10;
/** No new probe batch starts after this long, so the run finishes and announces inside its 300 s limit. */
export const CERT_PROBE_BUDGET_MS = 180_000;

type Probe = (host: string, port: number) => Promise<ProbeResult>;

/**
 * The daily pass: re-read each endpoint certificate (a renewed certificate is picked up without anyone
 * uploading it), then announce each certificate that newly became expiring or expired, once per level.
 */
export async function checkCertificates(now = new Date(), probe: Probe = probeEndpointCertificate, clock: () => number = Date.now): Promise<{ checked: number; probed: number; probeFailures: number; announced: number; errors?: number }> {
  const certs = await prisma.certificate.findMany({
    where: { archivedAt: null },
    orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } },
    take: MAX_PER_RUN,
    select: { id: true, organizationId: true, name: true, source: true, host: true, port: true, environment: true, warnDays: true, fingerprint256: true, notAfter: true, subject: true, alertLevel: true },
  });
  // Probe endpoints a batch at a time: one at a time, 150 dead hosts (10 s each) would outlast the
  // function and every certificate after them would go unchecked and unannounced. Endpoints not
  // probed this run keep their last check time, so they are first in line tomorrow.
  const probes = new Map<string, ProbeResult>();
  const toProbe = certs.filter((c) => c.source === "endpoint" && c.host).slice(0, MAX_PROBES_PER_RUN);
  const started = clock();
  for (let i = 0; i < toProbe.length; i += CERT_PROBE_CONCURRENCY) {
    if (i > 0 && clock() - started > CERT_PROBE_BUDGET_MS) break;
    await Promise.all(toProbe.slice(i, i + CERT_PROBE_CONCURRENCY).map(async (c) => {
      probes.set(c.id, await probe(c.host!, c.port ?? 443).catch((): ProbeResult => ({ ok: false, error: "probe_failed" })));
    }));
  }
  let probeFailures = 0, announced = 0, errors = 0;
  for (const c of certs) {
    // One certificate's bad row or failed write never stops the others from being checked.
    try {
      let notAfter = c.notAfter;
      let alertLevel = c.alertLevel;
      const r = probes.get(c.id);
      if (r?.ok) {
        // A different certificate is now served: record it and start its announcements afresh.
        if (r.facts.fingerprint256 !== c.fingerprint256) alertLevel = "ok";
        notAfter = r.facts.notAfter;
        await prisma.certificate.update({ where: { id: c.id }, data: { ...r.facts, trusted: r.trusted, lastCheckedAt: now, lastError: null, alertLevel } });
      } else if (r) {
        probeFailures++;
        await prisma.certificate.update({ where: { id: c.id }, data: { lastCheckedAt: now, lastError: r.error } });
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
    } catch {
      errors++;
    }
  }
  const result = { checked: certs.length, probed: probes.size, probeFailures, announced };
  return errors ? { ...result, errors } : result;
}
