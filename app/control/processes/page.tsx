import Link from "next/link";
import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { DeployProcessEditor } from "@/components/cockpit/DeployProcessEditor";
import { DeployReleases } from "@/components/cockpit/DeployReleases";

export const dynamic = "force-dynamic";

type Search = { process?: string; tab?: string; version?: string };

export default async function DeployProcessesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/processes");
  const { process, tab, version } = await searchParams;
  const releases = tab === "releases";
  const one = (v: unknown) => (typeof v === "string" && v ? v : null);
  const tabClass = (on: boolean) => `rounded-full px-3 py-1.5 text-sm ${on ? "bg-white/10 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`;
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Deploy processes</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">The steps a deploy runs, in order: scripts, health checks, waits and manual interventions, in parallel or one after another, only in the environments you choose. Steps hand values to later steps as outputs, checked when you save. Every version is kept, and a change to what runs in production waits for that environment&apos;s approval. Releases pin a version and a commit and move through a lifecycle on proof.</p>
      <nav aria-label="Deploy processes" className="mt-5 flex gap-2">
        <Link href="/control/processes" aria-current={!releases ? "page" : undefined} className={tabClass(!releases)}>Processes</Link>
        <Link href="/control/processes?tab=releases" aria-current={releases ? "page" : undefined} className={tabClass(releases)}>Releases and lifecycles</Link>
      </nav>
      {releases
        ? <DeployReleases initialProcess={one(process)} initialVersion={one(version)} />
        : <DeployProcessEditor initialSlug={one(process)} />}
    </div>
  );
}
