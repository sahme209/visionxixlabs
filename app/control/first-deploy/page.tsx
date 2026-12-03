import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { FirstDeployClient } from "./FirstDeployClient";

export const metadata = { title: "Your first deploy · V19" };

/** Two-minute first deploy with sample data. Nothing in the workspace changes except one audit note when it finishes. */
export default async function FirstDeployPage() {
  const context = await currentContext();
  if (!context.isAuthenticated) redirect("/auth/signin?callbackUrl=/control/first-deploy");
  if (!context.organizationId) redirect("/control/workspaces");
  return (
    <div className="w-full min-w-0">
      <h1 className="text-2xl font-medium tracking-tight">Your first deploy, with sample data</h1>
      <p className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-400">About two minutes. Ship a sample service to staging, ask for production, see V19 refuse your own approval, approve as a second person and read the receipt. It uses sample people and a sample service; nothing is deployed and nothing in your workspace changes, apart from one audit note that you finished it.</p>
      <div className="mt-6"><FirstDeployClient /></div>
    </div>
  );
}
