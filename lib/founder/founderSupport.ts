/**
 * Reads V19 Support conversations for the founder console. Read-only. A failed read returns null
 * (or "unavailable") so the page says so instead of guessing.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { readFollowUpState } from "./leadFollowUps";
import { describeAnomaly, OPS_METRIC_LABEL, type OpsMetric } from "@/lib/ops/anomaly";
import { readConversation, supportOverview, SUPPORT_SOURCES, type Conversation, type SupportOverview } from "./supportOverview";

const DAY = 86_400_000;
/** Lead ids are opaque tokens; anything else in the URL is refused before a read. */
const isLeadId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);
const SOURCES = Object.keys(SUPPORT_SOURCES);
const SELECT = { id: true, name: true, email: true, source: true, createdAt: true, updatedAt: true, fullPayload: true } as const;
const iso = (r: { createdAt: Date; updatedAt: Date }) => ({ createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() });

async function answeredDoc() {
  const doc = await prisma.founderBlueprint.findUnique({ where: { id: "lead-followups" }, select: { document: true, version: true } });
  return { answered: readFollowUpState(doc?.document).answered, version: doc?.version ?? 0 };
}
const answeredMarks = async () => (await answeredDoc()).answered;

/** Conversations active in the last 30 days. */
export async function readSupportOverview(now = new Date()): Promise<SupportOverview | null> {
  try {
    const [rows, marks, alerts] = await Promise.all([
      prisma.lead.findMany({ where: { source: { in: SOURCES }, updatedAt: { gte: new Date(now.getTime() - 30 * DAY) } }, orderBy: { updatedAt: "desc" }, take: 500, select: SELECT }),
      answeredDoc(),
      prisma.auditLog.findMany({ where: { action: "ops_anomaly_alert", createdAt: { gte: new Date(now.getTime() - 7 * DAY) } }, orderBy: { createdAt: "desc" }, take: 20, select: { createdAt: true, metadata: true } }).catch(() => []),
    ]);
    const overview = supportOverview(rows.map((r) => ({ ...r, ...iso(r) })), marks.answered);
    overview.answeredVersion = marks.version;
    overview.unusualActivity = alerts.flatMap((a) => {
      const m = a.metadata && typeof a.metadata === "object" ? (a.metadata as Record<string, unknown>) : null;
      const metric = m?.metric as OpsMetric | undefined;
      if (!m || !metric || !(metric in OPS_METRIC_LABEL) || (m.kind !== "spike" && m.kind !== "drop")) return [];
      const detail = describeAnomaly({ metric, kind: m.kind, current: Number(m.current) || 0, baselineMedian: Number(m.baselineMedian) || 0, threshold: Number(m.threshold) || 0 });
      return [{ label: OPS_METRIC_LABEL[metric], detail, at: a.createdAt.toISOString() }];
    });
    return overview;
  } catch {
    return null;
  }
}

export type ConversationResult = { kind: "found"; conversation: Conversation; workspaces: string[] } | { kind: "not_found" } | { kind: "unavailable" };

export async function readSupportConversation(id: string): Promise<ConversationResult> {
  if (!isLeadId(id)) return { kind: "not_found" };
  try {
    const [row, answered] = await Promise.all([prisma.lead.findUnique({ where: { id }, select: SELECT }), answeredMarks()]);
    const conversation = row ? readConversation({ ...row, ...iso(row) }, answered) : null;
    if (!conversation) return { kind: "not_found" };
    const user = await prisma.user.findFirst({ where: { email: { equals: conversation.email, mode: "insensitive" } }, select: { id: true } });
    const ms = user ? await prisma.orgMembership.findMany({ where: { userId: user.id }, select: { organizationId: true }, take: 10 }) : [];
    return { kind: "found", conversation, workspaces: [...new Set(ms.map((m) => m.organizationId))] };
  } catch {
    return { kind: "unavailable" };
  }
}
