/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client (or a test double) is passed in untyped at this boundary */
/**
 * Scheduled evidence delivery service. Composes the pure helpers in evidenceScheduleShared.ts with a
 * database client, the regulator pack reader, V19's signer and the object-storage writer.
 *
 * Owners and admins (membership role) create, pause, remove and run schedules. Anyone who can read
 * audit evidence can list them and download delivered packs. Due schedules run from the hourly job:
 * each one is claimed by moving nextRunAt first, so two runs never deliver the same period twice.
 */
import {
  checkScheduleInput, evidenceObjectKey, nextRunAt, periodLabel, previousPeriod, MAX_EVIDENCE_SCHEDULES, EVIDENCE_DELIVERY_FORMAT,
  type EvidenceCadence, type EvidenceDeliveryView, type EvidenceFramework, type EvidenceScheduleView,
} from "./evidenceScheduleShared";

type Db = any;
type Fail = { ok: false; error: string; status: number };
type Ok<T> = { ok: true; value: T };
const fail = (error: string, status: number): Fail => ({ ok: false, error, status });
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const OBJECT_KINDS = new Set(["s3", "azure_blob", "gcs"]);
const DUE_PER_RUN = 25;

export interface EvidencePack { digest: string; [k: string]: unknown }
export interface EvidenceDeps {
  readPack: (organizationId: string, framework: EvidenceFramework, from: Date, to: Date) => Promise<EvidencePack>;
  /** Signs the pack digest (RS256 JWS); null when the signer isn't configured. */
  sign: (input: { organizationId: string; scheduleId: string; framework: string; from: Date; to: Date; digest: string; now: Date }) => Promise<{ jws: string; keyId: string; issuer: string; jwksUri: string; audience: string } | null>;
  /** Writes the delivery file to the stream's bucket. */
  putObject: (input: { organizationId: string; stream: { name: string; kind: string; config: unknown }; key: (prefix: string | undefined) => string; body: string; now: Date }) => Promise<{ ok: true; key: string } | { ok: false; error: string }>;
  dispatch: (e: { organizationId: string; eventKind: string; data: Record<string, unknown> }) => Promise<unknown>;
  audit: (e: { organizationId: string; kind: string; subjectKind: string; subjectId: string; summary: string; actorUserId?: string | null; outcome?: string; detailJson?: unknown }) => Promise<unknown>;
  clock?: () => Date;
}

function scheduleView(s: any): EvidenceScheduleView {
  return { id: s.id, name: s.name, framework: s.framework, cadence: s.cadence, destinationStream: s.destinationStream ?? null, enabled: s.enabled, nextRunAt: iso(s.nextRunAt)!, lastRunAt: iso(s.lastRunAt), lastStatus: s.lastStatus ?? null, lastError: s.lastError ?? null, createdByUserId: s.createdByUserId, createdAt: iso(s.createdAt)! };
}
function deliveryView(d: any, cadence?: EvidenceCadence): EvidenceDeliveryView {
  return { id: d.id, scheduleId: d.scheduleId, scheduleName: d.scheduleName, framework: d.framework, period: cadence ? periodLabel(cadence, d.periodFrom) : `${iso(d.periodFrom)!.slice(0, 10)} to ${iso(d.periodTo)!.slice(0, 10)}`, from: iso(d.periodFrom)!, to: iso(d.periodTo)!, digest: d.digest ?? null, signed: !!d.signature, status: d.status, objectKey: d.objectKey ?? null, error: d.error ?? null, trigger: d.trigger === "manual" ? "manual" : "schedule", createdAt: iso(d.createdAt)! };
}

const DELIVERY_SELECT = { id: true, scheduleId: true, scheduleName: true, framework: true, periodFrom: true, periodTo: true, digest: true, signature: true, status: true, objectKey: true, error: true, trigger: true, createdAt: true } as const;

