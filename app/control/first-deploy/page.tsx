import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { firstDeploySteps } from "@/lib/onboarding/firstDeploySteps";
import { readFirstDeployFacts } from "@/lib/onboarding/firstDeployFacts.server";
import { FirstDeployClient } from "./FirstDeployClient";

export const metadata = { title: "Your first deploy · V19" };
export const dynamic = "force-dynamic";

/** Guided first deploy with sample data, then the real steps from this workspace's own records. */
export default async function FirstDeployPage() {
  const context = await currentContext();
  if (!context.isAuthenticated) redirect("/auth/signin?callbackUrl=/control/first-deploy");
  if (!context.organizationId) redirect("/control/workspaces");
  const facts = await readFirstDeployFacts(String(context.organizationId), context.userId ? String(context.userId) : null);
  return (
    <div className="w-full min-w-0">
      <h1 className="text-2xl font-medium tracking-tight">See V19 govern a release, with sample data</h1>
      <p className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-400">Three short scenarios: an approved release, a bad release that rolls itself back, and a change freeze. Each ends with a tamper-evident receipt and the evidence an auditor would check. Sample service and people; nothing is deployed and nothing in your workspace changes, apart from one audit note the first time you finish.</p>
      <div className="mt-6"><FirstDeployClient steps={facts ? firstDeploySteps(facts) : null} /></div>
    </div>
  );
}
