import "server-only";
/**
 * V19 Hosting runtime logs (IO): what one app printed, newest first, 200 at a time, for the Logs tab. Kernel:
 * hostingRuntimeLog.ts. Lines come from HostingRuntimeLog (written by storeTraffic from agent 0.10.0, kept 3 days).
 */
import { prisma } from "@/lib/db";
import { cursorOf, RANGE_LABEL } from "@/lib/hosting/hostingRequestLog";
import { appSlots } from "@/lib/hosting/hostingRequestLogStore";
import { aroundLabel, droppedCount, findWords, RUNTIME_PAGE, runtimeSentence, runtimeWindow, type RuntimeCounts, type RuntimeFilters } from "@/lib/hosting/hostingRuntimeLog";

type Where = NonNullable<NonNullable<Parameters<typeof prisma.hostingRuntimeLog.findMany>[0]>["where"]>;

export async function appRuntimeLogs(organizationId: string, appId: string, f: RuntimeFilters, now = new Date()) {
  const scope = await appSlots(organizationId, appId, f.around !== null ? "all" : f.environment);
  if (!scope) return null;
  const { environments, slotEnv } = scope;
  // "Around this request" reads only the request's own slot, and only when that slot belongs to this app.
  const slots = f.around !== null ? (f.slot && slotEnv.has(f.slot) ? [f.slot] : []) : scope.slots;

  const w = runtimeWindow(f, now.getTime());
  const base: Where = {
    organizationId, slot: { in: slots }, at: w.to ? { gte: w.from, lte: w.to } : { gte: w.from },
    // One issue's lines, plus the left-out markers so its count never looks complete when lines were dropped.
    ...(f.issue !== null ? { OR: [{ fingerprint: f.issue }, { level: "dropped" }] } : {}),
  };
  const and: Where[] = [];
  // Left-out markers always show, so a filtered view never hides that lines are missing.
  if (f.level === "error") and.push({ level: { in: ["error", "dropped"] } });
  if (f.level === "warn") and.push({ level: { in: ["error", "warn", "dropped"] } });
  for (const word of findWords(f.find)) and.push({ text: { contains: word, mode: "insensitive" } });
  if (f.before !== null) {
    const at = new Date(f.before.at);
    and.push({ OR: [{ at: { lt: at } }, { at, id: { lt: f.before.id } }] });
  }

  const [rows, levels, markers] = slots.length ? await Promise.all([
    prisma.hostingRuntimeLog.findMany({ where: { ...base, AND: and }, orderBy: [{ at: "desc" }, { id: "desc" }], take: RUNTIME_PAGE + 1, select: { id: true, slot: true, at: true, level: true, text: true, copy: true, rolloutId: true } }),
    prisma.hostingRuntimeLog.groupBy({ by: ["level"], where: base, _count: { _all: true } }),
    prisma.hostingRuntimeLog.findMany({ where: { ...base, level: "dropped" }, select: { text: true }, take: 5000 }),
  ]) : [[], [], []] as const;

  const page = rows.slice(0, RUNTIME_PAGE);
  const rolloutIds = [...new Set(page.map((r) => r.rolloutId).filter((x): x is string => !!x))];
  const releases = rolloutIds.length ? await prisma.hostingRollout.findMany({ where: { id: { in: rolloutIds }, organizationId }, select: { id: true, commitSha: true } }).catch(() => []) : [];
  const commitOf = new Map(releases.map((r) => [r.id, r.commitSha.slice(0, 7)]));

  const counts: RuntimeCounts = { error: 0, warn: 0, info: 0, dropped: 0, droppedLines: 0 };
  for (const l of levels) if (l.level in counts) counts[l.level as "error" | "warn" | "info" | "dropped"] = l._count._all;
  for (const m of markers) counts.droppedLines += droppedCount(m.text);
  return {
    environments,
    lines: page.map((r) => ({ id: r.id.toString(), at: r.at.toISOString(), level: r.level, text: r.text, copy: r.copy, environment: slotEnv.get(r.slot) ?? "", commit: r.rolloutId ? commitOf.get(r.rolloutId) ?? null : null })),
    next: rows.length > RUNTIME_PAGE ? cursorOf(page[page.length - 1]!.at, page[page.length - 1]!.id) : null,
    counts,
    sentence: runtimeSentence(counts, f.around !== null ? aroundLabel() : RANGE_LABEL[f.range]),
  };
}
