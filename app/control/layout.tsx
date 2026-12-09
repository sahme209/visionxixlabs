import { distinctWorkspaceLabels, readWorkspaceNames, readWorkspaceOwnerNames, workspaceDisplayLabel } from "@/lib/workspace/workspaceNames";
import { isPlatformAdmin } from "@/lib/auth/platformAdmin";
import { backOfficeEntryUrl } from "@/lib/backOffice/backOfficeKernel";
import "@/components/cockpit/cockpit.css";
import "@/components/cockpit/setupAssist.css";
import { headers } from "next/headers";
import type { Metadata } from "next";
import { cockpitPageTitle } from "@/lib/cockpit/pageTitle";
import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { CockpitShell } from "@/components/cockpit/CockpitShell";
import { prisma } from "@/lib/db";
import { deriveWorkspaceIdFromEmail } from "@/lib/auth/workspaceId";
import { readReviewQueue } from "@/lib/cockpit/reviewQueue";
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: { absolute: cockpitPageTitle((await headers()).get("x-axiom-cockpit-path")) } };
}
export default async function ControlLayout({children}: {children: React.ReactNode}) {
  const context = await currentContext();
  if (!context.isAuthenticated || !context.email) {
    const path = (await headers()).get("x-axiom-cockpit-path");
    const target = path && (path === "/control" || path.startsWith("/control/") || path.startsWith("/control?")) ? path : "/control";
    redirect(`/auth/signin?callbackUrl=${encodeURIComponent(target)}`);
  }
  let workspaceOptions: { id: string; label: string; role: string }[] = [];
  if (context.sessionUserId) {
    try {
      const memberships = await prisma.orgMembership.findMany({ where: { userId: String(context.sessionUserId), acceptedAt: { not: null } }, select: { organizationId: true, role: true }, orderBy: { createdAt: "asc" } });
      const personal = String(deriveWorkspaceIdFromEmail(context.email));
      const names = await readWorkspaceNames(memberships.map(member => member.organizationId));
      const labelled = memberships.map(member => ({ id: member.organizationId, label: workspaceDisplayLabel(member.organizationId, names, String(personal)), role: member.role }));
      const repeated = labelled.filter((o, i) => labelled.some((p, j) => j !== i && p.label === o.label)).map(o => o.id);
      workspaceOptions = repeated.length ? distinctWorkspaceLabels(labelled, await readWorkspaceOwnerNames(repeated), String(personal)) : labelled;
    } catch { /* Unverified choices are never offered. Membership checks still fail closed. */ }
  }
  // Best-effort: the bell in the top bar hides itself if these counts cannot be read.
  // Unchecked security alerts only for owners and admins (membership role, the last in the list), who alone can see them.
  const membershipRole = context.roles[context.roles.length - 1];
  const reviewQueue = context.organizationId ? await readReviewQueue(String(context.organizationId), new Date(), { securityAlerts: membershipRole === "owner" || membershipRole === "admin" }).catch(() => undefined) : undefined;
  return <CockpitShell backOfficeHref={isPlatformAdmin(context.email) ? backOfficeEntryUrl(process.env, "/founder", "") ?? undefined : undefined} reviewQueue={reviewQueue} workspaceOptions={workspaceOptions} currentWorkspace={String(context.organizationId ?? "")} email={context.email} workspace={workspaceOptions.find(option => option.id === String(context.organizationId ?? ""))?.label ?? context.workspaceLabel} roles={context.roles}>{context.organizationId ? children : context.networkBlocked ? <section className="max-w-xl rounded-lg border border-white/10 p-4"><h1>This workspace isn&apos;t available from this network</h1><p className="mt-2 text-sm text-zinc-400">Its owners only allow access from approved networks, and you&apos;re connecting from {context.networkBlocked.ip ?? "an address V19 couldn't read"}. Connect from your company network or VPN and reload, or use the workspace selector to open another workspace. Your sign-in is unchanged.</p></section> : <section className="max-w-xl rounded-lg border border-white/10 p-4"><h1>Choose an available workspace</h1><p className="mt-2 text-sm text-zinc-400">Access to the previously selected workspace could not be verified. Use the workspace selector to open a workspace where your membership is active.</p></section>}</CockpitShell>;
}
