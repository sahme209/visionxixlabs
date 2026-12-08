import "server-only";

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { decryptSecretValue, encryptSecretValue } from "@/lib/security/customerKeyServer";
import { connectionCredentialContext } from "@/lib/integrations/tenantAuthorization";
import { refuseNewConnectionWhenEnrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  forgejoCredentialSchema,
  validateForgejoBaseUrl,
  validateForgejoCredential,
  type ForgejoCredential,
} from "./forgejoServer";

/**
 * One self-hosted Forgejo / Gitea server per workspace, stored as a
 * TenantIntegrationConnection with provider "forgejo".
 */

const PROVIDER = "forgejo" as const;

export interface ForgejoConnectionStatus {
  connected: boolean;
  status: "not_connected" | "active" | "needs_attention" | "revoked";
  baseUrl: string | null;
  flavor: "forgejo" | "gitea" | null;
  version: string | null;
  login: string | null;
  lastValidatedAt: string | null;
}

interface StoredMetadata { baseUrl?: unknown; flavor?: unknown; version?: unknown; login?: unknown }

export async function readForgejoConnectionStatus(organizationId: string): Promise<ForgejoConnectionStatus> {
  const row = await prisma.tenantIntegrationConnection.findUnique({
    where: { organizationId_provider: { organizationId, provider: PROVIDER } },
    select: { status: true, externalAccountId: true, scopesJson: true, lastValidatedAt: true, revokedAt: true },
  });
  if (!row) {
    return { connected: false, status: "not_connected", baseUrl: null, flavor: null, version: null, login: null, lastValidatedAt: null };
  }
  const meta = (row.scopesJson ?? {}) as StoredMetadata;
  const status = row.revokedAt ? "revoked" : row.status === "active" ? "active" : "needs_attention";
  return {
    connected: status === "active",
    status,
    baseUrl: row.externalAccountId,
    flavor: meta.flavor === "forgejo" || meta.flavor === "gitea" ? meta.flavor : null,
    version: typeof meta.version === "string" ? meta.version : null,
    login: typeof meta.login === "string" ? meta.login : null,
    lastValidatedAt: row.lastValidatedAt?.toISOString() ?? null,
  };
}

export class ForgejoConnectionError extends Error {}

/** Validates the server and token, then saves (or replaces) the workspace connection. */
export async function saveForgejoConnection(input: {
  organizationId: string;
  userId: string;
  baseUrl: string;
  token: string;
  signal?: AbortSignal;
}): Promise<ForgejoConnectionStatus> {
  const baseUrl = await validateForgejoBaseUrl(input.baseUrl.trim());
  const credential: ForgejoCredential = forgejoCredentialSchema.parse({ baseUrl, token: input.token.trim() });
  if (await refuseNewConnectionWhenEnrolled(input.organizationId, PROVIDER)) {
    throw new ForgejoConnectionError("governance_enrolled_connection_increase");
  }
  const identity = await validateForgejoCredential(credential, { signal: input.signal });
  const existing = await prisma.tenantIntegrationConnection.findUnique({
    where: { organizationId_provider: { organizationId: input.organizationId, provider: PROVIDER } },
    select: { id: true, updatedAt: true },
  });
  const connectionId = existing?.id ?? randomUUID();
  const encryptedCredential = await encryptSecretValue(
    input.organizationId,
    JSON.stringify(credential),
    connectionCredentialContext({ organizationId: input.organizationId, provider: PROVIDER, connectionId }),
  );
  const metadata = { baseUrl, flavor: identity.flavor, version: identity.version, login: identity.login };
  const now = new Date();
  if (existing) {
    // Only replace the row we read; a concurrent change makes the caller retry.
    const saved = await prisma.tenantIntegrationConnection.updateMany({
      where: { id: existing.id, organizationId: input.organizationId, provider: PROVIDER, updatedAt: existing.updatedAt },
      data: {
        status: "active", encryptedCredential, externalAccountId: baseUrl, scopesJson: metadata,
        consentedByUserId: input.userId, consentedAt: now, lastValidatedAt: now, revokedAt: null,
      },
    });
    if (saved.count !== 1) throw new ForgejoConnectionError("forgejo_connection_changed");
  } else {
    await prisma.tenantIntegrationConnection.create({
      data: {
        id: connectionId, organizationId: input.organizationId, provider: PROVIDER, status: "active",
        encryptedCredential, externalAccountId: baseUrl, scopesJson: metadata,
        consentedByUserId: input.userId, lastValidatedAt: now,
      },
    });
  }
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: "forgejo.connection.validated",
      subjectKind: "integration",
      subjectId: connectionId,
      summary: `Connected self-hosted ${identity.flavor === "forgejo" ? "Forgejo" : "Gitea"} server ${baseUrl} as ${identity.login}`,
      actorUserId: input.userId,
    });
  } catch { /* best-effort */ }
  return readForgejoConnectionStatus(input.organizationId);
}

export async function revokeForgejoConnection(organizationId: string, userId: string): Promise<void> {
  const row = await prisma.tenantIntegrationConnection.findUnique({
    where: { organizationId_provider: { organizationId, provider: PROVIDER } },
    select: { id: true, revokedAt: true },
  });
  if (!row || row.revokedAt) return;
  await prisma.tenantIntegrationConnection.update({
    where: { id: row.id },
    data: { status: "revoked", revokedAt: new Date() },
  });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId, kind: "forgejo.connection.revoked", subjectKind: "integration", subjectId: row.id,
      summary: "Disconnected the self-hosted Forgejo / Gitea server", actorUserId: userId,
    });
  } catch { /* best-effort */ }
}

/** Loads the workspace's active credential, or null when not connected. Server-side only. */
export async function loadForgejoCredential(organizationId: string): Promise<ForgejoCredential | null> {
  const row = await prisma.tenantIntegrationConnection.findUnique({
    where: { organizationId_provider: { organizationId, provider: PROVIDER } },
    select: { id: true, status: true, revokedAt: true, encryptedCredential: true },
  });
  if (!row || row.status !== "active" || row.revokedAt) return null;
  return forgejoCredentialSchema.parse(JSON.parse(await decryptSecretValue(
    organizationId,
    row.encryptedCredential,
    connectionCredentialContext({ organizationId, provider: PROVIDER, connectionId: row.id }),
  )));
}

/**
 * Loads the active credential for sync. Refuses unless the repository's URL
 * is on the connected server, so a token can never be pointed at another host.
 */
export async function loadForgejoCredentialForRepository(
  organizationId: string,
  repositoryRemoteUrl: string,
): Promise<ForgejoCredential | null> {
  const credential = await loadForgejoCredential(organizationId);
  if (!credential) return null;
  let repoOrigin: string;
  try { repoOrigin = new URL(repositoryRemoteUrl).origin; } catch { return null; }
  return repoOrigin === credential.baseUrl ? credential : null;
}

/**
 * Records the result of a live call to the connected server, so the
 * connection's "last checked" time stays truthful. A rejected token marks the
 * connection as needing attention; anything else (timeouts, server errors)
 * leaves the stored state alone. Best-effort: never throws.
 */
export async function recordForgejoCheck(organizationId: string, outcome: "ok" | "auth_failed"): Promise<void> {
  try {
    await prisma.tenantIntegrationConnection.updateMany({
      where: { organizationId, provider: PROVIDER, status: "active", revokedAt: null },
      data: outcome === "ok" ? { lastValidatedAt: new Date() } : { status: "needs_attention" },
    });
  } catch { /* best-effort */ }
}
