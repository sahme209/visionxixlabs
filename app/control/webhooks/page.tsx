import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { WebhooksBoard } from "@/components/cockpit/WebhooksBoard";
import { WebhookHealth } from "@/components/cockpit/WebhookHealth";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { webhookHealth } from "@/lib/webhooks/webhookHealth";
import { readWebhookHealthFacts } from "@/lib/webhooks/webhookHealthFacts";

export const dynamic = "force-dynamic";

export default async function WebhooksPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/webhooks");
  const canManage = isAdminOrOwner({ email: context.email, roles: context.roles });
  const healthFacts = canManage ? await readWebhookHealthFacts(String(context.organizationId)) : null;
  const healthScene = healthFacts ? webhookHealth(healthFacts, new Date()) : null;
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Webhooks</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Send signed V19 events to your own service, an automation tool or an incident tool. Deliveries are signed V19 JSON, except to a Discord, Google Chat or Slack incoming-webhook address, which gets a short readable message in that tool's format so events land straight in a channel. Choose the events each address receives. Every delivery is signed with a secret shown once when you add the webhook. Only public https addresses are accepted, and a webhook that keeps failing is switched off automatically.</p>
      {healthScene && <WebhookHealth scene={healthScene} />}
      <WebhooksBoard />
    </div>
  );
}
