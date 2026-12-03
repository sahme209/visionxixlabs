import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { HostingBoard } from "@/components/cockpit/HostingBoard";

export const dynamic = "force-dynamic";

export default async function HostingPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/hosting");
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Hosting</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Run your apps on rented cloud servers through your V19 environments. Add a server, install the agent with one command, then say which repository runs there in each environment. Deploys, approvals, promotion and rollback work exactly as for any other target. Each server gets HTTPS certificates automatically. This is an early version: one server can run several apps. V19 is moving its own website onto it first, before it is offered more widely.</p>
      <HostingBoard />
    </div>
  );
}
