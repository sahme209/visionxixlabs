import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { RunnersPanel } from "@/components/cockpit/runners/RunnersPanel";
import { HostedRunnersPanel } from "@/components/cockpit/runners/HostedRunnersPanel";
import { PipelineEditor } from "@/components/cockpit/runners/PipelineEditor";
import { Runway } from "@/components/cockpit/Runway";
import { readRunway } from "@/lib/ci/runwayRead";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";

export const dynamic = "force-dynamic";

/** V19 Runner: run a repository's tests on your own server and post the result to GitHub as v19/tests. */
export default async function RunnersPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/runners");
  const runway = await readRunway(context.organizationId);
  // The same permission the runners route checks before it queues a run again.
  const canRerun = context.roles.some((role) => hasPermission(role as OrgRole, "actions:apply"));
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Runners</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Run your tests on your own server instead of GitHub Actions. Add <span className="font-mono text-zinc-300">.v19/ci.json</span> to a repository and every pull request from the same repository, and every push to its default branch, runs here. V19 posts the result on GitHub as <span className="font-mono text-zinc-300">v19/tests</span>, and the V19 merge check counts it like any other test. Pull requests from forks never run on your server.</p>
      {runway ? <Runway data={runway} canRerun={canRerun} /> : null}
      <RunnersPanel />
      <HostedRunnersPanel />
      <PipelineEditor />
    </div>
  );
}
