/**
 * Takes one public status sample: records the overall verdict and per-component verdicts
 * (no detail text or tenant data), prunes old samples, then lets the incident autopilot
 * open, update or resolve automatic incidents. Used by the hourly cron and the ops watchdog.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { buildPublicStatus } from "@/lib/status/publicStatusBuilder";
import { runIncidentAutopilot } from "@/lib/status/incidentAutopilot.server";

const KEEP_DAYS = 120;

export async function takeStatusSample(): Promise<{ overall: string; pruned: number; incidentActions: number }> {
  const previous = await prisma.statusSample.findFirst({ orderBy: { takenAt: "desc" }, select: { componentsJson: true } });
  const report = await buildPublicStatus();
  await prisma.statusSample.create({ data: { overall: report.overall, componentsJson: report.components.map((c) => ({ id: c.id, verdict: c.verdict })) } });
  const pruned = await prisma.statusSample.deleteMany({ where: { takenAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) } } });
  let incidents = 0;
  try { incidents = (await runIncidentAutopilot({ current: report.components, previousComponents: previous?.componentsJson ?? null })).length; } catch { /* best-effort */ }
  return { overall: report.overall, pruned: pruned.count, incidentActions: incidents };
}
