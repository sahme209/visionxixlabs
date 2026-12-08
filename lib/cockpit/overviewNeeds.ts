/**
 * Order of the cockpit Overview "needs you" lines and the one primary button beside them.
 * Pure: the page reads the facts, this decides what comes first. Red (something already failed)
 * comes before amber (a person must decide), which comes before blue (information, such as a
 * freeze). The primary button always opens the most urgent decision, so the next action sits
 * where the eye already is.
 */
import { secondAdminNeeded } from "@/lib/iam/keyholders";

export type OverviewNeedsFacts = {
  agentActions: number;
  policyChanges: number;
  blockingChecks: number;
  checksFailingLatest: number;
  firewallWarnings: number;
  stabilityElevated: boolean;
  frozen: number;
  /** Managers (owners and admins) and accepted members, for the same "second admin" rule as Members. */
  people?: { members: number; managers: number };
};

export type OverviewNeedId = "checks" | "agentActions" | "policyChanges" | "firewall" | "stability" | "people" | "frozen";
export type OverviewNeedTone = "red" | "amber" | "blue" | "green";
export type OverviewNeedRow = { id: OverviewNeedId; tone: OverviewNeedTone };
export type OverviewNeeds = {
  /** Lines that need a person (red or amber). Blue and green lines are shown but not counted. */
  count: number;
  tone: "red" | "amber" | "green";
  rows: OverviewNeedRow[];
  primary: { href: string; label: string } | null;
};

const RANK: Record<OverviewNeedTone, number> = { red: 0, amber: 1, blue: 2, green: 3 };

const PRIMARY: Partial<Record<OverviewNeedId, { href: string; label: string }>> = {
  checks: { href: "/control/checks", label: "Open failed checks" },
  agentActions: { href: "/control/governance#pending-approvals-heading", label: "Review approvals" },
  policyChanges: { href: "/control/governance#policy-as-code-heading", label: "Review policy changes" },
  firewall: { href: "/control/agent-gateway#agent-firewall-heading", label: "Review firewall warnings" },
  stability: { href: "/control/insights#insights-stability", label: "See stability" },
  people: { href: "/control/members#invite-heading", label: "Invite a second admin" },
};

export function overviewNeeds(facts: OverviewNeedsFacts): OverviewNeeds {
  const rows: OverviewNeedRow[] = [];
  // Listed in the order used when two lines share a tone.
  if (facts.blockingChecks > 0) rows.push({ id: "checks", tone: facts.checksFailingLatest > 0 ? "red" : "green" });
  if (facts.agentActions > 0) rows.push({ id: "agentActions", tone: "amber" });
  if (facts.policyChanges > 0) rows.push({ id: "policyChanges", tone: "amber" });
  if (facts.firewallWarnings > 0) rows.push({ id: "firewall", tone: "amber" });
  if (facts.stabilityElevated) rows.push({ id: "stability", tone: "amber" });
  if (facts.people && secondAdminNeeded(facts.people)) rows.push({ id: "people", tone: "amber" });
  if (facts.frozen > 0) rows.push({ id: "frozen", tone: "blue" });
  rows.sort((a, b) => RANK[a.tone] - RANK[b.tone]);
  const urgent = rows.filter(row => row.tone === "red" || row.tone === "amber");
  const top = urgent[0];
  return {
    count: urgent.length,
    tone: top ? (top.tone === "red" ? "red" : "amber") : "green",
    rows,
    primary: top ? PRIMARY[top.id] ?? null : null,
  };
}
