import { decryptField } from "@/lib/security/fieldEncryption";
import { decryptSecretValue, encryptSecretValue } from "@/lib/security/customerKeyServer";
import { isSealedWebhookSecret, webhookSecretContext } from "@/lib/webhooks/webhookSecretContext";

export { isSealedWebhookSecret, webhookSecretContext };

/**
 * Outbound webhook signing secrets are sealed like V19 Secrets: bound to the workspace, and under the
 * workspace's own encryption key when it has one. Older secrets (plain, or `enc:v1:` from the field key)
 * still open; the next delivery rewrites them sealed (`encryptLegacySecret`), and setting up the
 * workspace's own key moves them too.
 */
export async function sealWebhookSecret(organizationId: string, secret: string): Promise<string> {
  return encryptSecretValue(organizationId, secret, webhookSecretContext(organizationId));
}

export async function openWebhookSecret(organizationId: string, stored: string): Promise<string> {
  if (!isSealedWebhookSecret(stored)) return decryptField(stored);
  return decryptSecretValue(organizationId, stored, webhookSecretContext(organizationId));
}
