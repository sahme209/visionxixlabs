import "server-only";

import { prisma } from "@/lib/db";
import { decryptSecretValue } from "@/lib/security/customerKeyServer";
import { connectionCredentialContext } from "@/lib/integrations/tenantAuthorization";
import { BATCH_DESCRIPTORS, type BatchClient, type BatchMetadata, type BatchProvider, type ParsedBatchInput } from "./batchProviders";
import type { SchedulerAdapter, WriteGuard } from "./schedulerTypes";

type Loaded = { input: ParsedBatchInput; connectionId: string; connectionUpdatedAt: Date; encryptedCredential: string; metadata: BatchMetadata };

/**
 * Loads the tenant's active Batches connection. The base URL is re-validated
 * (DNS can change) and the connection is re-read before the credential is
 * decrypted, so a disconnect or replacement during validation never yields
 * the old credential.
 */
async function load(organizationId: string, provider: BatchProvider): Promise<Loaded> {
  const where = { organizationId_provider: { organizationId, provider } };
  const row = await prisma.tenantIntegrationConnection.findUnique({ where });
  if (!row || row.organizationId !== organizationId || row.provider !== provider || row.status !== "active" || row.revokedAt) throw new Error(`${provider}_not_connected`);
  const metadata = row.scopesJson as Partial<BatchMetadata> | null;
  if (typeof metadata?.baseUrl !== "string" || !(row.updatedAt instanceof Date)) throw new Error(`${provider}_connection_invalid`);
  const descriptor = BATCH_DESCRIPTORS[provider];
  // Re-validate the stored URL through the same boundary used at connect time.
  const { baseUrl } = await descriptor.parse({ baseUrl: metadata.baseUrl, token: "revalidate", namespace: metadata.namespace });
  const current = await prisma.tenantIntegrationConnection.findUnique({ where });
  if (!current || current.id !== row.id || current.status !== "active" || current.revokedAt || current.updatedAt.getTime() !== row.updatedAt.getTime() || current.encryptedCredential !== row.encryptedCredential) throw new Error(`${provider}_connection_changed`);
  const raw = await decryptSecretValue(organizationId, row.encryptedCredential, connectionCredentialContext({ organizationId, provider, connectionId: row.id }));
  const { token, ca } = JSON.parse(raw) as { token?: unknown; ca?: unknown };
  if (typeof token !== "string" || !token) throw new Error(`${provider}_connection_invalid`);
  return {
    input: { baseUrl, token, ...(metadata.namespace ? { namespace: metadata.namespace } : {}), ...(typeof ca === "string" && ca ? { ca } : {}) },
    connectionId: row.id,
    connectionUpdatedAt: new Date(row.updatedAt.getTime()),
    encryptedCredential: row.encryptedCredential,
    metadata: { baseUrl, ...(metadata.namespace ? { namespace: metadata.namespace } : {}), inventoryCount: Number(metadata.inventoryCount) || 0, actionsEnabled: metadata.actionsEnabled === true, pageOnFailure: metadata.pageOnFailure === true, customCa: typeof ca === "string" && ca.length > 0 },
  };
}

/** Read-only client for the Agent observation tools. */
export async function loadBatchClient(organizationId: string, provider: BatchProvider): Promise<{ client: BatchClient; connectionId: string; connectionUpdatedAt: Date; metadata: BatchMetadata }> {
  const l = await load(organizationId, provider);
  return { client: BATCH_DESCRIPTORS[provider].client(l.input.baseUrl, l.input.token, l.input.namespace, l.input.ca), connectionId: l.connectionId, connectionUpdatedAt: l.connectionUpdatedAt, metadata: l.metadata };
}

/**
 * The shared job/run/action adapter. Reads need no guard. For writes the
 * caller passes a guard; it runs together with a re-check that the same
 * connection is still active, unchanged and still allows actions, right before
 * the provider write.
 */
export async function loadBatchScheduler(organizationId: string, provider: BatchProvider, guard?: WriteGuard): Promise<{ scheduler: SchedulerAdapter; connectionId: string; metadata: BatchMetadata }> {
  const l = await load(organizationId, provider);
  const fullGuard: WriteGuard | undefined = guard && (async () => {
    if (!l.metadata.actionsEnabled) throw new Error("batch_actions_not_allowed");
    await guard();
    const current = await prisma.tenantIntegrationConnection.findUnique({ where: { organizationId_provider: { organizationId, provider } } });
    const meta = current?.scopesJson as Partial<BatchMetadata> | null;
    if (!current || current.id !== l.connectionId || current.status !== "active" || current.revokedAt || current.updatedAt.getTime() !== l.connectionUpdatedAt.getTime() || current.encryptedCredential !== l.encryptedCredential || meta?.actionsEnabled !== true) throw new Error("batch_connection_changed");
  });
  return { scheduler: BATCH_DESCRIPTORS[provider].scheduler(l.input, fullGuard), connectionId: l.connectionId, metadata: l.metadata };
}
