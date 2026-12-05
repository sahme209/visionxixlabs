import "server-only";
import { prisma } from "@/lib/db";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { createNetworkPolicyService } from "./networkPolicyService";

/** The workspace IP allow list, wired to the database and webhooks. */
export const networkPolicy = createNetworkPolicyService(prisma, {
  dispatch: (input) => dispatchWebhookEvent({ ...input, fireImmediately: true }),
});
