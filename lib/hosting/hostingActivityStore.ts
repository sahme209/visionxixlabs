import "server-only";
/**
 * V19 Hosting activity (IO): reads one app's audit entries and releases for the cockpit's Activity tab, newest first,
 * a page at a time. Kernel: hostingActivity.ts. Only entries about this app (or its environments' targets) are read.
 */
import { prisma } from "@/lib/db";
import { buildActivity, type AuditInput, type RolloutInput } from "@/lib/hosting/hostingActivity";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const ACTIVITY_PAGE = 100;

/** One page of an app's activity before `before` (newest page when null). Null when the app isn't the workspace's. */
export async function appActivity(organizationId: string, appId: string, before: Date | null) {
  if (!ID_RE.test(appId)) return null;
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { id: true } });
  if (!app) return null;
  const targets = await prisma.hostingTarget.findMany({ where: { appId, organizationId }, select: { id: true } });
  const at = before ? { lt: before } : undefined;
  const [audits, rollouts] = await Promise.all([
    prisma.auditEvent.findMany({
      where: { organizationId, kind: { startsWith: "hosting." }, subjectId: { in: [appId, ...targets.map((t) => t.id)] }, subjectKind: { in: ["hosting_app", "hosting_server"] }, ...(at ? { createdAt: at } : {}) },
      orderBy: { createdAt: "desc" }, take: ACTIVITY_PAGE + 1,
      select: { id: true, kind: true, summary: true, outcome: true, actorUserId: true, createdAt: true },
    }),
    prisma.hostingRollout.findMany({
      where: { appId, organizationId, kind: { in: ["release", "upload"] }, ...(at ? { createdAt: at } : {}) },
      orderBy: { createdAt: "desc" }, take: ACTIVITY_PAGE + 1,
      select: { id: true, kind: true, status: true, environmentId: true, commitSha: true, branch: true, createdAt: true, triggeredByUserId: true, reason: true },
    }),
  ]);
  const envIds = [...new Set(rollouts.map((r) => r.environmentId).filter((v): v is string => Boolean(v)))];
  const userIds = [...new Set([...audits.map((a) => a.actorUserId), ...rollouts.map((r) => r.triggeredByUserId)].filter((v): v is string => Boolean(v)))];
  const [envs, users] = await Promise.all([
    envIds.length ? prisma.environment.findMany({ where: { id: { in: envIds }, organizationId }, select: { id: true, name: true } }) : Promise.resolve([]),
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }) : Promise.resolve([]),
  ]);
  const envName = new Map(envs.map((e) => [e.id, e.name]));
  const names = new Map(users.map((u) => [u.id, u.name?.trim() || u.email.split("@")[0] || "A member"]));
  const rolloutRows: RolloutInput[] = rollouts.map((r) => ({ ...r, environmentName: r.environmentId ? envName.get(r.environmentId) ?? null : null }));
  const entries = buildActivity({ audits: audits as AuditInput[], rollouts: rolloutRows, names, limit: ACTIVITY_PAGE });
  // More exists when either source had more than a page, or the merge cut entries off.
  const more = audits.length > ACTIVITY_PAGE || rollouts.length > ACTIVITY_PAGE || audits.length + rollouts.length > entries.length;
  return { entries, next: more && entries.length ? entries[entries.length - 1]!.at : null };
}
