import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { PrivilegedAccessBoard } from "@/components/cockpit/PrivilegedAccessBoard";
import { AccessReviewsBoard } from "@/components/cockpit/AccessReviewsBoard";
import { PrivilegedAccessHealth } from "@/components/cockpit/PrivilegedAccessHealth";
import { privilegedAccessHealth } from "@/lib/iam/privilegedAccessHealth";
import { readPrivilegedAccessHealthFacts } from "@/lib/iam/privilegedAccessHealthFacts";

export const dynamic = "force-dynamic";

/**
 * /control/access — just-in-time privileged access and access review campaigns. Everyone can ask for
 * time-limited access here; owners and admins also decide requests, review break-glass use, set the
 * policy and run access reviews.
 */
export default async function AccessPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = (await searchParams) ?? {};
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/access");
  const isAdmin = isAdminOrOwner({ email: context.email, roles: context.roles });
  // People who keep Owner or Admin all the time, for the "Always on" rail; a failed read hides only that rail.
  const standing = isAdmin ? await prisma.orgMembership.count({ where: { organizationId: context.organizationId, role: { in: ["owner", "admin"] } } }).catch(() => null) : null;
  // Is the control working (break-glass reviewed, reviews on time)? null (unreadable) hides the panel.
  const healthFacts = isAdmin ? await readPrivilegedAccessHealthFacts(context.organizationId) : null;
  const health = healthFacts ? privilegedAccessHealth(healthFacts, new Date()) : null;
  return (
    <div className="w-full min-w-0">
      <div className="mb-4">
        <h1>Privileged access</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Nobody needs standing admin rights. Ask for a higher role for a limited time with a reason; another owner or admin approves it, it applies to the cockpit and the desktop app, and it ends on its own. Break-glass access, when allowed, starts at once and is reviewed afterwards. Every request, decision and review is in the audit log, and API keys never get an elevation.</p>
      </div>
      {health ? <PrivilegedAccessHealth scene={health}/> : null}
      <PrivilegedAccessBoard key={typeof sp.tab === "string" ? sp.tab : "mine"} initialTab={typeof sp.tab === "string" ? sp.tab : undefined} standing={standing} reviews={isAdmin ? (
        <section aria-labelledby="access-reviews">
          <h2 id="access-reviews" className="text-[15px] font-medium text-zinc-100">Access reviews</h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-zinc-400">Certify who still needs access. Completing a review applies the removals and role changes and gives you a certification report signed with V19&apos;s published key, ready for your auditor.</p>
          <div className="mt-4"><AccessReviewsBoard /></div>
        </section>
      ) : undefined} />
    </div>
  );
}
