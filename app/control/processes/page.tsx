import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { DeployProcessEditor } from "@/components/cockpit/DeployProcessEditor";

export const dynamic = "force-dynamic";

export default async function DeployProcessesPage({ searchParams }: { searchParams: Promise<{ process?: string }> }) {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/processes");
  const { process } = await searchParams;
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Deploy processes</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">The steps a deploy runs, in order: scripts, health checks, waits and manual interventions, in parallel or one after another, only in the environments you choose. Steps hand values to later steps as outputs, checked when you save. Every version is kept, and a change to what runs in production waits for that environment&apos;s approval.</p>
      <DeployProcessEditor initialSlug={typeof process === "string" && process ? process : null} />
    </div>
  );
}
