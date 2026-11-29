/**
 * Commit time for DORA lead time (pure). A deployment's commit time is recorded only when the
 * observed workflow run built exactly the commit V19 resolved before dispatch, and GitHub reported
 * a valid timestamp for it that is not after the run started. Anything else stays unrecorded.
 */
export function boundCommitTime(input: {
  sourceCommitSha: string | null | undefined;
  observedHeadSha: string | null | undefined;
  observedHeadCommitAt: string | null | undefined;
  runCreatedAt: string | Date;
}): Date | null {
  const sha = input.sourceCommitSha;
  if (!sha || !/^[a-f0-9]{40}$/.test(sha) || input.observedHeadSha !== sha) return null;
  const raw = input.observedHeadCommitAt;
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(raw)) return null;
  const at = new Date(raw);
  const created = new Date(input.runCreatedAt);
  if (Number.isNaN(at.getTime()) || Number.isNaN(created.getTime()) || at.getTime() > created.getTime()) return null;
  return at;
}
