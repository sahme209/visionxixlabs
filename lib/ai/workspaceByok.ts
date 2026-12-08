import "server-only";

import { prisma } from "@/lib/db";
import { decryptSecretValue, encryptSecretValue } from "@/lib/security/customerKeyServer";
import {
  BYOK, byokEncryptionContext, byokLastFour, isByokProvider, validByokKey,
  type ByokProvider, type GatewayByokCredentials,
} from "./workspaceByokPolicy";

type Repo = Pick<typeof prisma, "workspaceProviderKey">;

export interface WorkspaceProviderKeyView {
  provider: ByokProvider;
  lastFour: string;
  createdBy: string;
  updatedAt: string;
}

/** Key metadata for settings screens. Never includes the key. */
export async function listWorkspaceProviderKeys(organizationId: string, repo: Repo = prisma): Promise<WorkspaceProviderKeyView[]> {
  const rows = await repo.workspaceProviderKey.findMany({
    where: { organizationId },
    select: { provider: true, lastFour: true, createdBy: true, updatedAt: true },
    orderBy: { provider: "asc" },
  });
  return rows.filter((r) => isByokProvider(r.provider)).map((r) => ({
    provider: r.provider as ByokProvider, lastFour: r.lastFour, createdBy: r.createdBy, updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function saveWorkspaceProviderKey(
  input: { organizationId: string; provider: ByokProvider; key: string; actorId: string },
  repo: Repo = prisma,
): Promise<WorkspaceProviderKeyView> {
  if (!isByokProvider(input.provider) || !validByokKey(input.provider, input.key)) throw new Error("byok_key_invalid");
  // With the workspace's own encryption key set up, the provider key is sealed with it too.
  const encryptedKey = await encryptSecretValue(input.organizationId, input.key, byokEncryptionContext(input.organizationId, input.provider));
  const lastFour = byokLastFour(input.key);
  const row = await repo.workspaceProviderKey.upsert({
    where: { organizationId_provider: { organizationId: input.organizationId, provider: input.provider } },
    create: { organizationId: input.organizationId, provider: input.provider, encryptedKey, lastFour, createdBy: input.actorId },
    update: { encryptedKey, lastFour, createdBy: input.actorId },
    select: { lastFour: true, createdBy: true, updatedAt: true },
  });
  return { provider: input.provider, lastFour: row.lastFour, createdBy: row.createdBy, updatedAt: row.updatedAt.toISOString() };
}

export async function deleteWorkspaceProviderKey(organizationId: string, provider: ByokProvider, repo: Repo = prisma): Promise<boolean> {
  const out = await repo.workspaceProviderKey.deleteMany({ where: { organizationId, provider } });
  return out.count > 0;
}

/**
 * Request-scoped Gateway credentials for one workspace, or null when it has none.
 * A stored key that cannot be decrypted is an error, never a silent switch to
 * V19's own keys: the customer chose to pay their provider directly.
 */
export async function readWorkspaceByokCredentials(organizationId: string | undefined, repo: Repo = prisma): Promise<GatewayByokCredentials | null> {
  if (!organizationId) return null;
  const rows = await repo.workspaceProviderKey.findMany({
    where: { organizationId, provider: { in: [...BYOK.providers] } },
    select: { provider: true, encryptedKey: true },
  });
  if (rows.length === 0) return null;
  const out: GatewayByokCredentials = {};
  for (const row of rows) {
    if (!isByokProvider(row.provider)) continue;
    const apiKey = await decryptSecretValue(organizationId, row.encryptedKey, byokEncryptionContext(organizationId, row.provider));
    out[row.provider] = [{ apiKey }];
  }
  return out;
}
