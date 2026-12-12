import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { CockpitPageHeader } from "@/components/cockpit/CockpitPageHeader";
import { WatchPanel } from "@/components/cockpit/watch/WatchPanel";
import { LiveTruthSettings } from "@/components/cockpit/watch/LiveTruthSettings";
import { ProductionGuardPanel } from "@/components/cockpit/watch/ProductionGuardPanel";
import { KubernetesLive } from "@/components/cockpit/watch/KubernetesLive";

export const dynamic = "force-dynamic";

/** V19 Watch: V19's own release-health signal, beside the monitoring tools a workspace already connects. */
export default async function WatchPage({ searchParams }: { searchParams: Promise<{ app?: string }> }) {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/watch");
  const { app } = await searchParams;
  return (
    <div>
      <CockpitPageHeader
        title="Watch"
        description="V19's own release health: checks on your service every few minutes, failures and speed for each release, and an optional automatic rollback when a new release fails."
        howItWorks={<>
          <p>Add a service (a repository deployed to an environment) and one or more HTTPS checks. Every check result is tied to the release that was live when it ran, so each release gets its own failures and p95. For a V19 Hosting app, real requests, server errors and latency count too.</p>
          <p>The verdict is Healthy, Degraded, Failing or Not enough data yet. Failing means a check failed its last two runs, half the runs failed, or 5% or more of real requests returned server errors (at least twice the release before). Slower answers alone mark a release Degraded and never roll it back.</p>
          <p>When a new release fails within its watch window, Watch can tell you (webhook <span className="font-mono">deployment.watch_failing</span> and the audit log) or start the rollback to the last good release as the person who turned it on. It is the same governed rollback as the Rollback button: approvals, change tickets and freezes still apply.</p>
          <p>The production guard at the top turns this into a standard for each production environment: deploys there need a watched release, the same commit proven below production for a soak time, a production that isn&apos;t already failing, and someone on call. Rollbacks are never held.</p>
          <p>Kubernetes: the V19 Kubernetes agent, installed with Helm, reports every object's health from inside the cluster and V19 compares each one with the manifest it approved. Outbound only, read-only, never Secrets.</p>
          <p>Your monitoring tools (Datadog, Grafana, Checkly and others in Integrations) stay connected and keep feeding release health. Watch is an extra option beside them. Pipelines and other tools read the same verdict from <span className="font-mono">GET /api/v1/watch/signal</span>.</p>
        </>}
      />
      <ProductionGuardPanel />
      <WatchPanel prefillAppId={typeof app === "string" ? app : null} />
      <LiveTruthSettings />
      <KubernetesLive />
    </div>
  );
}
