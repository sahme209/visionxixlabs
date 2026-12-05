/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client (or a test double) is passed in untyped at this boundary */
/**
 * Security alerts: the I/O boundary around lib/security/securityAlerts.ts.
 *
 * `run` is called by the five-minute /api/cron/audit-stream job. It reads the last 30 minutes of both
 * audit stores for sensitive kinds, records each match once as a SecurityAlert (unique per audit
 * record, so overlapping runs and the look-back never alert twice), then claims every alert not yet
 * sent and sends one digest per workspace to its verified owners and admins, plus the
 * `security.alert_raised` webhook per alert. Alerts older than a day that were never sent are left
 * listed but not emailed, so an outage doesn't flood inboxes later. Owners can switch the emails off
 * (the webhook still fires); the alert saying they were switched off is always emailed.
 */
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  ALERT_AUDIT_EVENT_KINDS, ALERT_SECURE_AUDIT_ACTIONS, toSecurityAlert, type AuditRecordInput, type SecurityAlertDraft, type SecurityAlertSeverity,
} from "./securityAlerts";

type Db = any;
export const LOOKBACK_MS = 30 * 60_000;
export const SEND_WITHIN_MS = 24 * 60 * 60_000;
export const ALERT_LIST_DAYS = 30;
const BATCH = 500;

export interface SecurityAlertView { id: string; kind: string; severity: SecurityAlertSeverity; title: string; summary: string; actorUserId: string | null; occurredAt: string; notifiedAt: string | null }
export interface SentDigest { organizationId: string; alerts: SecurityAlertView[] }
type Notify = (digest: SentDigest) => Promise<unknown>;
type Dispatch = (input: { organizationId: string; eventKind: "security.alert_raised"; data: Record<string, unknown> }) => Promise<unknown>;

export interface SecurityAlertRunResult { found: number; recorded: number; workspacesNotified: number; alertsSent: number }

function view(r: any): SecurityAlertView {
  return {
    id: r.id, kind: r.kind, severity: r.severity === "high" ? "high" : "medium", title: r.title, summary: r.summary, actorUserId: r.actorUserId ?? null,
    occurredAt: new Date(r.occurredAt).toISOString(), notifiedAt: r.notifiedAt ? new Date(r.notifiedAt).toISOString() : null,
  };
}

