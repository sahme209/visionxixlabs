/**
 * IO for the Agent's `offer_deploy_slot` tool: read the workspace's environments, its calendar rules and
 * the booked slots near the asked time, then build the offer with the pure rules in slotOffer.ts. Read
 * only: it never books. The desktop card books only on the person's press, through the calendar route.
 */
import "server-only";

import { prisma } from "@/lib/db";
import { readPolicy, toSlot } from "./calendarStore";
import { slotGateEnabled } from "./slotGate";
import { buildSlotOffer, parseSlotOfferArgs, type SlotOffer } from "./slotOffer";

const DAY = 86_400_000;

export async function offerDeploySlot(who: { organizationId: string; userId: string }, args: Record<string, unknown>, now = new Date()): Promise<{ ok: true; result: SlotOffer } | { ok: false; error: string }> {
  const parsed = parseSlotOfferArgs(args, now);
  if (!parsed.ok) return parsed;
  try {
    const member = await prisma.orgMembership.findFirst({ where: { organizationId: who.organizationId, userId: who.userId, acceptedAt: { not: null } }, select: { userId: true } });
    if (!member) return { ok: false, error: "signed_in_person_required" };
    const rows = await prisma.environment.findMany({ where: { organizationId: who.organizationId }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: 50, select: { id: true, name: true, tier: true, changeWindowRuleJson: true, laneMode: true, tags: true } });
    const environments = rows.map((e) => ({ id: e.id, name: e.name, tier: String(e.tier), changeWindowRuleJson: e.changeWindowRuleJson, laneMode: e.laneMode, slotRequired: slotGateEnabled(e.tags) }));
    const from = parsed.value.when instanceof Date ? parsed.value.when : now;
    // Slots from now to two weeks past the asked time: enough for "next" and for the overlap check.
    const slotRows = await prisma.deploySlot.findMany({ where: { organizationId: who.organizationId, status: "booked", endsAt: { gt: now }, startsAt: { lt: new Date(from.getTime() + 15 * DAY) } }, orderBy: { startsAt: "asc" }, take: 1000, select: { id: true, environmentId: true, title: true, repositoryFullName: true, ref: true, note: true, startsAt: true, endsAt: true, bookedByLabel: true, bookedByUserId: true, status: true, cancelledAt: true, cancelledByLabel: true, createdAt: true, seriesId: true } });
    const policy = await readPolicy(who.organizationId);
    return { ok: true, result: buildSlotOffer({ args: parsed.value, environments, slots: slotRows.map(toSlot), policy, now }) };
  } catch {
    return { ok: false, error: "deploy_calendar_unavailable" };
  }
}
