/**
 * The first real deploy's receipt: the release evidence pack for that commit, shown on Overview and
 * in the setup guide for two weeks after the first deploy. Pure. Nothing is shown without a full
 * commit, because the evidence pack is keyed by repository and 40-character commit.
 */
export interface FirstDeploy { repository: string; commit: string | null; environment: string | null; outcome: string; at: string;
  /** When the workspace's first owner joined; absent when it could not be read (no time is shown then). */
  signedUpAt?: string | null }

const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const SHA = /^[0-9a-fA-F]{40}$/;
export const FIRST_RECEIPT_DAYS = 14;

/** The download link for that commit's evidence pack, or null when the deploy has no full commit. */
export function evidencePackHref(d: Pick<FirstDeploy, "repository" | "commit">, format: "zip" | "json" = "zip"): string | null {
  if (!d.commit || !REPO.test(d.repository) || !SHA.test(d.commit)) return null;
  const q = new URLSearchParams({ repository: d.repository, commit: d.commit.toLowerCase() });
  if (format === "json") q.set("format", "json");
  return `/api/control/releases/evidence-pack?${q.toString()}`;
}

/** The page that draws that commit's record (who asked, who approved, the gates, the audit seal). */
export function releaseRecordHref(d: Pick<FirstDeploy, "repository" | "commit">): string | null {
  if (!d.commit || !REPO.test(d.repository) || !SHA.test(d.commit)) return null;
  return `/control/releases/record?${new URLSearchParams({ repository: d.repository, commit: d.commit.toLowerCase() }).toString()}`;
}

/** Shown while the first deploy is under two weeks old and has a downloadable pack. */
export function showFirstReceipt(d: FirstDeploy | null, now: Date): d is FirstDeploy {
  if (!d || !evidencePackHref(d)) return false;
  const age = now.getTime() - Date.parse(d.at);
  return Number.isFinite(age) && age >= 0 && age < FIRST_RECEIPT_DAYS * 86_400_000;
}

/** What the pack holds, worded as the route documents it. */
export const EVIDENCE_PACK_CONTENTS = [
  "Approvals, with who asked and who approved",
  "Deployments, checks and artifact digests",
  "Change tickets and audit events on one timeline",
  "The audit seal over those events, and V19's signature when signing is set up",
  "VERIFY.md and an offline verifier, so an auditor can check it without V19",
] as const;
