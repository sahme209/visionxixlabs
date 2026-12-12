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
import { previousSampleCounts } from "@/lib/status/incidentAutopilot";
import { runIncidentFollowUps } from "@/lib/supportAgent/incidentFollowUp.server";
import { logAudit } from "@/lib/security/auditLog";

const KEEP_DAYS = 120;

/** A part of the hourly sample that failed and was recorded, so the run never looks normal. */
export type StatusSampleStep = "previous" | "record" | "autopilot" | "follow_ups";

/**
 * Each part is isolated: a failed read of the previous sample, write or prune never stops
 * the incident autopilot or the "it's fixed" follow-ups. `recorded: false` tells the cron
 * (and the watchdog, which checks the latest sample time) that this hour's sample is missing.
 * An unreadable previous sample counts as none: the autopilot then opens and resolves
 * nothing this hour, because both need two readings in a row. So does one taken too long
 * ago (the hourly sample stopped for a while) or only minutes ago (`previousSampleCounts`):
 * it is not the check just before this one.
 * A failed read of the previous sample, a sample that could not be saved (that hour is missing
 * from the uptime history), a failed incident autopilot or failed follow-ups is
 * listed in `failedSteps` and recorded once as `status_sample_step_failed`, so the founder
 * automation log shows an hour when V19 could not open, update or resolve incidents instead
 * of a quiet one. A failed prune is not recorded: the next hour prunes the same rows.
 */
export async function takeStatusSample(now: Date = new Date()): Promise<{ overall: string; recorded: boolean; pruned: number; incidentActions: number; supportFollowUps: number; previousCounted: boolean; failedSteps: StatusSampleStep[] }> {
  const failedSteps: StatusSampleStep[] = [];
  let previous: { componentsJson: unknown; takenAt?: unknown } | null = null;
  try { previous = await prisma.statusSample.findFirst({ orderBy: { takenAt: "desc" }, select: { componentsJson: true, takenAt: true } }); } catch { failedSteps.push("previous"); /* treated as no previous sample */ }
  const previousCounted = Boolean(previous) && previousSampleCounts(previous?.takenAt, now);
  const report = await buildPublicStatus();
  let recorded = false;
  try {
    await prisma.statusSample.create({ data: { overall: report.overall, componentsJson: report.components.map((c) => ({ id: c.id, verdict: c.verdict })) } });
    recorded = true;
  } catch { failedSteps.push("record"); /* this hour is missing from the uptime history */ }
  let pruned = 0;
  try { pruned = (await prisma.statusSample.deleteMany({ where: { takenAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) } } })).count; } catch { /* next hour prunes */ }
  let incidents = 0;
  try { incidents = (await runIncidentAutopilot({ current: report.components, previousComponents: previousCounted ? previous?.componentsJson ?? null : null })).length; } catch { failedSteps.push("autopilot"); }
  // Customers V19 Support told about a live problem get an "it's fixed" email once it clears.
  let followUps = 0;
  try {
    const problems = report.components.filter((c) => !c.informational && (c.verdict === "down" || c.verdict === "degraded")).map((c) => `${c.label} is ${c.verdict === "down" ? "down" : "degraded"}`);
    followUps = (await runIncidentFollowUps(problems)).sent;
  } catch { failedSteps.push("follow_ups"); }
  if (failedSteps.length > 0) {
    try { await logAudit({ action: "status_sample_step_failed", actor: "system", metadata: { steps: failedSteps, recorded } }); } catch { /* best-effort */ }
  }
  return { overall: report.overall, recorded, pruned, incidentActions: incidents, supportFollowUps: followUps, previousCounted, failedSteps };
}
