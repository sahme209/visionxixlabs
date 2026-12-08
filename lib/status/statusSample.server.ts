/**
 * Takes one public status sample: records the overall verdict and per-component verdicts
 * (no detail text or tenant data), prunes old samples, then lets the incident autopilot
 * open, update or resolve automatic incidents, and V19 Support email customers whose
 * reported problem has cleared. Used by the hourly cron and the ops watchdog.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { buildPublicStatus } from "@/lib/status/publicStatusBuilder";
import { runIncidentAutopilot } from "@/lib/status/incidentAutopilot.server";
import { runIncidentFollowUps } from "@/lib/supportAgent/incidentFollowUp.server";

const KEEP_DAYS = 120;

/**
 * Each part is isolated: a failed read of the previous sample, write or prune never stops
 * the incident autopilot or the "it's fixed" follow-ups. `recorded: false` tells the cron
 * (and the watchdog, which checks the latest sample time) that this hour's sample is missing.
 * An unreadable previous sample counts as none: the autopilot then opens and resolves
 * nothing this hour, because both need two readings in a row.
 */
export async function takeStatusSample(): Promise<{ overall: string; recorded: boolean; pruned: number; incidentActions: number; supportFollowUps: number }> {
  let previous: { componentsJson: unknown } | null = null;
  try { previous = await prisma.statusSample.findFirst({ orderBy: { takenAt: "desc" }, select: { componentsJson: true } }); } catch { /* treated as no previous sample */ }
  const report = await buildPublicStatus();
  let recorded = false;
  try {
    await prisma.statusSample.create({ data: { overall: report.overall, componentsJson: report.components.map((c) => ({ id: c.id, verdict: c.verdict })) } });
    recorded = true;
  } catch { /* reported as recorded: false */ }
  let pruned = 0;
  try { pruned = (await prisma.statusSample.deleteMany({ where: { takenAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) } } })).count; } catch { /* next hour prunes */ }
  let incidents = 0;
  try { incidents = (await runIncidentAutopilot({ current: report.components, previousComponents: previous?.componentsJson ?? null })).length; } catch { /* best-effort */ }
  // Customers V19 Support told about a live problem get an "it's fixed" email once it clears.
  let followUps = 0;
  try {
    const problems = report.components.filter((c) => !c.informational && (c.verdict === "down" || c.verdict === "degraded")).map((c) => `${c.label} is ${c.verdict === "down" ? "down" : "degraded"}`);
    followUps = (await runIncidentFollowUps(problems)).sent;
  } catch { /* best-effort */ }
  return { overall: report.overall, recorded, pruned, incidentActions: incidents, supportFollowUps: followUps };
}
