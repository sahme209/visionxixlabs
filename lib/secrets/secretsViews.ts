/**
 * V19 Secrets: what readers get (cockpit, desktop). Types only, browser-safe. No value ever appears here:
 * a secret is described by its name, scope, version number and keyed fingerprint.
 */

export interface SecretVersionView { version: number; fingerprint: string; source: string; changeId: string | null; createdAt: string; retiredAt: string | null; restorable: boolean; current: boolean; leaked?: boolean }
export interface SecretConsumerView { kind: string; key: string; label: string; lastRunId: string; version: number; lastUsedAt: string; current: boolean }
export interface SecretRequestView {
  id: string; name: string; environmentId: string; scope: string; action: "set" | "rollback" | "delete"; fingerprint: string; rollbackToVersion: number | null; reason: string;
  status: string; changeId: string | null; approvalRequestId: string | null; governedBy: string | null; blockedReason: string | null; blockedDetail: string | null;
  appliedVersion: number | null; requestedBy: string; createdAt: string; completedAt: string | null;
}
export interface SecretView {
  id: string; name: string; reference: string; environmentId: string; scope: string; tier: string | null; description: string; version: number; fingerprint: string;
  updatedAt: string; lastReadAt: string | null; rotateEveryDays: number | null; rotation: { status: "no_policy" | "ok" | "due_soon" | "overdue"; dueAt: string | null; daysLeft: number | null };
  versions: SecretVersionView[]; consumers: SecretConsumerView[]; rotationComplete: boolean; pending: SecretRequestView | null; reusedInNonProduction: boolean;
  /** Days since anything last received it, when that is the whole look-back window or longer and the secret is at least that old; otherwise null. */
  unusedDays?: number | null;
  /** Set when a person marked the value as leaked. `status`: live (the exposed value is still current), running (replaced, but workloads still hold it), contained. */
  leak?: { version: number; at: string; note: string; status: "live" | "running" | "contained"; exposedWorkloads: number } | null;
}
export interface SecretsOverview {
  enabled: boolean; canManage: boolean; environments: Array<{ id: string; slug: string; name: string; tier: string }>; secrets: SecretView[]; requests: SecretRequestView[];
  counts: { secrets: number; overdue: number; dueSoon: number; staleConsumers: number; awaitingApproval: number; reused: number };
  limits: { maxSecrets: number; rollbackDays: number; lookbackDays: number };
}
