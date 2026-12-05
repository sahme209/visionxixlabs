import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { CockpitPageHeader } from "@/components/cockpit/CockpitPageHeader";
import { HostingOverview } from "@/components/cockpit/hosting/HostingOverview";
import { ManagedServerPanel } from "@/components/cockpit/hosting/ManagedServerPanel";
import "@/components/cockpit/hosting.css";

export const dynamic = "force-dynamic";

export default async function HostingPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/hosting");
  return (
    <div>
      <CockpitPageHeader
        title="Hosting"
        description="Run your apps on cloud servers you rent, through your V19 environments: builds from your repository, an HTTPS address per environment, a preview for every pull request, live logs, metrics and one-click rollback."
        howItWorks={<>
          <p>Add a server (any rented Linux VM) and run its one install command. The V19 agent on it connects out to V19 every few seconds; V19 never logs in to the server and holds no key for it.</p>
          <p>Create an app from a GitHub repository. Each deploy resolves a branch to one commit, applies the environment&apos;s rules (approvals, freezes, change tickets), then the server builds that commit from its Dockerfile (or pulls the image CI built), starts it, checks its health path and only then moves traffic. If the check fails, the previous version keeps serving.</p>
          <p>A commit is built once per server: promoting it or rolling back to it reuses that exact image. This is an early version; V19 is moving its own website onto it first.</p>
        </>}
      />
      <HostingOverview />
      <ManagedServerPanel />
    </div>
  );
}
