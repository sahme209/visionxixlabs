/**
 * Key use log (data security round 27): every call V19 makes to a workspace's own AWS KMS key, as V19 saw it.
 * Pure: shaping and summarising only. The customer's AWS CloudTrail is the authority; each row carries the
 * KMS request ID so it can be matched to the CloudTrail event of the same call (its `requestID`).
 */

export const KEY_USE_RETENTION_DAYS = 90;
export const KEY_USE_LIST_LIMIT = 50;

export type KeyUseOperation = "generate" | "decrypt";
export type KeyUseOutcome = "ok" | "failed";

export interface KeyUse {
  operation: KeyUseOperation;
  outcome: KeyUseOutcome;
  /** Short error code such as kms_decrypt_http_400_DisabledException or aws_sts_http_403; null when it worked. */
  error: string | null;
  /** The x-amzn-RequestId KMS answered with; null when KMS was never reached or sent none. */
  awsRequestId: string | null;
  at: string;
}

/** A request ID comes from a response header: keep only the shape AWS uses (a UUID), never arbitrary text. */
export function cleanRequestId(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  return /^[A-Za-z0-9-]{8,64}$/.test(v) ? v : null;
}

/** Errors are V19's own short codes; anything else is cut to a safe shape. */
export function cleanKeyUseError(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.replace(/[^A-Za-z0-9_:.-]/g, "").slice(0, 120);
  return v || "failed";
}

export const KEY_USE_OPERATION_TEXT: Record<KeyUseOperation, string> = {
  generate: "Made the workspace's data key (GenerateDataKey)",
  decrypt: "Unwrapped the workspace's data key (Decrypt)",
};

export interface KeyUseSummary {
  last24h: number;
  last30d: number;
  failed30d: number;
  latestFailure: KeyUse | null;
  sentence: string;
}

const DAY = 24 * 3600_000;

/** One plain sentence about how V19 used the key. Counts only what V19 recorded; never says "every" call. */
export function keyUseSummary(uses: readonly KeyUse[], now: Date): KeyUseSummary {
  const t = now.getTime();
  const age = (u: KeyUse) => t - Date.parse(u.at);
  const recent = uses.filter((u) => Number.isFinite(Date.parse(u.at)) && age(u) >= -60_000);
  const last24h = recent.filter((u) => age(u) <= DAY).length;
  const month = recent.filter((u) => age(u) <= 30 * DAY);
  const failed = month.filter((u) => u.outcome === "failed");
  const latestFailure = failed.slice().sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null;
  const times = (n: number) => (n === 1 ? "once" : `${n} times`);
  let sentence: string;
  if (recent.length === 0) sentence = "V19 has not used your key in the last 90 days.";
  else if (month.length === 0) sentence = "V19 has not used your key in the last 30 days.";
  else sentence = `V19 used your key ${times(last24h)} in the last 24 hours and ${times(month.length)} in the last 30 days${failed.length ? `; ${failed.length} of those failed` : ", all successfully"}.`;
  return { last24h, last30d: month.length, failed30d: failed.length, latestFailure, sentence };
}

/** Why the count is small: one unwrap covers every read for 5 minutes on that server. */
export const KEY_USE_EXPLAINER =
  "V19 asks your key to unwrap the workspace's data key, then keeps the unwrapped key in memory for at most 5 minutes on that server, so one call covers many reads. Each row shows the KMS request ID: find the same call in your AWS CloudTrail by its requestID. CloudTrail is the complete record; this list is what V19 saw.";

/** The answer to "Check my key now" (round 28), in one sentence. Never says more than this one call proves. */
export function keyCheckSentence(check: { reachable: boolean; roundTrip: boolean; awsRequestId: string | null; error: string | null }): string {
  const proof = check.awsRequestId ? ` KMS request ID ${check.awsRequestId}: find it in your CloudTrail as the requestID of a Decrypt call.` : " KMS was not reached, so there is no request ID.";
  if (check.reachable && check.roundTrip) return `Your key works: V19 reached it just now and used the unwrapped data key to seal and open a test value.${proof}`;
  if (check.reachable) return `V19 reached your key, but the test value did not open (${check.error ?? "failed"}). Your secrets may not be readable; try again or contact support.${proof}`;
  return `V19 could not use your key just now (${check.error ?? "failed"}). Secrets encrypted with it can't be read until access is back.${proof}`;
}
