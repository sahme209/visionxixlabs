import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { FlagsPanel } from "@/components/cockpit/FlagsPanel";

export const dynamic = "force-dynamic";

export default async function FlagsPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/flags");
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Flags</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Feature flags served by V19, read by your app through OpenFeature. Turning a flag on in production is a governed change: it passes the environment&apos;s freezes, change window and approvals, reaches a small share first, and goes back off on its own when a health signal says the environment is unhealthy. Already on LaunchDarkly or Unleash? Keep it: those connections keep working under Integrations, and every change here also appears in <a href="/control/changes" className="underline underline-offset-4 hover:text-zinc-200">Changes</a>.</p>
      <FlagsPanel />
    </div>
  );
}
