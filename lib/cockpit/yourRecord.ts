/**
 * "Your record": what V19 has recorded for this workspace so far, shown on the
 * cockpit Overview. Pure kernel. Every number is a count of stored rows; the
 * line never estimates, and it says plainly the record can be downloaded.
 */
export interface YourRecordFacts {
  deploys: number;
  approvals: number;
  governedChanges: number;
  observedChanges: number;
  since: Date | null;
}

export interface YourRecordView {
  headline: string;
  parts: string[];
  sinceText: string | null;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export function yourRecordView(f: YourRecordFacts): YourRecordView | null {
  const total = f.deploys + f.approvals + f.governedChanges + f.observedChanges;
  if (total === 0) return null;
  const parts = [
    f.deploys > 0 ? plural(f.deploys, "deployment", "deployments") : null,
    f.approvals > 0 ? plural(f.approvals, "approval", "approvals") : null,
    f.governedChanges > 0 ? plural(f.governedChanges, "governed change", "governed changes") : null,
    f.observedChanges > 0 ? plural(f.observedChanges, "cloud change matched or flagged", "cloud changes matched or flagged") : null,
  ].filter((p): p is string => p !== null);
  return {
    headline: plural(total, "record", "records"),
    parts,
    sinceText: f.since ? f.since.toISOString().slice(0, 10) : null,
  };
}
