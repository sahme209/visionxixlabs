/**
 * The steps from a new workspace to its first deployment, worked out from real records:
 * a connected source host (GitHub App, GitLab or V19 Code repositories), at least one
 * environment, a recorded deployment and a second owner or admin (production needs an approver
 * other than the person deploying), or, in a one-person workspace, the owner approving their own
 * deploys (solo self-approval). A company workspace never counts self-approval as this step: it
 * stays open until a second owner or admin exists. The desktop Home checklist reads these same steps from
 * GET /api/desktop/setup, so both show the same progress.
 * Pure. A step is done only when its record exists; nothing is inferred.
 */
export interface FirstDeployFacts { sourceConnections: number; environments: number; deployments: number; /** People who can approve Production: its approver group's members, or accepted owners and admins. */ approvers: number;
  /** The same, without the person looking (who deploys and never approves their own deploy). Unset when unknown. */
  otherApprovers?: number;
  /** The owner is the workspace's only accepted member, so they may approve their own deploys after a fresh sign-in (solo self-approval). */
  soloOwner?: boolean;
  /** Set up "for a company" at sign-up. A company keeps "Add an approver" open until a second owner
   * or admin can approve production, even while the owner is still the only member. */
  company?: boolean }
export interface FirstDeployStep { id: "connect" | "environments" | "deploy" | "team"; title: string; detail: string; href: string; action: string; done: boolean }

export function firstDeploySteps(f: FirstDeployFacts): FirstDeployStep[] {
  return [
    { id: "connect", title: "Connect GitHub", detail: "Connect GitHub (or GitLab) so V19 can see your repositories and workflow runs.", href: "/control/setup#connect", action: "Connect GitHub", done: f.sourceConnections > 0 },
    { id: "environments", title: "Create environments", detail: "One click creates Staging and Production, and Production gets an approval rule. Moving from Harness or Octopus? Import a pipeline instead, with 6 months of free production services.", href: "/control/setup#environments", action: "Create environments", done: f.environments > 0 },
    { id: "deploy", title: "Deploy once", detail: "Install the desktop app, pick a repository and environment, and deploy with an approval and a receipt.", href: "/control/setup#deploy", action: "See how", done: f.deployments > 0 },
    f.soloOwner && f.approvers <= 1 && !f.company
      ? { id: "team", title: "Approve your own deploys", detail: "It's just you, so you approve your own production deploys after a fresh sign-in, recorded as self-approved. Once you invite someone, approvals come from a person other than the one deploying.", href: "/control/setup#team", action: "Invite a teammate", done: true }
      : { id: "team", title: "Add an approver", detail: "Users are free. Production approvals must come from someone other than the person deploying: invite an approver, who can approve but not deploy or change settings.", href: "/control/setup#team", action: "Invite an approver", done: (f.otherApprovers ?? f.approvers - 1) >= 1 },
  ];
}

/** The one step to do now: the first open step in order, or null when all are done. */
export const nextFirstDeployStep = (steps: readonly FirstDeployStep[]) => steps.find((s) => !s.done) ?? null;

/** Rough time for each step, shown beside the next action so it reads as small and doable. */
export const FIRST_DEPLOY_STEP_MINUTES: Record<FirstDeployStep["id"], number> = { connect: 1, environments: 1, deploy: 3, team: 1 };

/** Hidden once every step is done. */
export const showFirstDeploySteps = (steps: readonly FirstDeployStep[]) => steps.some((s) => !s.done);

/**
 * Three ways to start, by what a new workspace is most worried about. Each is an existing V19
 * capability and links to its guide; picking one changes nothing in the workspace. Shown beside
 * the first-deploy steps for every new workspace, personal or company.
 */
export interface StartingPoint { id: "agent" | "approve" | "watch"; title: string; detail: string; href: string }
export const STARTING_POINTS: readonly StartingPoint[] = [
  { id: "agent", title: "Guard my AI coding agent", detail: "Cursor, Claude Code, GitHub Copilot, Codex or your own agent asks V19 before a production change, and you approve the exact action.", href: "/docs/agent-gateway#connect" },
  { id: "approve", title: "Approve before production", detail: "Hold every production deployment until someone other than the person deploying approves it, with a receipt and a one-click way back.", href: "/docs/governance-approvals#rules" },
  { id: "watch", title: "Watch my cloud account", detail: "No code on AWS, Azure or Google Cloud. See production changes that were made outside your pipeline.", href: "/docs/audit-logs#changes-outside-v19" },
];
