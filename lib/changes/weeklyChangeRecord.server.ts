/** Sends the Monday change record (weeklyChangeRecord.ts) to each active workspace's owners. */
import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { sendSupportEmail } from "@/lib/supportAgent/tools.server";
import { finalizeReply } from "@/lib/supportAgent/kernel";
import { issueRecordUnsubscribeToken, supportTokenSecret } from "@/lib/supportAgent/tokens";
import {
  RECORD_RESUBSCRIBED_ACTION, RECORD_UNSUBSCRIBED_ACTION, WEEKLY_RECORD_ACTION, composeWeeklyRecord, hasSomethingToSay,
  isRecordDay, unsubscribedUsers, weekKey, type WeekFacts,
} from "./weeklyChangeRecord";

const DAY = 86_400_000;
const MAX_RECIPIENTS = 3;
const ORIGIN = "https://visionxixlabs.com";

const countBy = (rows: Array<{ organizationId: string; _count: { _all: number } }>) => new Map(rows.map((r) => [r.organizationId, r._count._all]));

/** Each workspace's last 7 days, for workspaces with any deployment, governed change, audit log change or watch. */
export async function readWeekFacts(now: Date): Promise<WeekFacts[]> {
  const since = new Date(now.getTime() - 7 * DAY);
  const [deps, depOk, depFail, gov, govRefused, govHalted, obs, obsLoose, waiting, envs] = await Promise.all([
    prisma.deploymentExecution.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.deploymentExecution.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since }, conclusion: "success" }, _count: { _all: true } }),
    prisma.deploymentExecution.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since }, conclusion: { in: ["failure", "timed_out", "cancelled"] } }, _count: { _all: true } }),
    prisma.governedChange.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.governedChange.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since }, status: "blocked" }, _count: { _all: true } }),
    prisma.governedChange.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since }, status: "halted" }, _count: { _all: true } }),
    prisma.observedChange.groupBy({ by: ["organizationId"], where: { occurredAt: { gte: since } }, _count: { _all: true } }),
    prisma.observedChange.groupBy({ by: ["organizationId"], where: { occurredAt: { gte: since }, explained: false }, _count: { _all: true } }),
    prisma.observedChange.groupBy({ by: ["organizationId"], where: { explained: false, acknowledgedAt: null }, _count: { _all: true } }),
    prisma.environment.findMany({ where: { tags: { isEmpty: false } }, select: { id: true, organizationId: true, tags: true }, take: 50_000 }),
  ]);
  const watched = envs.filter((e) => e.tags.some((t) => t.startsWith("cloud:")));
  const recent = watched.length
    ? await prisma.observedChange.groupBy({ by: ["environmentId"], where: { environmentId: { in: watched.map((e) => e.id) }, occurredAt: { gte: since } }, _count: { _all: true } })
    : [];
  const heard = new Set(recent.map((r) => r.environmentId));
  const watchCount = new Map<string, { watched: number; quiet: number }>();
  for (const e of watched) {
    const w = watchCount.get(e.organizationId) ?? { watched: 0, quiet: 0 };
    w.watched++; if (!heard.has(e.id)) w.quiet++;
    watchCount.set(e.organizationId, w);
  }
  const m = { deps: countBy(deps), depOk: countBy(depOk), depFail: countBy(depFail), gov: countBy(gov), govRefused: countBy(govRefused), govHalted: countBy(govHalted), obs: countBy(obs), obsLoose: countBy(obsLoose), waiting: countBy(waiting) };
  const orgs = new Set<string>([...m.deps.keys(), ...m.gov.keys(), ...m.obs.keys(), ...m.waiting.keys(), ...watchCount.keys()]);
  return [...orgs].map((organizationId) => ({
    organizationId,
    deploys: { total: m.deps.get(organizationId) ?? 0, succeeded: m.depOk.get(organizationId) ?? 0, failed: m.depFail.get(organizationId) ?? 0 },
    governed: { total: m.gov.get(organizationId) ?? 0, refused: m.govRefused.get(organizationId) ?? 0, halted: m.govHalted.get(organizationId) ?? 0 },
    observed: { total: m.obs.get(organizationId) ?? 0, unexplained: m.obsLoose.get(organizationId) ?? 0 },
    waitingForReview: m.waiting.get(organizationId) ?? 0,
    watches: watchCount.get(organizationId) ?? { watched: 0, quiet: 0 },
  })).filter(hasSomethingToSay);
}

/** Runs on the daily notices; sends only on Mondays (UTC) and at most once per workspace per week. */
export async function runWeeklyChangeRecords(now = new Date()): Promise<number> {
  if (process.env.WEEKLY_CHANGE_RECORD === "off" || !isRecordDay(now)) return 0;
  const secret = supportTokenSecret();
  if (!secret) return 0;
  const week = weekKey(now);
  const [facts, sentRows, choiceRows] = await Promise.all([
    readWeekFacts(now),
    prisma.auditLog.findMany({ where: { action: WEEKLY_RECORD_ACTION, createdAt: { gte: new Date(now.getTime() - 8 * DAY) } }, select: { metadata: true }, take: 50_000 }),
    prisma.auditLog.findMany({ where: { action: { in: [RECORD_UNSUBSCRIBED_ACTION, RECORD_RESUBSCRIBED_ACTION] } }, select: { action: true, metadata: true, createdAt: true }, take: 50_000 }),
  ]);
  const sent = new Set(sentRows.map((r) => { const md = (r.metadata ?? {}) as Record<string, unknown>; return md.week === week && typeof md.organizationId === "string" ? md.organizationId : ""; }));
  const stopped = unsubscribedUsers(choiceRows.flatMap((r) => { const md = (r.metadata ?? {}) as Record<string, unknown>; return typeof md.userId === "string" ? [{ userId: md.userId, action: r.action, at: r.createdAt }] : []; }));
  let delivered = 0;
  for (const f of facts) {
    if (sent.has(f.organizationId)) continue;
    try {
      const members = await prisma.orgMembership.findMany({ where: { organizationId: f.organizationId, role: "owner", acceptedAt: { not: null } }, select: { userId: true }, take: MAX_RECIPIENTS });
      const ids = members.map((x) => x.userId).filter((id) => !stopped.has(id));
      const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, name: true, emailVerifiedAt: true, passwordHash: true } }) : [];
      let recipients = 0;
      for (const u of users.filter((x) => x.emailVerifiedAt || !x.passwordHash)) {
        const token = issueRecordUnsubscribeToken(secret, u.id, now);
        const unsubscribeUrl = `${ORIGIN}/change-record/stop?t=${encodeURIComponent(token)}`;
        const mail = composeWeeklyRecord(f, { origin: ORIGIN, unsubscribeUrl });
        if (!mail) continue;
        const ok = await sendSupportEmail({
          to: u.email, subject: mail.subject, text: finalizeReply({ body: mail.body, greetingName: u.name, disclose: false }),
          headers: { "List-Unsubscribe": `<${ORIGIN}/api/change-record/unsubscribe?t=${encodeURIComponent(token)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        });
        if (ok) recipients += 1;
      }
      if (recipients > 0) {
        delivered += 1;
        await logAudit({ action: WEEKLY_RECORD_ACTION, actor: "system", metadata: { organizationId: f.organizationId, week, recipients, unexplained: f.observed.unexplained } });
      }
    } catch { /* not recorded as sent, so a second run on the same Monday tries again */ }
  }
  return delivered;
}
