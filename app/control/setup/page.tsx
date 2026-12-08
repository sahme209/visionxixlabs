import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { readFirstDeploy, readFirstDeployFacts, readSetupDetails } from "@/lib/onboarding/firstDeployFacts.server";
import { evidencePackHref } from "@/lib/onboarding/firstReceipt";
import { FirstReceiptCard } from "@/components/cockpit/FirstReceiptCard";
import { buildSetupGuide } from "@/lib/onboarding/setupGuide";
import { SetupGuideClient } from "./SetupGuideClient";

export const metadata = { title: "Set up V19" };
export const dynamic = "force-dynamic";

/** The four steps from a new workspace to a governed production deploy, each with its own records and the action that completes it. */
export default async function SetupPage() {
  const context = await currentContext();
  if (!context.isAuthenticated) redirect("/auth/signin?callbackUrl=/control/setup");
  if (!context.organizationId) redirect("/control/workspaces");
  if (!context.roles.length) return <p role="alert" className="text-sm text-zinc-300">A current workspace membership is required. Refresh to verify access.</p>;
  const organizationId = String(context.organizationId);
  const viewer = context.userId ? String(context.userId) : null;
  const [facts, details, firstDeploy] = await Promise.all([readFirstDeployFacts(organizationId, viewer), readSetupDetails(organizationId, viewer), readFirstDeploy(organizationId)]);
  const canManage = isAdminOrOwner({ email: context.email, roles: context.roles });
  return (
    <div className="w-full min-w-0">
      <h1 className="text-2xl font-medium tracking-tight">Set up V19</h1>
      <p className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-400">Four steps from an empty workspace to a production deploy that is approved and leaves a receipt: by a second person, or by you after a fresh sign-in while it's just you. Each step is marked done only when its record exists in this workspace.</p>
      {facts ? (
        <SetupGuideClient guide={buildSetupGuide(facts, details)} environments={details?.environments.map((e) => e.name) ?? []} canManage={canManage} isOwner={context.roles.includes("owner")} candidates={details?.candidates ?? []} firstReceipt={firstDeploy && evidencePackHref(firstDeploy) ? <FirstReceiptCard deploy={firstDeploy} headingLevel={3} /> : null} />
      ) : (
        <p role="alert" className="mt-6 rounded-xl bg-[#111111] p-4 text-[13px] text-zinc-300">Setup progress could not be read just now, so no step is shown as done or undone. Refresh to try again.</p>
      )}
    </div>
  );
}
