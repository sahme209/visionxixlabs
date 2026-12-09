/**
 * One-step tidy-up for someone who left (lib/iam/leftBehind.ts): takes back their approval hand-offs,
 * stops their Agent goals, switches off their routines, cancels deploy slots they booked ahead (never a
 * change ticket's own slot) and revokes API keys they made. Each of those already refuses to act for a
 * person who left; this removes them so nothing is left waiting or reachable.
 *
 * Refused for anyone who is an accepted member right now (checked here, not taken from the page), and
 * only owners and admins (membership role) may run it. On-call, V19 Watch and change tickets are never
 * touched: someone here has to take those over.
 */
import { revokeApiKeysMadeBy, type RevokeKeysDb } from "@/lib/security/revokeMemberApiKeys";

type UpdateMany = { updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }> };

export interface TidyDb extends RevokeKeysDb {
  orgMembership: { findFirst(args: { where: Record<string, unknown>; select: Record<string, boolean> }): Promise<{ id: string } | null> };
  user: {
    findUnique(args: { where: { id: string }; select: { email: true } }): Promise<{ email: string } | null>;
    findFirst(args: { where: Record<string, unknown>; select: { id: true } }): Promise<{ id: string } | null>;
  };
  approvalHandoff: UpdateMany;
  agentGoal: UpdateMany;
  agentRoutine: UpdateMany;
  deploySlot: UpdateMany;
  v19ChangeTicket: { findMany(args: { where: Record<string, unknown>; select: { deploySlotId: true } }): Promise<{ deploySlotId: string | null }[]> };
}

export interface TidyResult { handoffs: number; goals: number; routines: number; slots: number; keys: number }

export type TidyOutcome =
  | { ok: true; who: string; done: TidyResult }
  | { ok: false; error: "not_allowed" | "invalid_person" | "still_a_member" };

const ADMIN = new Set(["owner", "admin"]);

export async function tidyLeftBehind(db: TidyDb, input: { organizationId: string; actor: { userId: string; label: string; membershipRole: string }; person: string; now?: Date }): Promise<TidyOutcome> {
  if (!ADMIN.has(input.actor.membershipRole)) return { ok: false, error: "not_allowed" };
  const now = input.now ?? new Date();
  const person = input.person.trim();
  if (!person || person.length > 320) return { ok: false, error: "invalid_person" };

  // "key:<email>" names a key maker with no account here; anything else is a user id.
  const keyOnly = person.startsWith("key:");
  const userId = keyOnly ? null : person;
  const email = keyOnly ? person.slice(4) : (await db.user.findUnique({ where: { id: person }, select: { email: true } }))?.email ?? null;
  if (keyOnly && !email?.includes("@")) return { ok: false, error: "invalid_person" };

  // A key maker's email may belong to an account that is a member after all: then nothing is tidied.
  const checkId = userId ?? (await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } }))?.id ?? null;
  const member = checkId ? await db.orgMembership.findFirst({ where: { organizationId: input.organizationId, userId: checkId, acceptedAt: { not: null } }, select: { id: true } }) : null;
  if (member) return { ok: false, error: "still_a_member" };

  const done: TidyResult = { handoffs: 0, goals: 0, routines: 0, slots: 0, keys: 0 };
  const why = "The person left the workspace; tidied up by an admin.";
  if (userId) {
    done.handoffs = (await db.approvalHandoff.updateMany({
      where: { organizationId: input.organizationId, grantedBy: userId, status: "active" },
      data: { status: "revoked", revokedBy: input.actor.userId, endedAt: now, endedReason: why },
    })).count;
    done.goals = (await db.agentGoal.updateMany({
      where: { organizationId: input.organizationId, createdByUserId: userId, status: { in: ["active", "waiting_person"] } },
      data: { status: "stopped", finishedAt: now, lastSummary: "Stopped because the person who started it left the workspace." },
    })).count;
    done.routines = (await db.agentRoutine.updateMany({
      where: { organizationId: input.organizationId, createdByUserId: userId, enabled: true },
      data: { enabled: false },
    })).count;
    const ticketSlots = (await db.v19ChangeTicket.findMany({ where: { organizationId: input.organizationId, deploySlotId: { not: null } }, select: { deploySlotId: true } }))
      .map((t) => t.deploySlotId).filter((x): x is string => Boolean(x));
    done.slots = (await db.deploySlot.updateMany({
      where: { organizationId: input.organizationId, bookedByUserId: userId, status: "booked", endsAt: { gt: now }, ...(ticketSlots.length ? { id: { notIn: ticketSlots } } : {}) },
      data: { status: "cancelled", cancelledAt: now, cancelledByUserId: input.actor.userId, cancelledByLabel: input.actor.label },
    })).count;
  }
  if (email) done.keys = await revokeApiKeysMadeBy(db, { organizationId: input.organizationId, email, reason: "The person who made this key left the workspace; revoked when an admin tidied up what they left behind.", now });
  return { ok: true, who: email ?? person, done };
}

export function tidyNotice(d: TidyResult): string {
  const parts = [
    d.handoffs && `${d.handoffs} hand-off${d.handoffs === 1 ? "" : "s"} taken back`,
    d.goals && `${d.goals} Agent goal${d.goals === 1 ? "" : "s"} stopped`,
    d.routines && `${d.routines} routine${d.routines === 1 ? "" : "s"} switched off`,
    d.slots && `${d.slots} deploy slot${d.slots === 1 ? "" : "s"} cancelled`,
    d.keys && `${d.keys} API key${d.keys === 1 ? "" : "s"} revoked`,
  ].filter((x): x is string => Boolean(x));
  return parts.length ? `${parts.join(", ")}.` : "Nothing was left to tidy.";
}
