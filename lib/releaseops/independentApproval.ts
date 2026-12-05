/**
 * Separation of duties for deploys from GitHub-hosted repositories.
 *
 * When a branch deploy rule sets requireIndependentApprover, an approval counts only if its approver
 * did not write, commit or open any part of the change (the commits since the environment's last
 * successful deploy and the pull request that produced the commit). Matching is by email, plus the
 * GitHub login a commit links to that email and GitHub's noreply addresses.
 *
 * Pure: the caller lists the writers (githubWriteClient.listChangeWriters) and the approvers.
 */

export interface WriterIdentity { email: string | null; login: string | null; role: "author" | "committer" | "pull_request_author" }
export interface ApproverIdentity { userId: string; email: string | null; label: string }

export type IndependentApprovalDecision =
  | { ok: true; independentApprovers: number; writersChecked: number }
  | { ok: false; error: "change_writers_unverifiable"; message: string }
  | { ok: false; error: "approver_wrote_change"; conflicts: Array<{ userId: string; label: string; roles: WriterIdentity["role"][] }>; independentApprovers: number; requiredApprovals: number; message: string };

const NOREPLY = /^(?:\d+\+)?([a-z0-9](?:[a-z0-9-]{0,38}))@users\.noreply\.github\.com$/;

export function normalizeEmail(email: string | null | undefined): string | null {
  const e = email?.trim().toLowerCase();
  return e && e.includes("@") ? e : null;
}

/** The GitHub login inside a noreply address (12345+octocat@users.noreply.github.com), or null. */
export function noreplyLogin(email: string | null | undefined): string | null {
  const e = normalizeEmail(email);
  return e ? NOREPLY.exec(e)?.[1] ?? null : null;
}

const ROLE_TEXT: Record<WriterIdentity["role"], string> = { author: "wrote a commit", committer: "committed", pull_request_author: "opened the pull request" };

/** Which roles in the change one approver had (empty when none). */
export function rolesOf(approver: ApproverIdentity, writers: WriterIdentity[]): WriterIdentity["role"][] {
  const email = normalizeEmail(approver.email);
  if (!email) return [];
  // The approver's GitHub logins: from a noreply address, or the account GitHub linked to their email on a commit.
  const logins = new Set<string>();
  const own = noreplyLogin(email);
  if (own) logins.add(own);
  for (const w of writers) if (w.login && normalizeEmail(w.email) === email) logins.add(w.login.toLowerCase());
  const roles = new Set<WriterIdentity["role"]>();
  for (const w of writers) {
    const we = normalizeEmail(w.email);
    const wl = w.login?.toLowerCase() ?? noreplyLogin(we);
    if ((we && we === email) || (wl && logins.has(wl))) roles.add(w.role);
  }
  return [...roles];
}

export function decideIndependentApproval(input: { writers: { complete: boolean; writers: WriterIdentity[] } | null; approvers: ApproverIdentity[]; requiredApprovals: number }): IndependentApprovalDecision {
  if (!input.writers || !input.writers.complete) {
    return { ok: false, error: "change_writers_unverifiable", message: "This environment requires that nobody who wrote the change approves its deploy, and V19 couldn't list every commit in the change from GitHub (it reads up to 250). Nothing was dispatched; deploy a smaller change or try again." };
  }
  const conflicts: Array<{ userId: string; label: string; roles: WriterIdentity["role"][] }> = [];
  let independent = 0;
  for (const a of input.approvers) {
    const roles = rolesOf(a, input.writers.writers);
    if (roles.length) conflicts.push({ userId: a.userId, label: a.label, roles });
    else independent++;
  }
  const required = Math.max(1, input.requiredApprovals);
  if (independent >= required) return { ok: true, independentApprovers: independent, writersChecked: input.writers.writers.length };
  const who = conflicts.map((c) => `${c.label} (${c.roles.map((r) => ROLE_TEXT[r]).join(", ")})`).join("; ");
  return {
    ok: false, error: "approver_wrote_change", conflicts, independentApprovers: independent, requiredApprovals: required,
    message: `Separation of duties: approvals from people who wrote, committed or opened this change don't count here. ${who || "No approver"} worked on it, so ${independent} of ${required} required approval${required === 1 ? "" : "s"} ${independent === 1 ? "is" : "are"} independent. Ask someone who didn't work on the change to approve, then deploy. Nothing was dispatched.`,
  };
}
