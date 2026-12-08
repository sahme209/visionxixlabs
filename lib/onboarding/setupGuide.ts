/**
 * The setup guide at /control/setup: the four first-deploy steps with the records behind each one.
 * Pure. Every status comes from FirstDeployFacts and SetupDetails, which are read from the
 * workspace; nothing here assumes a step is done.
 */
import { firstDeploySteps, type FirstDeployFacts, type FirstDeployStep } from "./firstDeploySteps";

export type SetupSource =
  | { kind: "github"; account: string; allRepositories: boolean }
  | { kind: "gitlab"; repositories: number }
  | { kind: "forgejo" };

export interface SetupDetails {
  source: SetupSource | null;
  environments: { name: string; tier: string }[];
  lastDeploy: { repository: string; environment: string | null; status: string; at: string } | null;
  /** Accepted members. */
  members: number;
  /** Accepted owners and admins: the people who can approve production. */
  approvers: number;
  /** Owner and admin invitations not yet accepted. They do not count as approvers until accepted. */
  pendingApprovers?: number;
}

export interface SetupGuideStep extends FirstDeployStep { current: boolean; summary: string | null }

export interface SetupGuide {
  steps: SetupGuideStep[];
  done: number;
  total: number;
  /** The first step not done, or null when setup is complete. */
  currentId: FirstDeployStep["id"] | null;
  complete: boolean;
}

function sourceSummary(s: SetupSource | null): string | null {
  if (!s) return null;
  if (s.kind === "github") return `GitHub connected as ${s.account}, ${s.allRepositories ? "all repositories" : "selected repositories"}.`;
  if (s.kind === "gitlab") return `GitLab connected with ${s.repositories} ${s.repositories === 1 ? "repository" : "repositories"}.`;
  return "V19 Code (Forgejo) connected.";
}

function deploySummary(d: SetupDetails["lastDeploy"]): string | null {
  if (!d) return null;
  return `Last deploy: ${d.repository}${d.environment ? ` to ${d.environment}` : ""}, ${d.status.replace(/_/g, " ")}.`;
}

function teamSummary(details: SetupDetails, soloOwner: boolean, company: boolean): string | null {
  if (soloOwner && details.approvers <= 1 && company && !(details.pendingApprovers ?? 0)) return "Only you so far. Until a second owner or admin joins, you approve your own production deploys after a fresh sign-in, recorded as self-approved. Invite one so production gets a second person.";
  if (soloOwner && details.approvers <= 1 && !company) return "Just you: you approve your own production deploys after a fresh sign-in, recorded as self-approved.";
  if (details.approvers >= 2) return `${details.approvers} people can approve production (owners and admins).`;
  const pending = details.pendingApprovers ?? 0;
  if (pending > 0) return `${pending === 1 ? "An owner or admin invitation is" : `${pending} owner or admin invitations are`} waiting to be accepted. This step is done once someone accepts.`;
  if (details.members < 2) return null;
  return `${details.members} people in the workspace, but only ${details.approvers === 1 ? "one of them" : "none of them"} can approve production. Invite an owner or admin, or change a member's role in Members.`;
}

export function buildSetupGuide(facts: FirstDeployFacts, details: SetupDetails | null): SetupGuide {
  const base = firstDeploySteps(facts);
  const currentId = base.find((s) => !s.done)?.id ?? null;
  const summaries: Record<FirstDeployStep["id"], string | null> = details
    ? {
        connect: sourceSummary(details.source),
        environments: details.environments.length ? `${details.environments.map((e) => e.name).join(", ")}${facts.environments > details.environments.length ? ` and ${facts.environments - details.environments.length} more` : ""}.` : null,
        deploy: deploySummary(details.lastDeploy),
        team: teamSummary(details, facts.soloOwner === true, facts.company === true),
      }
    : { connect: null, environments: null, deploy: null, team: null };
  const steps = base.map((s) => ({ ...s, current: s.id === currentId, summary: summaries[s.id] }));
  const done = steps.filter((s) => s.done).length;
  return { steps, done, total: steps.length, currentId, complete: currentId === null };
}

/** The two environments the guide offers to create in one click, skipping any slug that exists. */
export const STARTER_ENVIRONMENTS = [
  { slug: "staging", name: "Staging", tier: "stage" },
  { slug: "production", name: "Production", tier: "prod" },
] as const;

export function missingStarterEnvironments(existingNames: readonly string[]) {
  const have = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  return STARTER_ENVIRONMENTS.filter((e) => !have.has(e.name.toLowerCase()) && !have.has(e.slug));
}

/** Short messages for refusals from POST /api/dashboard/environment-create. */
export function environmentCreateError(code: string | undefined): string {
  switch (code) {
    case "forbidden_role": return "Only an owner or admin can create environments.";
    case "auth_required": return "Your session ended. Sign in again and retry.";
    case "governance_configuration_mutation_unavailable": return "This workspace's environments are managed from the desktop app. Create them there.";
    default: return "The environments could not be created. Nothing was changed; try again.";
  }
}
