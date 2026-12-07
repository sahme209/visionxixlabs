/**
 * Key health for a workspace's own Anthropic key, from facts only (no I/O).
 * Only direct Agent steps are counted: those are the calls V19 can tie to the
 * customer key. Gateway calls on the key are not marked as BYOK in usage.
 */

export type ByokRejectionKind = "auth" | "rate_limited";

export interface ByokHealthFacts {
  /** When the stored key was last saved or replaced. */
  keyUpdatedAt: string;
  /** Latest direct Agent step that ran on the key. */
  lastUsedAt: string | null;
  /** Latest time Anthropic turned the key away, and why. */
  lastRejection: { at: string; kind: ByokRejectionKind } | null;
  /** Direct Agent steps in the last 30 days. */
  steps30d: number;
  /** Anthropic list price of those steps, billed to the customer by Anthropic. */
  providerListCents30d: number;
  /** V19's fee on those steps, taken from the workspace balance. */
  v19FeeCents30d: number;
}

export type ByokHealth =
  | { status: "rejected"; kind: ByokRejectionKind; at: string }
  | { status: "working"; lastUsedAt: string }
  | { status: "not_used_yet" };

const t = (iso: string | null | undefined): number => {
  if (!iso) return Number.NaN;
  return Date.parse(iso);
};

/**
 * A rejection counts only when it is newer than the last good step and newer
 * than the key itself: replacing the key, or a step that worked, clears it.
 */
export function byokKeyHealth(facts: ByokHealthFacts): ByokHealth {
  const saved = t(facts.keyUpdatedAt);
  const used = t(facts.lastUsedAt);
  const rejected = t(facts.lastRejection?.at);
  if (facts.lastRejection && Number.isFinite(rejected) && rejected >= (Number.isFinite(saved) ? saved : -Infinity) && !(Number.isFinite(used) && used > rejected)) {
    return { status: "rejected", kind: facts.lastRejection.kind, at: facts.lastRejection.at };
  }
  if (facts.lastUsedAt && Number.isFinite(used) && (!Number.isFinite(saved) || used >= saved)) return { status: "working", lastUsedAt: facts.lastUsedAt };
  return { status: "not_used_yet" };
}
