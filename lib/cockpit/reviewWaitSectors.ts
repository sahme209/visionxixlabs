/** Pure: safe to import from client components (no database access). */
import type { GvSector } from "@/lib/needsYou/gravity";

/** The four workspace review queues behind the cockpit bell, as parts of the Gravity picture. */
export const REVIEW_WAIT_SECTORS: readonly GvSector[] = [
  { id: "deployApprovals", label: "Deploy approvals", tone: "wait", action: "Decide this approval" },
  { id: "agentActions", label: "Agent actions", tone: "wait", action: "Review this agent action" },
  { id: "gatewayRequests", label: "Gateway requests", tone: "wait", action: "Decide this request" },
  { id: "policyChanges", label: "Policy changes", tone: "wait", action: "Review this policy change" },
];

/** Where each queue is decided; the same pages the bell opens. */
export function reviewWaitHref(itemId: string): string {
  return itemId.startsWith("gatewayRequests:") ? "/control/agent-gateway" : "/control/governance";
}
