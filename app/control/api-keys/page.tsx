import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { ApiKeysManager } from "@/components/cockpit/ApiKeysManager";
import { ServiceAccounts } from "@/components/cockpit/ServiceAccounts";

export const dynamic = "force-dynamic";

/** /control/api-keys — workspace owners/admins mint and revoke scoped, expiring API keys (agent gateway, CI). */
export default async function ApiKeysPage() {
  const ctx = await currentContext();
  if (ctx.isAuthenticated && !ctx.organizationId) redirect("/control/workspaces");
  if (!ctx.isAuthenticated || !ctx.organizationId) redirect("/auth/signin?callbackUrl=%2Fcontrol%2Fapi-keys");
  const canManage = ctx.sessionUserId ? await authorizedForOrganization(String(ctx.sessionUserId), String(ctx.organizationId), true) : false;
  return (
    <div>
      <h1>API keys</h1>
      <p className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-400">Keys let AI agents (through the MCP gateway) and CI pipelines (through <code className="font-mono">vxl ask</code>) ask V19 before acting. Keys get only the permissions you tick (two governance permissions are ticked to start); the list below says what each one allows. They always expire. Whoever creates a key cannot approve requests made with it while the workspace has another owner or admin; a workspace's only owner or admin can, and that decision is marked in the audit log.</p>
      {canManage ? <><ApiKeysManager /><ServiceAccounts /></> : <div role="alert" className="cockpit-notice mt-4"><p>Only workspace owners and admins can manage API keys.</p></div>}
    </div>
  );
}
