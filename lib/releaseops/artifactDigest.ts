/**
 * Build-once artifact checks (pure). Each environment's deploy pipeline reports the image digest it
 * actually deployed for a release (commit). V19, not CI, decides: every environment must deploy the
 * same digest for the same release, so what was tested in staging is byte-for-byte what reaches
 * production. The first digest reported for a release is the reference; a later report with a
 * different digest fails, and a "passed" report without a digest is recorded as an error.
 */
export type DigestReason = "digest_changed" | "digest_missing";
export interface DigestDecision { status: "passed" | "failed" | "error"; reason: DigestReason | null }

export const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

export function evaluateDigestResult(input: { reportedStatus: "passed" | "failed" | "error"; digest: string | null; referenceDigest: string | null }): DigestDecision {
  if (input.digest === null) return { status: input.reportedStatus === "passed" ? "error" : input.reportedStatus, reason: input.reportedStatus === "passed" ? "digest_missing" : null };
  if (input.referenceDigest !== null && input.referenceDigest !== input.digest) return { status: "failed", reason: "digest_changed" };
  return { status: input.reportedStatus, reason: null };
}

/** "sha256:abcd…1234" for display. */
export const shortDigest = (d: string) => (DIGEST_PATTERN.test(d) ? `${d.slice(0, 13)}…${d.slice(-4)}` : d);
