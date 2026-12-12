/**
 * Scheduled re-check of agent connectors: which servers are due and what to tell owners and admins when a
 * connection breaks or works again. Pure: no I/O. The cron (/api/cron/agent-connector-checks, hourly)
 * runs it through connectorRecheck.server.ts.
 *
 * - A working connection is checked again once it is an hour old, so a revoked sign-in or a server that
 *   stopped answering shows under Needs you within about an hour, not when the Agent next tries it.
 * - A broken one is checked every 6 hours, so it recovers on its own when the service comes back.
 * - Sign-ins someone is still finishing in the browser, and servers blocked by an admin, are left alone.
 */
import { brokenReason } from "./connectorAttention";

export const RECHECK_WORKING_AFTER_MS = 60 * 60_000;
export const RECHECK_BROKEN_AFTER_MS = 6 * 60 * 60_000;
export const MAX_RECHECKS_PER_RUN = 40;

export interface RecheckCandidate { id: string; organizationId: string; enabled: boolean; lastCheckAt: Date | null; lastCheckOutcome: string | null }

/** Servers due for a check, oldest check first, at most 40. */
export function dueForRecheck<T extends RecheckCandidate>(rows: readonly T[], now: number, blocked: (row: T) => boolean = () => false): T[] {
  return rows
    .filter((r) => r.lastCheckOutcome !== "pending_sign_in" && r.lastCheckOutcome !== null && !blocked(r))
    .filter((r) => {
      const age = now - (r.lastCheckAt?.getTime() ?? 0);
      return r.enabled && r.lastCheckOutcome === "ok" ? age >= RECHECK_WORKING_AFTER_MS : age >= RECHECK_BROKEN_AFTER_MS;
    })
    .sort((a, b) => (a.lastCheckAt?.getTime() ?? 0) - (b.lastCheckAt?.getTime() ?? 0))
    .slice(0, MAX_RECHECKS_PER_RUN);
}

export type RecheckChange = "broke" | "recovered" | "unchanged";

/** Whether a check changed what the Agent can do: a working connection broke, or a broken one works again. */
export function recheckChange(before: string | null, after: string): RecheckChange {
  if (before === "ok" && after !== "ok") return "broke";
  if (before !== "ok" && after === "ok") return "recovered";
  return "unchanged";
}

/** The email owners and admins get when a connection changes. Plain words, no tokens or tool output. */
export function recheckEmail(change: Exclude<RecheckChange, "unchanged">, input: { title: string; outcome: string; link: string }): { subject: string; text: string } {
  if (change === "broke") return {
    subject: `${input.title} stopped working`,
    text: `V19 checked the ${input.title} connector and it no longer works. ${brokenReason({ at: null, outcome: input.outcome })}\n\nThe Agent can't use ${input.title} until it's reconnected. Open Apps & Skills → Connectors and choose Connect again:\n${input.link}`,
  };
  return {
    subject: `${input.title} works again`,
    text: `V19 checked the ${input.title} connector and it works again. The Agent can use it within the rule you set; nothing else changed.\n\n${input.link}`,
  };
}
