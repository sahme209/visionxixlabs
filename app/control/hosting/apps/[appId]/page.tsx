import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { AppPage } from "@/components/cockpit/hosting/AppPage";
import "@/components/cockpit/hosting.css";

export const dynamic = "force-dynamic";

/** /control/hosting/apps/<id>?tab=deployments|previews|logs|domains|environment|metrics|settings&deploy=<branch> */
export default async function HostedAppPage({ params, searchParams }: { params: Promise<{ appId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { appId } = await params;
  const query = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect(`/auth/signin?callbackUrl=${encodeURIComponent(`/control/hosting/apps/${appId}`)}`);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(appId)) redirect("/control/hosting");
  const deploy = /^[\w./-]{1,250}$/.test(one(query.deploy)) && !one(query.deploy).includes("..") ? one(query.deploy) : "";
  return <AppPage appId={appId} initialTab={one(query.tab)} initialDeployRef={deploy} notice={one(query.notice).slice(0, 300)} initialRollout={/^[A-Za-z0-9_-]{1,64}$/.test(one(query.rollout)) ? one(query.rollout) : null} />;
}
