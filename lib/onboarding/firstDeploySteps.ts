/**
 * The steps from a new workspace to its first deployment, worked out from real records:
 * a connected service, at least one environment, a recorded deployment and a second member.
 * Pure. A step is done only when its record exists; nothing is inferred.
 */
export interface FirstDeployFacts { activeIntegrations: number; environments: number; deployments: number; members: number }
export interface FirstDeployStep { id: "connect" | "environments" | "deploy" | "team"; title: string; detail: string; href: string; action: string; done: boolean }

export function firstDeploySteps(f: FirstDeployFacts): FirstDeployStep[] {
  return [
    { id: "connect", title: "Connect your code", detail: "Connect GitHub or GitLab so V19 can see your repositories and workflow runs.", href: "/control/integrations", action: "Connect a service", done: f.activeIntegrations > 0 },
    { id: "environments", title: "Add your environments", detail: "Moving from Harness or Octopus? Paste a pipeline and V19 creates them, with 6 months of free production services.", href: "/control/import", action: "Import or add environments", done: f.environments > 0 },
    { id: "deploy", title: "Run your first deployment", detail: "Install the desktop app, pick a repository and environment, and deploy with an approval and a receipt.", href: "/docs/getting-started#workflow", action: "See how", done: f.deployments > 0 },
    { id: "team", title: "Invite a teammate", detail: "Users are free. Add a reviewer so production changes get a second pair of eyes.", href: "/control/members", action: "Invite", done: f.members > 1 },
  ];
}

/** Hidden once every step is done. */
export const showFirstDeploySteps = (steps: readonly FirstDeployStep[]) => steps.some((s) => !s.done);
