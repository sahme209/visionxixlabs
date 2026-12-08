import { decryptField } from "@/lib/security/fieldEncryption";
import { decryptSecretValue, encryptSecretValue } from "@/lib/security/customerKeyServer";
import { hostingDatabasePasswordContext, isSealedHostingDatabasePassword } from "@/lib/hosting/hostingDatabasePasswordContext";

export { hostingDatabasePasswordContext, isSealedHostingDatabasePassword };

/**
 * V19 Hosting database passwords are sealed like V19 Secrets: bound to the workspace and the database's slug, and
 * under the workspace's own encryption key when it has one. Older `enc:v1:` passwords still open and move when the
 * workspace sets up its own key.
 */
export async function sealHostingDatabasePassword(organizationId: string, slug: string, password: string): Promise<string> {
  return encryptSecretValue(organizationId, password, hostingDatabasePasswordContext(organizationId, slug));
}

/** Null when unreadable (for example the workspace's own key is unreachable); the database is then left as it is. */
export async function openHostingDatabasePassword(organizationId: string, slug: string, stored: string): Promise<string | null> {
  try {
    if (!isSealedHostingDatabasePassword(stored)) return decryptField(stored);
    return await decryptSecretValue(organizationId, stored, hostingDatabasePasswordContext(organizationId, slug));
  } catch { return null; }
}
