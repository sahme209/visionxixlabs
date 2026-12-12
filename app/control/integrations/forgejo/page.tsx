import Link from "next/link";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { CodePathRail } from "@/components/cockpit/CodePathRail";
import { ForgejoConnectionPanel } from "@/components/cockpit/ForgejoConnectionPanel";
import { ForgejoMergeChecks } from "@/components/cockpit/ForgejoMergeChecks";
import { ForgejoConversationRule } from "@/components/cockpit/ForgejoConversationRule";
import { ForgejoUpToDateRule } from "@/components/cockpit/ForgejoUpToDateRule";
import { ForgejoCommitRules } from "@/components/cockpit/ForgejoCommitRules";
import { ForgejoNameRules } from "@/components/cockpit/ForgejoNameRules";
import { ForgejoDeployRule } from "@/components/cockpit/ForgejoDeployRule";
import { ForgejoFileRules } from "@/components/cockpit/ForgejoFileRules";
import { ForgejoSecretRule } from "@/components/cockpit/ForgejoSecretRule";
import { ForgejoDependencyRule } from "@/components/cockpit/ForgejoDependencyRule";
import { ForgejoReleaseTagRule } from "@/components/cockpit/ForgejoReleaseTagRule";
import { ForgejoRuleTrials } from "@/components/cockpit/ForgejoRuleTrials";
import { ForgejoMergeExceptions } from "@/components/cockpit/ForgejoMergeExceptions";
import { ForgejoMoveRepository } from "@/components/cockpit/ForgejoMoveRepository";
import { currentContext } from "@/lib/auth/currentContext";
import { panelOrder, type Panel } from "@/lib/integrations/forgejo/codePath";
import { readCodePath } from "@/lib/integrations/forgejo/codePathRun";

export const dynamic = "force-dynamic";

const PANEL_TITLE: Record<Panel, string> = { connect: "Your server", move: "Move a repository", hold: "Merge check" };

/**
 * Cockpit home for V19 Code: the workspace's own Forgejo / Gitea server and the path from GitHub to
 * it. The panels talk to /api/dashboard/forgejo-connection and /api/dashboard/forgejo-move, which
 * enforce owner/admin themselves.
 */
export default async function ForgejoIntegrationPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/integrations/forgejo");
  const canManage = context.roles.some((role) => role === "owner" || role === "admin");
  const path = canManage ? await readCodePath(context.organizationId) : null;
  const moveMode = path?.next === "move" ? "move" : "rehearsal";

  const panels: Record<Panel, ReactNode> = {
    connect: <ForgejoConnectionPanel />,
    move: <ForgejoMoveRepository initialMode={moveMode} />,
    hold: <><ForgejoMergeChecks /><ForgejoConversationRule /><ForgejoUpToDateRule /><ForgejoCommitRules /><ForgejoNameRules /><ForgejoDeployRule /><ForgejoFileRules /><ForgejoSecretRule /><ForgejoDependencyRule /><ForgejoReleaseTagRule /><ForgejoRuleTrials /><ForgejoMergeExceptions /></>,
  };

  return (
    <section className="w-full max-w-3xl">
      <Link href="/control/integrations" className="text-sm text-zinc-300 underline underline-offset-4">Back to Integrations</Link>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight">V19 Code</h1>
      <p className="mt-2 text-sm"><Link href="/control/code" className="text-zinc-200 underline underline-offset-4">Open Code</Link> <span className="text-zinc-500">to browse repositories and review, approve and merge pull requests.</span></p>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
        Your own Git server, run on Forgejo. Connect it, rehearse a move, move a repository, and V19 holds its pull requests to
        your deploy rules before they merge. GitHub stays connected as before and keeps a backup copy of anything you move.
      </p>
      <div className="mt-6">
        {canManage ? (
          <>
            {path && <CodePathRail path={path} />}
            {panelOrder(path).map(({ panel, folded }) => (
              <div key={panel} id={panel} className="scroll-mt-28">
                {folded ? (
                  <details className="group mb-6 rounded-2xl border border-white/6 bg-white/[0.015]">
                    <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-2 gap-y-1 p-4 text-[12px]">
                      <span className="font-semibold text-zinc-100">{PANEL_TITLE[panel]}</span>
                      <span className="text-emerald-300">Done</span>
                      <span className="text-zinc-400">{folded}</span>
                      <span className="ml-auto text-zinc-400 group-open:hidden">Show</span>
                    </summary>
                    <div className="px-4 pb-1">{panels[panel]}</div>
                  </details>
                ) : panels[panel]}
              </div>
            ))}
          </>
        ) : (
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