export function createEvidenceScheduleService(db: Db, deps: EvidenceDeps) {
  const now = () => deps.clock?.() ?? new Date();

  async function isAdmin(organizationId: string, userId: string): Promise<boolean> {
    const m = await db.orgMembership.findUnique({ where: { userId_organizationId: { userId, organizationId } }, select: { role: true, acceptedAt: true } });
    return !!m?.acceptedAt && (m.role === "owner" || m.role === "admin");
  }

  async function objectStream(organizationId: string, name: string) {
    const s = await db.auditStream.findUnique({ where: { organizationId_name: { organizationId, name } }, select: { name: true, kind: true, config: true, enabled: true } });
    return s && OBJECT_KINDS.has(s.kind) ? s : null;
  }

  async function list(organizationId: string): Promise<{ schedules: EvidenceScheduleView[]; deliveries: EvidenceDeliveryView[]; destinations: string[] }> {
    const [schedules, deliveries, streams] = await Promise.all([
      db.evidenceSchedule.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: MAX_EVIDENCE_SCHEDULES }),
      db.evidenceDelivery.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 50, select: DELIVERY_SELECT }),
      db.auditStream.findMany({ where: { organizationId, kind: { in: [...OBJECT_KINDS] } }, select: { name: true }, orderBy: { name: "asc" } }),
    ]);
    const cadence = new Map<string, EvidenceCadence>(schedules.map((s: any) => [s.id, s.cadence]));
    return { schedules: schedules.map(scheduleView), deliveries: deliveries.map((d: any) => deliveryView(d, cadence.get(d.scheduleId))), destinations: streams.map((s: any) => s.name) };
  }

  async function create(organizationId: string, userId: string, input: Record<string, unknown>): Promise<Ok<EvidenceScheduleView> | Fail> {
    if (!(await isAdmin(organizationId, userId))) return fail("workspace_admin_required", 403);
    const c = checkScheduleInput(input);
    if (!c.ok) return fail(c.error, 400);
    if (c.value.destinationStream && !(await objectStream(organizationId, c.value.destinationStream))) return fail("destination_not_object_stream", 400);
    if ((await db.evidenceSchedule.count({ where: { organizationId } })) >= MAX_EVIDENCE_SCHEDULES) return fail("schedule_limit_reached", 409);
    let row: any;
    try {
      row = await db.evidenceSchedule.create({ data: { organizationId, createdByUserId: userId, ...c.value, nextRunAt: nextRunAt(c.value.cadence, now()) } });
    } catch { return fail("schedule_name_taken", 409); }
    await deps.audit({ organizationId, kind: "evidence.schedule_created", subjectKind: "evidence_schedule", subjectId: row.id, actorUserId: userId, summary: `Evidence schedule "${row.name}" created: ${row.framework} ${row.cadence}${row.destinationStream ? ` to stream ${row.destinationStream}` : ""}`, detailJson: { framework: row.framework, cadence: row.cadence, destinationStream: row.destinationStream } }).catch(() => false);
    return { ok: true, value: scheduleView(row) };
  }

  async function setEnabled(organizationId: string, userId: string, id: string, enabled: boolean): Promise<Ok<EvidenceScheduleView> | Fail> {
    if (!(await isAdmin(organizationId, userId))) return fail("workspace_admin_required", 403);
    const s = await db.evidenceSchedule.findFirst({ where: { id, organizationId } });
    if (!s) return fail("schedule_not_found", 404);
    // Resuming never back-fills missed periods silently: the next run is the next period boundary.
    const row = await db.evidenceSchedule.update({ where: { id }, data: { enabled, ...(enabled && !s.enabled ? { nextRunAt: nextRunAt(s.cadence, now()) } : {}) } });
    await deps.audit({ organizationId, kind: enabled ? "evidence.schedule_resumed" : "evidence.schedule_paused", subjectKind: "evidence_schedule", subjectId: id, actorUserId: userId, summary: `Evidence schedule "${s.name}" ${enabled ? "resumed" : "paused"}` }).catch(() => false);
    return { ok: true, value: scheduleView(row) };
  }

  async function remove(organizationId: string, userId: string, id: string): Promise<Ok<{ removed: true }> | Fail> {
    if (!(await isAdmin(organizationId, userId))) return fail("workspace_admin_required", 403);
    const s = await db.evidenceSchedule.findFirst({ where: { id, organizationId } });
    if (!s) return fail("schedule_not_found", 404);
    await db.evidenceSchedule.delete({ where: { id } });
    // Delivered packs stay downloadable: they are evidence already handed over.
    await deps.audit({ organizationId, kind: "evidence.schedule_removed", subjectKind: "evidence_schedule", subjectId: id, actorUserId: userId, summary: `Evidence schedule "${s.name}" removed; its delivered packs are kept` }).catch(() => false);
    return { ok: true, value: { removed: true } };
  }

  /** Builds, signs, stores and (when configured) uploads the pack for one period. Never throws. */
  async function deliver(s: any, period: { from: Date; to: Date }, trigger: "schedule" | "manual", actorUserId: string | null): Promise<EvidenceDeliveryView> {
    const at = now();
    let pack: EvidencePack | null = null;
    try { pack = await deps.readPack(s.organizationId, s.framework, period.from, period.to); } catch { pack = null; }
    let status: "delivered" | "stored" | "failed" = "failed", error: string | null = null, objectKey: string | null = null, signature: Awaited<ReturnType<EvidenceDeps["sign"]>> = null;
    if (!pack) error = "pack_unavailable";
    else {
      signature = await deps.sign({ organizationId: s.organizationId, scheduleId: s.id, framework: s.framework, from: period.from, to: period.to, digest: pack.digest, now: at }).catch(() => null);
      status = "stored";
      if (s.destinationStream) {
        const stream = await objectStream(s.organizationId, s.destinationStream);
        if (!stream || !stream.enabled) error = "stream_missing";
        else {
          const body = JSON.stringify({ format: EVIDENCE_DELIVERY_FORMAT, schedule: { id: s.id, name: s.name, framework: s.framework, cadence: s.cadence }, period: { from: iso(period.from), to: iso(period.to) }, pack, signature }, null, 2);
          const put = await deps.putObject({ organizationId: s.organizationId, stream, key: (prefix) => evidenceObjectKey(prefix, s.organizationId, s.framework, s.id, period.from, period.to), body, now: at }).catch(() => ({ ok: false as const, error: "upload_failed" }));
          if (put.ok) { status = "delivered"; objectKey = put.key; } else error = put.error;
        }
      }
    }
    const row = await db.evidenceDelivery.create({ data: { organizationId: s.organizationId, scheduleId: s.id, scheduleName: s.name, framework: s.framework, periodFrom: period.from, periodTo: period.to, status, digest: pack?.digest ?? null, signature: signature?.jws ?? null, objectKey, error, trigger, packJson: pack ?? undefined, createdByUserId: actorUserId }, select: DELIVERY_SELECT });
    await db.evidenceSchedule.update({ where: { id: s.id }, data: { lastRunAt: at, lastStatus: status, lastError: error } }).catch(() => null);
    const view = deliveryView(row, s.cadence);
    const label = periodLabel(s.cadence, period.from);
    await deps.audit({ organizationId: s.organizationId, kind: status === "failed" ? "evidence.delivery_failed" : "evidence.pack_delivered", subjectKind: "evidence_schedule", subjectId: s.id, actorUserId, outcome: status === "failed" ? "error" : "ok", summary: status === "failed" ? `Evidence pack "${s.name}" for ${label} could not be built (${error})` : `Evidence pack "${s.name}" for ${label} ${status === "delivered" ? `written to ${s.destinationStream}` : "kept in V19"}${error ? ` (bucket: ${error})` : ""}`, detailJson: { deliveryId: row.id, digest: view.digest, signed: view.signed, objectKey, error, trigger } }).catch(() => false);
    await deps.dispatch({ organizationId: s.organizationId, eventKind: status === "failed" || error ? "evidence.delivery_failed" : "evidence.pack_delivered", data: { deliveryId: row.id, scheduleId: s.id, name: s.name, framework: s.framework, period: label, from: view.from, to: view.to, status, digest: view.digest, signed: view.signed, objectKey, error, downloadPath: `/api/v1/compliance/evidence-schedules?deliveryId=${row.id}` } }).catch(() => false);
    return view;
  }

  /** Delivers the last finished period now (owners and admins). */
  async function runNow(organizationId: string, userId: string, id: string): Promise<Ok<EvidenceDeliveryView> | Fail> {
    if (!(await isAdmin(organizationId, userId))) return fail("workspace_admin_required", 403);
    const s = await db.evidenceSchedule.findFirst({ where: { id, organizationId } });
    if (!s) return fail("schedule_not_found", 404);
    return { ok: true, value: await deliver(s, previousPeriod(s.cadence, now()), "manual", userId) };
  }

  /** Runs every due schedule (hourly job). Each is claimed before it runs. */
  async function runDue(): Promise<{ due: number; delivered: number; failed: number }> {
    const at = now();
    const due = await db.evidenceSchedule.findMany({ where: { enabled: true, nextRunAt: { lte: at } }, orderBy: { nextRunAt: "asc" }, take: DUE_PER_RUN });
    let delivered = 0, failed = 0;
    for (const s of due) {
      const claimed = await db.evidenceSchedule.updateMany({ where: { id: s.id, nextRunAt: s.nextRunAt }, data: { nextRunAt: nextRunAt(s.cadence, at) } });
      if (!claimed.count) continue;
      // The period that just finished (the one before the claimed run time), even if the job ran late.
      const v = await deliver(s, previousPeriod(s.cadence, s.nextRunAt), "schedule", null);
      if (v.status === "failed") failed++; else delivered++;
    }
    return { due: due.length, delivered, failed };
  }

  /** One delivery with its full pack and signature, for download. */
  async function download(organizationId: string, deliveryId: string): Promise<Ok<Record<string, unknown>> | Fail> {
    const d = await db.evidenceDelivery.findFirst({ where: { id: deliveryId, organizationId } });
    if (!d) return fail("delivery_not_found", 404);
    return { ok: true, value: { format: EVIDENCE_DELIVERY_FORMAT, delivery: deliveryView(d), pack: d.packJson ?? null, signature: d.signature ? { algorithm: "RS256", jws: d.signature } : null } };
  }

  return { list, create, setEnabled, remove, runNow, runDue, download, deliver };
}

export type EvidenceScheduleService = ReturnType<typeof createEvidenceScheduleService>;
