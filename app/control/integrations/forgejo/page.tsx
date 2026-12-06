import Link from "next/link";
import { redirect } from "next/navigation";
import { ForgejoConnectionPanel } from "@/components/cockpit/ForgejoConnectionPanel";
import { ForgejoMergeChecks } from "@/components/cockpit/ForgejoMergeChecks";
import { ForgejoMoveRepository } from "@/components/cockpit/ForgejoMoveRepository";
import { currentContext } from "@/lib/auth/currentContext";

export const dynamic = "force-dynamic";

/**
 * Cockpit home for V19 Code: the workspace's own Forgejo / Gitea server and
 * the standby copies of GitHub repositories kept on it. The panel talks to
 * /api/dashboard/forgejo-connection, which enforces owner/admin itself.
 */
export default async function ForgejoIntegrationPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/integrations/forgejo");
  const canManage = context.roles.some((role) => role === "owner" || role === "admin");

  return (
    <section className="w-full max-w-3xl">
      <Link href="/control/integrations" className="text-sm text-zinc-300 underline underline-offset-4">Back to Integrations</Link>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight">V19 Code</h1>
      <p className="mt-2 text-sm"><Link href="/control/code" className="text-zinc-200 underline underline-offset-4">Open Code</Link> <span className="text-zinc-500">to browse repositories and review, approve and merge pull requests.</span></p>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
        Your own Git server, run on Forgejo. Connect it to give V19 repository context from it, to hold pull requests to
        your deploy rules before they merge, and to watch the standby copies of your GitHub repositories, so your team can
        keep working if GitHub is down or an account is locked. GitHub stays connected as before.
      </p>
      <div className="mt-6">
        {canManage ? <><ForgejoConnectionPanel /><ForgejoMergeChecks /><ForgejoMoveRepository /></> : (
          <p role="note" className="text-sm text-zinc-300">Only workspace owners and admins can connect a server or see its standby copies.</p>
        )}
      </div>
      <p className="mt-2 text-xs leading-5 text-zinc-500">
        Opening this page runs a fresh read-only check against the server. Standby copies only pull from GitHub, and the merge check only
        writes its own commit status. Code reaches GitHub from V19 Code only after a person moves a repository here, through the push
        mirror that move sets up. V19 merges or comments only when a person does it in Code,
        and records their name.
      </p>
    </section>
  );
}
