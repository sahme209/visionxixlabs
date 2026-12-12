import { decryptField } from "@/lib/security/fieldEncryption";
import { decryptSecretValue, encryptSecretValue } from "@/lib/security/customerKeyServer";
import { auditStreamTokenContext, isSealedAuditStreamToken } from "@/lib/audit/auditStreamTokenContext";

export { auditStreamTokenContext, isSealedAuditStreamToken };

/**
 * Audit stream tokens (Splunk HEC token, Datadog API key, Elastic API key) are sealed like V19 Secrets:
 * bound to the workspace and stream name, and under the workspace's own encryption key when it has one.
 * Tokens saved before this used the plain field key (`enc:v1:`); they still open, and move to the new
 * form when the stream is saved again or the workspace sets up its own key.
 */
export async function sealAuditStreamToken(organizationId: string, name: string, token: string): Promise<string> {
  return encryptSecretValue(organizationId, token, auditStreamTokenContext(organizationId, name));
}

export async function openAuditStreamToken(organizationId: string, name: string, value: string): Promise<string> {
  if (!isSealedAuditStreamToken(value)) return decryptField(value);
  return decryptSecretValue(organizationId, value, auditStreamTokenContext(organizationId, name));
}
