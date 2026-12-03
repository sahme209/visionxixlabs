import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { CockpitPageHeader } from "@/components/cockpit/CockpitPageHeader";
import { NewAppWizard } from "@/components/cockpit/hosting/NewAppWizard";
import "@/components/cockpit/hosting.css";

export const dynamic = "force-dynamic";

/** /control/hosting/new?repo=<owner/name>&ref=<branch>: create an app (or open the existing one) and deploy the branch. */
export default async function NewHostedAppPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  const repo = /^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(one(params.repo)) ? one(params.repo) : "";
  const ref = /^[\w./-]{1,250}$/.test(one(params.ref)) && !one(params.ref).includes("..") ? one(params.ref) : "";
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect(`/auth/signin?callbackUrl=${encodeURIComponent(`/control/hosting/new${repo ? `?repo=${repo}${ref ? `&ref=${ref}` : ""}` : ""}`)}`);
  return (
    <div>
      <CockpitPageHeader title="New app" description="Point V19 at a repository, choose where it runs, and deploy. Every environment gets its own HTTPS address; every pull request gets a preview." />
      <NewAppWizard initialRepo={repo} initialRef={ref} />
    </div>
  );
}
