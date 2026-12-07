import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { ChangesPanel } from "@/components/cockpit/ChangesPanel";

export const dynamic = "force-dynamic";

export default async function ChangesPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/changes");
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Changes</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Every change that can take production down, not only code. Config files, feature flags, secrets, firewall and access rules and database changes pass the same freezes, change tickets and approvals as a deployment, reach a small share of the fleet first, and stop on a failed health check. Changes found in your cloud audit logs that no V19 deployment or change explains are listed here so someone reviews each one.</p>
      <ChangesPanel />
    </div>
  );
}
