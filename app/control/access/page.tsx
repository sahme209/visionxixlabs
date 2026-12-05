import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { PrivilegedAccessBoard } from "@/components/cockpit/PrivilegedAccessBoard";
import { AccessReviewsBoard } from "@/components/cockpit/AccessReviewsBoard";

export const dynamic = "force-dynamic";

/**
 * /control/access — just-in-time privileged access and access review campaigns. Everyone can ask for
 * time-limited access here; owners and admins also decide requests, review break-glass use, set the
 * policy and run access reviews.
 */
export default async function AccessPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/access");
  const isAdmin = isAdminOrOwner({ email: context.email, roles: context.roles });
  return (
    <div className="space-y-12">
      <div>
        <h1 className="text-3xl font-semibold tracking-[-0.045em]">Privileged access</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Nobody needs standing admin rights. Ask for a higher role for a limited time with a reason; another owner or admin approves it, it applies to the cockpit and the desktop app, and it ends on its own. Break-glass access, when allowed, starts at once and is reviewed afterwards. Every request, decision and review is in the audit log, and API keys never get an elevation.</p>
      </div>
      <PrivilegedAccessBoard />
      {isAdmin && (
        <section aria-labelledby="access-reviews" className="border-t border-white/[0.07] pt-10">
          <h2 id="access-reviews" className="text-2xl font-semibold tracking-[-0.03em]">Access reviews</h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Certify who still needs access. V19 lists every member with their role and last activity and recommends what to keep. Decide for each person, then complete the review to apply removals and role changes and get a certification report signed with V19&apos;s published key, ready for your auditor.</p>
          <div className="mt-6"><AccessReviewsBoard /></div>
        </section>
      )}
    </div>
  );
}
