import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { TenantsPanel } from "@/components/cockpit/TenantsPanel";

export const dynamic = "force-dynamic";

export default async function TenantsPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/tenants");
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Tenants</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Customers you run dedicated environments for. Onboard a tenant and its environments in one step; they are tagged with the tenant and its rollout ring, so approvals, change tickets, windows, variable sets and ring-by-ring rollouts apply to them like any other environment. See what each tenant runs now.</p>
      <TenantsPanel />
    </div>
  );
}
