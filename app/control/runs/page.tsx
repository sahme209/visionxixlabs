/**
 * /control/runs — live pipeline run map. Every stage, job, duration and artifact of a
 * GitHub Actions run, with gated stages approved or rejected here in V19.
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { CockpitPageHeader } from "@/components/cockpit/CockpitPageHeader";
import { PipelineRunMap } from "@/components/cockpit/PipelineRunMap";
import { PipelineSpeedCard } from "@/components/cockpit/PipelineSpeedCard";
import { DeployLaneBoard } from "@/components/cockpit/DeployLaneBoard";

export const metadata: Metadata = { title: "Runs · V19" };
export const dynamic = "force-dynamic";

export default async function RunsPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/runs");
  const canDecide = context.sessionUserId ? await authorizedForOrganization(String(context.sessionUserId), String(context.organizationId), true) : false;
  return (
    <div>
      <CockpitPageHeader
        title="Runs"
        description="See who is deploying where right now, watch every pipeline run live, and approve or reject gated stages without leaving V19."
        howItWorks={<>
          <p>Who&apos;s deploying: every environment, who holds it and who is waiting. With one deploy at a time on, V19 deploys and GitHub Actions runs (through the V19 App as the environment&apos;s deployment protection rule) take turns in the order they asked, across every repository; rollbacks go first in line. A finished run frees the environment and the next one goes. Each environment keeps a timeline of who did what, when, and V19 raises a conflict when deploys may have run over each other.</p>
          <p>Builds keep running on your CI (GitHub Actions today). V19 reads each run through your V19 GitHub App with a token scoped to that one repository, and lays the stages out from the workflow file at the run&apos;s exact commit.</p>
          <p>Open a job to see every step with its status and time, its own log (live while it runs), the errors and warnings GitHub flagged, and what it is waiting for when it is queued. A job that calls a reusable workflow is shown as that workflow&apos;s own jobs, grouped under the caller.</p>
          <p>The blue line is the critical path: the chain of stages that decides how long the run takes. Failed stages show the step that failed right on the map.</p>
          <p>Evidence chips show what each stage proved (tests, scans, SBOM, signing, provenance), read from job, step and artifact names. A gated stage carries a tab with its approval state.</p>
          <p>Pipeline speed: for the last 7 days, the time from push to result split into waiting to start (a free runner or a GitHub environment review) and running, plus how long V19 approvals waited. Runs a newer push had already replaced before they started, and repeat builds of the same commit, are runner time V19 can give back; owners and admins can cancel replaced runs that are still queued. All of it comes from GitHub&apos;s own timestamps.</p>
          <p>Gates: when a job asks V19 for permission, owners and admins decide here with the same rules as the Agent gateway (separation of duties, two-person lanes, expiry). GitHub environment reviews can be answered here once the V19 App is added as a deployment protection rule on that environment. Every decision is in the audit trail.</p>
        </>}
      />
      <DeployLaneBoard />
      <PipelineSpeedCard canCancel={canDecide} />
      <PipelineRunMap canDecide={canDecide} />
    </div>
  );
}