export function createSecurityAlertService(db: Db, deps: { notify: Notify | null; dispatch: Dispatch | null; clock?: () => Date }) {
  const clock = deps.clock ?? (() => new Date());

  async function collect(now: Date): Promise<SecurityAlertDraft[]> {
    const since = new Date(now.getTime() - LOOKBACK_MS);
    const [events, records] = await Promise.all([
      db.auditEvent.findMany({ where: { kind: { in: [...ALERT_AUDIT_EVENT_KINDS] }, createdAt: { gte: since } }, orderBy: { createdAt: "asc" }, take: BATCH }),
      db.secureAuditRecord.findMany({ where: { action: { in: [...ALERT_SECURE_AUDIT_ACTIONS] }, createdAt: { gte: since } }, orderBy: { createdAt: "asc" }, take: BATCH }),
    ]);
    const inputs: AuditRecordInput[] = [
      ...events.map((e: any) => ({ source: "audit_event" as const, id: e.id, organizationId: e.organizationId, kind: e.kind, summary: e.summary ?? "", actorUserId: e.actorUserId ?? null, occurredAt: new Date(e.createdAt), detail: e.detailJson, outcome: e.outcome })),
      ...records.map((r: any) => ({ source: "secure_audit" as const, id: r.id, organizationId: r.organizationId, kind: r.action, summary: summaryOf(r), actorUserId: r.actorUserId ?? null, occurredAt: new Date(r.occurredAt ?? r.createdAt), detail: r.detail, entityRef: r.entityRef, outcome: r.outcome })),
    ];
    return inputs.flatMap((i) => { const a = toSecurityAlert(i); return a ? [a] : []; });
  }

  async function settingFor(organizationId: string): Promise<boolean> {
    try {
      const row = await db.securityAlertSetting.findUnique({ where: { organizationId }, select: { emailEnabled: true } });
      return row ? row.emailEnabled !== false : true;
    } catch { return true; }
  }

  return {
    /** The five-minute run. Never throws for a single workspace; a failed read of the audit stores throws. */
    async run(): Promise<SecurityAlertRunResult> {
      const now = clock();
      const drafts = await collect(now);
      let recorded = 0;
      if (drafts.length) {
        const r = await db.securityAlert.createMany({ data: drafts, skipDuplicates: true });
        recorded = Number(r?.count ?? 0);
      }
      const pending = await db.securityAlert.findMany({ where: { notifiedAt: null, createdAt: { gte: new Date(now.getTime() - SEND_WITHIN_MS) } }, orderBy: { occurredAt: "asc" }, take: BATCH });
      const byOrg = new Map<string, any[]>();
      for (const p of pending) byOrg.set(p.organizationId, [...(byOrg.get(p.organizationId) ?? []), p]);
      let workspacesNotified = 0;
      let alertsSent = 0;
      for (const [organizationId, rows] of byOrg) {
        try {
          const ids = rows.map((r) => r.id);
          const claimed = await db.securityAlert.updateMany({ where: { id: { in: ids }, notifiedAt: null }, data: { notifiedAt: now } });
          if (!claimed?.count) continue;
          const mine = (await db.securityAlert.findMany({ where: { id: { in: ids }, notifiedAt: now }, orderBy: { occurredAt: "asc" } })).map(view);
          if (!mine.length) continue;
          if (deps.dispatch) {
            for (const a of mine) {
              try { await deps.dispatch({ organizationId, eventKind: "security.alert_raised", data: { alertId: a.id, kind: a.kind, severity: a.severity, title: a.title, summary: a.summary, actorUserId: a.actorUserId, occurredAt: a.occurredAt } }); } catch { /* best-effort */ }
            }
          }
          // Emails being switched off is always sent, so the other owners and admins hear about it.
          if (deps.notify && (mine.some((a: SecurityAlertView) => a.kind === "alert_emails_off") || (await settingFor(organizationId)))) {
            await deps.notify({ organizationId, alerts: mine }).catch(() => null);
            workspacesNotified++;
          }
          alertsSent += mine.length;
        } catch { /* one workspace failing never stops the others */ }
      }
      return { found: drafts.length, recorded, workspacesNotified, alertsSent };
    },

    async list(organizationId: string): Promise<SecurityAlertView[]> {
      const since = new Date(clock().getTime() - ALERT_LIST_DAYS * 86_400_000);
      const rows = await db.securityAlert.findMany({ where: { organizationId, occurredAt: { gte: since } }, orderBy: { occurredAt: "desc" }, take: 100 });
      return rows.map(view);
    },

    async emailEnabled(organizationId: string): Promise<boolean> { return settingFor(organizationId); },

    /** Owners only. Switching emails off is itself a high-severity alert, so the other admins still hear about it. */
    async setEmailEnabled(organizationId: string, actorUserId: string, isOwner: boolean, emailEnabled: unknown): Promise<{ ok: true; emailEnabled: boolean } | { ok: false; error: string; status: number }> {
      if (!isOwner) return { ok: false, error: "workspace_owner_required", status: 403 };
      if (typeof emailEnabled !== "boolean") return { ok: false, error: "invalid_setting", status: 400 };
      const before = await settingFor(organizationId);
      await db.securityAlertSetting.upsert({ where: { organizationId }, create: { organizationId, emailEnabled, updatedBy: actorUserId }, update: { emailEnabled, updatedBy: actorUserId } });
      if (before !== emailEnabled) {
        await appendAuditEvent(db as AuditEventRepo, {
          organizationId, kind: "security.alert_settings_updated", subjectKind: "security_alerts", subjectId: organizationId, actorUserId,
          summary: emailEnabled ? "Switched security alert emails on" : "Switched security alert emails off", detailJson: { emailEnabled, before },
        }).catch(() => false);
      }
      return { ok: true, emailEnabled };
    },
  };
}

function summaryOf(r: any): string {
  if (r.action === "workforce.api_key_created") {
    const d = (r.detail && typeof r.detail === "object" ? r.detail : {}) as { name?: unknown; label?: unknown; scopes?: unknown; createdBy?: unknown };
    const name = typeof d.name === "string" ? d.name : typeof d.label === "string" ? d.label : "";
    const scopes = Array.isArray(d.scopes) ? d.scopes.filter((s) => typeof s === "string").slice(0, 8).join(", ") : "";
    const by = typeof d.createdBy === "string" && d.createdBy ? ` for ${d.createdBy.slice(0, 120)}` : "";
    return `Made API key${name ? ` "${name.slice(0, 80)}"` : ""}${by}${scopes ? ` with ${scopes}` : ""}`;
  }
  if (r.action === "governance.update" && r.entityRef === "session_policy") return "Changed the workspace sign-in and session rules";
  return r.action;
}
