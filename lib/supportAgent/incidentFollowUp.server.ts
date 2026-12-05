/**
 * Closes the loop on "is V19 down?" conversations. When V19 Support told a customer about a
 * live problem, the conversation carries an incident watch; after each status sample this
 * emails those customers once every component is working again. Watches older than a week are
 * dropped quietly. Each follow-up is written to the transcript and the audit log.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { incidentFollowUpAction, INCIDENT_WATCH_MAX_DAYS, readIncidentWatch } from "./feedback";
import { finalizeReply, type SupportChannel } from "./kernel";
import { composeReply } from "./replies";
import { readSupportPayload, SUPPORT_LEAD_SOURCE, type SupportMessageRecord } from "./conversation.server";
import { sendSupportEmail } from "./tools.server";

export const INCIDENT_FOLLOWUP_ACTION = "support_incident_followup";
const CHANNEL_BY_SOURCE = Object.fromEntries(Object.entries(SUPPORT_LEAD_SOURCE).map(([c, s]) => [s, c as SupportChannel]));

export interface IncidentFollowUpRun { sent: number; expired: number; failed: number }

/** `currentProblems` null means the status could not be read; nothing is claimed fixed then. */
export async function runIncidentFollowUps(currentProblems: string[] | null, now = new Date()): Promise<IncidentFollowUpRun> {
  const out: IncidentFollowUpRun = { sent: 0, expired: 0, failed: 0 };
  const leads = await prisma.lead.findMany({
    where: { source: { in: Object.keys(CHANNEL_BY_SOURCE) }, updatedAt: { gte: new Date(now.getTime() - (INCIDENT_WATCH_MAX_DAYS + 1) * 86_400_000) } },
    select: { id: true, email: true, name: true, source: true, fullPayload: true },
    orderBy: { updatedAt: "desc" },
    take: 500,
  });
  for (const lead of leads) {
    const raw = (lead.fullPayload as { support?: { incidentWatch?: unknown } } | null)?.support?.incidentWatch;
    const watch = readIncidentWatch(raw);
    if (!watch) continue;
    const channel = CHANNEL_BY_SOURCE[lead.source];
    const action = incidentFollowUpAction(watch, currentProblems, now);
    if (action === "wait") continue;
    try {
      const payload = readSupportPayload(lead.fullPayload, channel);
      let messages = payload.messages;
      let delivered: boolean | null = null;
      if (action === "send") {
        const composed = composeReply({ kind: "incident_resolved", problems: watch.problems });
        const reply = finalizeReply({ body: composed.body, greetingName: lead.name, disclose: false });
        delivered = channel === "chat" ? null : await sendSupportEmail({ to: lead.email, subject: composed.subject, text: reply, inReplyTo: payload.lastMessageId ?? null });
        const record: SupportMessageRecord = { role: "v19_support", text: reply, at: now.toISOString(), status: payload.status === "new" ? "resolved" : payload.status };
        messages = [...messages, record].slice(-60);
      }
      const current = (await prisma.lead.findUnique({ where: { id: lead.id }, select: { fullPayload: true } }))?.fullPayload as Record<string, unknown> | null;
      await prisma.lead.update({ where: { id: lead.id }, data: { fullPayload: { ...(current ?? {}), support: { ...payload, messages, incidentWatch: null } } as object } });
      if (action === "send") {
        await logAudit({ leadId: lead.id, action: INCIDENT_FOLLOWUP_ACTION, actor: "system", metadata: { channel, delivered, problems: watch.problems } });
        out.sent++;
      } else out.expired++;
    } catch {
      out.failed++;
    }
  }
  return out;
}
