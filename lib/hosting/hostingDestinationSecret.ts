import { decryptField } from "@/lib/security/fieldEncryption";
import { decryptSecretValue, encryptSecretValue } from "@/lib/security/customerKeyServer";
import { hostingDestinationContext, isSealedHostingDestination, type HostingDestinationColumn } from "@/lib/hosting/hostingDestinationContext";

export { hostingDestinationContext, isSealedHostingDestination };

/**
 * Hosting alert destinations (Slack URL, webhook URL and signing secret) and log drain URL and secret are sealed
 * like V19 Secrets: bound to the workspace, app and setting, and under the workspace's own encryption key when it
 * has one. Older values (`enc:v1:` from the field key) still open; the next save rewrites them, and setting up the
 * workspace's own key moves them too.
 */
export async function sealHostingDestination(organizationId: string, appId: string, column: HostingDestinationColumn, key: string, value: string): Promise<string> {
  return encryptSecretValue(organizationId, value, hostingDestinationContext(organizationId, appId, column, key));
}

/** Null when absent or unreadable (for example the workspace's own key is unreachable); delivery then skips it. */
export async function openHostingDestination(organizationId: string, appId: string, column: HostingDestinationColumn, key: string, stored: string | null): Promise<string | null> {
  if (!stored) return null;
  try {
    if (!isSealedHostingDestination(stored)) return decryptField(stored);
    return await decryptSecretValue(organizationId, stored, hostingDestinationContext(organizationId, appId, column, key));
  } catch { return null; }
}
