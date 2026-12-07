import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { SecretsPanel } from "@/components/cockpit/SecretsPanel";

export const dynamic = "force-dynamic";

export default async function SecretsPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/secrets");
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Secrets</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Secrets kept by V19 and handed only to the workloads that need them. Changing one in production is a governed change, like a deployment: it passes the environment&apos;s freezes, change window and approvals, and appears in <a href="/control/changes" className="underline underline-offset-4 hover:text-zinc-200">Changes</a>. Every deployment, hosting app, batch flow and test job records the exact version it received, so you can see which releases ran with which value and when a rotation is really finished. Nobody can read a value back, not even an owner. Already on Vault, AWS Secrets Manager, Doppler or 1Password? Keep it: variables can point at those with <code>secret://</code> references.</p>
      <SecretsPanel />
    </div>
  );
}
