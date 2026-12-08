/**
 * Read-only release-signal connections, shared by the desktop app (/api/desktop/signals/[provider]/connection,
 * Settings → Release signals) and the cockpit (/api/control/signals/[provider]/connection, Integrations).
 *   read        safe connection state for any member (never the credential)
 *   save        connection managers validate with one bounded read, then store an encrypted credential
 *   disconnect  connection managers revoke
 * Connecting grants observation only; nothing here can act in the provider. Each app checks who the caller
 * is; `assertCurrent` re-checks that authority right before the write, so a removed admin can't finish one.
 */
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { encryptSecretValue } from "@/lib/security/customerKeyServer";
import { connectionCredentialContext } from "@/lib/integrations/tenantAuthorization";
import { SIGNAL_DESCRIPTORS, publicSignalError, type SignalProvider } from "@/lib/integrations/signals/signalProviders";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";

export interface SignalConnectionCaller { organizationId: string; userId: string; assertCurrent: () => Promise<void> }
export interface SignalConnectionHttpOut { status: number; body: unknown }
type SignalMetadata = Record<string, string | number>;

/** Thrown when the connection or the caller's authority changed between the read and the write. */
export class SignalConnectionChanged extends Error {}

const mutationSelect = { id: true, organizationId: true, provider: true, status: true, updatedAt: true, encryptedCredential: true, revokedAt: true } as const;
const observedWhere = (r: { id: string; organizationId: string; provider: string; status: string; updatedAt: Date; encryptedCredential: string; revokedAt: Date | null }) =>
  ({ id: r.id, organizationId: r.organizationId, provider: r.provider, status: r.status, updatedAt: new Date(r.updatedAt.getTime()), encryptedCredential: r.encryptedCredential, revokedAt: r.revokedAt });

export async function readSignalConnection(organizationId: string, provider: SignalProvider): Promise<SignalConnectionHttpOut> {
  const row = await prisma.tenantIntegrationConnection.findUnique({ where: { organizationId_provider: { organizationId, provider } }, select: { id: true, status: true, scopesJson: true, lastValidatedAt: true, updatedAt: true, revokedAt: true } });
  const m = (row?.scopesJson && typeof row.scopesJson === "object" && !Array.isArray(row.scopesJson) ? row.scopesJson : null) as SignalMetadata | null;
  return { status: 200, body: { ok: true, data: row ? {
    provider, label: SIGNAL_DESCRIPTORS[provider].label, connectionId: row.id, connectionUpdatedAt: row.updatedAt.toISOString(),
    connected: row.status === "active" && !row.revokedAt, status: row.revokedAt ? "revoked" : row.status,
    settings: m ? Object.fromEntries(Object.entries(m).filter(([k]) => k !== "inventoryCount")) : {}, inventoryCount: typeof m?.inventoryCount === "number" ? m.inventoryCount : null, lastValidatedAt: row.lastValidatedAt,
    authority: "observation_only",
  } : { provider, label: SIGNAL_DESCRIPTORS[provider].label, connected: false, status: "not_connected", authority: "observation_only" } } };
}

export async function saveSignalConnection(caller: SignalConnectionCaller, provider: SignalProvider, body: unknown, source: "desktop" | "cockpit"): Promise<SignalConnectionHttpOut> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { status: 400, body: { ok: false, error: "invalid_body" } };
  const descriptor = SIGNAL_DESCRIPTORS[provider];
  const { organizationId } = caller;
  try {
    const input = await descriptor.parse(body as Record<string, unknown>);
    // Captured before provider I/O, so an older validation cannot undo a later disconnect.
    const existing = await prisma.tenantIntegrationConnection.findUnique({ where: { organizationId_provider: { organizationId, provider } }, select: mutationSelect });
    const expected = existing ? observedWhere(existing) : null;
    // Governance M03: a brand-new connection waits while enrolled; reconnecting or disconnecting an existing one still works.
    if (!existing && !await workspaceUnenrolled(organizationId)) return { status: 409, body: { ok: false, error: "governance_enrolled_connection_increase" } };
    const inventoryCount = await descriptor.probe(input.settings, input.secret, { organizationId, now: new Date() });
    await caller.assertCurrent();
    const connectionId = existing?.id ?? randomUUID();
    const encryptedCredential = await encryptSecretValue(organizationId, JSON.stringify(input.secret), connectionCredentialContext({ organizationId, provider, connectionId }));
    const metadata: SignalMetadata = { ...input.settings, inventoryCount };
    const validatedAt = new Date();
    await prisma.$transaction(async (tx) => {
      await caller.assertCurrent();
      const data = { status: "active", encryptedCredential, externalAccountId: input.settings.baseUrl ?? input.settings.site ?? input.settings.org ?? provider, scopesJson: metadata, consentedByUserId: caller.userId, consentedAt: validatedAt, lastValidatedAt: validatedAt, revokedAt: null };
      if (expected) {
        const saved = await tx.tenantIntegrationConnection.updateMany({ where: expected, data });
        if (saved.count !== 1) throw new SignalConnectionChanged();
      } else {
        // The unique organization/provider key refuses a concurrent create; no upsert fallback.
        await tx.tenantIntegrationConnection.create({ data: { id: connectionId, organizationId, provider, ...data } });
      }
    });
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: `${provider}.connection.validated`, subjectKind: "integration", subjectId: connectionId, summary: `Validated read-only ${descriptor.label} connection${source === "cockpit" ? " from cockpit" : ""}`, actorUserId: caller.userId }); } catch { /* best-effort */ }
    return { status: 200, body: { ok: true, data: { provider, connectionId, status: "active", lastValidatedAt: validatedAt, ...metadata, authority: "observation_only" } } };
  } catch (error) {
    if (error instanceof SignalConnectionChanged) return { status: 409, body: { ok: false, error: `${provider}_connection_changed` } };
    return { status: 400, body: { ok: false, error: publicSignalError(provider, error) } };
  }
}

export async function disconnectSignalConnection(caller: SignalConnectionCaller, provider: SignalProvider, source: "desktop" | "cockpit"): Promise<SignalConnectionHttpOut> {
  const { organizationId } = caller;
  try {
    const row = await prisma.tenantIntegrationConnection.findUnique({ where: { organizationId_provider: { organizationId, provider } }, select: mutationSelect });
    if (row && !row.revokedAt) {
      const expected = observedWhere(row);
      await prisma.$transaction(async (tx) => {
        await caller.assertCurrent();
        const saved = await tx.tenantIntegrationConnection.updateMany({ where: expected, data: { status: "revoked", revokedAt: new Date() } });
        if (saved.count !== 1) throw new SignalConnectionChanged();
      });
      try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: `${provider}.connection.revoked`, subjectKind: "integration", subjectId: row.id, summary: `Revoked read-only ${SIGNAL_DESCRIPTORS[provider].label} access${source === "cockpit" ? " from cockpit" : ""}`, actorUserId: caller.userId }); } catch { /* best-effort */ }
    }
    return { status: 200, body: { ok: true, data: { provider, disconnected: true } } };
  } catch (error) {
    const changed = error instanceof SignalConnectionChanged;
    return { status: changed ? 409 : 503, body: { ok: false, error: changed ? `${provider}_connection_changed` : `${provider}_connection_failed` } };
  }
}
