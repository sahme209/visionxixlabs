/**
 * History rules for a V19 Code pull request (pure): signed commits and linear history.
 *
 * The server's branch protection can require signed commits; the repository's settings say which
 * merge styles are allowed. A repository that doesn't allow merge commits keeps a linear history.
 * V19 reads both, checks every commit of the pull request before merging, and only offers the
 * merge styles the server will take, so a refused merge is explained before anyone presses it.
 * "Not known" is never a pass: when branch protection requires signatures and V19 can't read a
 * commit's signature, it says so and doesn't merge.
 */

import type { MergeStyle } from "./forgejoCodeClient";

export interface MergeStyleSettings {
  /** Each is null when the server didn't say (older servers): then V19 doesn't restrict that style. */
  merge: boolean | null;
  rebase: boolean | null;
  squash: boolean | null;
  /** Whether the server lets a pull request's branch be brought up to date by rebasing. */
  rebaseUpdate?: boolean | null;
}

export interface HistoryCommit {
  sha: string;
  title: string;
  /** Number of parents; more than one is a merge commit. Null when the server didn't list them. */
  parentCount: number | null;
  /** The server's signature check: null when it didn't say. */
  verified: CommitVerification | null;
}

/**
 * The server's signature check on one commit, with who signed it and who the commit names as
 * its committer. Gitea and Forgejo call a commit verified when the key belongs to any account,
 * even when the commit names someone else as committer; GitHub calls that unverified, and so does V19.
 */
export interface CommitVerification {
  ok: boolean;
  reason: string;
  /** The signer's display name. */
  signer: string | null;
  /** The signer's account (empty for the server's own key). */
  signerLogin?: string | null;
  signerEmail?: string | null;
  /** The account the committer email belongs to, when the server matched one. */
  committerLogin?: string | null;
  committerEmail?: string | null;
  /**
   * The signature is the server's own key (merges, edits and updates the server wrote itself).
   * Null or missing when V19 couldn't read the server's key, so a signer who isn't the committer
   * can't be told apart from the server.
   */
  serverKey?: boolean | null;
}

export interface HistoryRules {
  /** Branch protection requires signed commits on the target branch; null when protection couldn't be read. */
  signedRequired: boolean | null;
  styles: MergeStyleSettings;
  /**
   * Whether the server has a signing key of its own. A branch that requires signed commits only
   * takes merges the server can sign, so without a key the server refuses every merge into it.
   * Null when V19 couldn't tell.
   */
  serverSigns?: boolean | null;
}

/** `other_signer`: a valid signature, but by someone other than the commit's committer. */
export type SignatureState = "verified" | "other_signer" | "unverified" | "unsigned" | "not_known";

export interface CommitSignature {
  sha: string;
  title: string;
  state: SignatureState;
  signer: string | null;
  reason: string;
}

export interface HistoryVerdict {
  /** One line for the pull request page. */
  line: string;
  signatures: CommitSignature[];
  verifiedCount: number;
  signedRequired: boolean | null;
  /** The repository allows no merge commits, so the target branch's history stays linear. */
  linear: boolean;
  /** Merge commits inside the pull request (a rebase can't keep them; only squash makes one commit). */
  mergeCommits: string[];
  /** Merge styles V19 offers for this pull request, in the order shown. */
  allowedStyles: MergeStyle[];
  /** Why the pull request can't merge under these rules (empty when it can). */
  blocking: string[];
  /** The signature part of `blocking`. */
  signatureProblems: string[];
  /** The branch requires signed commits and the server has no signing key, so the server refuses every merge. */
  serverCannotSign: boolean;
  /** True when the commit list may be incomplete (the server lists at most 50 here). */
  partial: boolean;
}

export const MAX_HISTORY_COMMITS = 50;
const ORDER: readonly MergeStyle[] = ["merge", "squash", "rebase"];

const UNSIGNED_REASONS = /no ?signature|not signed|unsigned|gpg\.error\.not_signed_commit/i;

const same = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());

/**
 * Whether the signer is the commit's committer: the same account, or the same email. Unknown
 * (true) when V19 has nothing to compare, so a server that reports no identities isn't marked down.
 */
export function signerIsCommitter(v: CommitVerification): boolean {
  if (same(v.signerLogin, v.committerLogin)) return true;
  if (same(v.signerEmail, v.committerEmail)) return true;
  const comparable = (v.signerLogin && v.committerLogin) || (v.signerEmail && v.committerEmail);
  return !comparable;
}

/** Marks which signatures are the server's own key, from the key IDs of its signing key (null when unreadable). */
export function withServerKey(v: CommitVerification | null, serverKeyIds: readonly string[] | null): CommitVerification | null {
  if (!v) return null;
  if (serverKeyIds === null) return { ...v, serverKey: null };
  const id = /([0-9A-Fa-f]{16})\s*$/.exec(v.reason.trim())?.[1]?.toUpperCase() ?? null;
  return { ...v, serverKey: id !== null && serverKeyIds.includes(id) };
}

export function signatureState(commit: { verified: CommitVerification | null }): SignatureState {
  const v = commit.verified;
  if (!v) return "not_known";
  if (v.ok) {
    if (v.serverKey === true || signerIsCommitter(v)) return "verified";
    // A valid key, not the committer's: someone else's, unless it may be the server's own key that V19 couldn't read.
    return v.serverKey === false ? "other_signer" : "not_known";
  }
  return UNSIGNED_REASONS.test(v.reason) || v.reason.trim() === "" ? "unsigned" : "unverified";
}

const REASON_TEXT: Array<[RegExp, string]> = [
  [/not_signed_commit/, "The commit isn't signed."],
  [/no_gpg_keys_found|failed_retrieval_gpg_keys|no_committer_account/, "Signed with a key that no account on this server has added."],
  [/probable_bad_signature|probable_bad_default_signature/, "The signature doesn't match the commit; it may have been changed after signing."],
  [/extract_sign|generate_hash|not_enough_info/, "The server couldn't read the signature."],
];

/** The badge and its plain explanation for one commit's signature; null for an unsigned commit (nothing shown, like GitHub). */
export function signatureBadge(verified: CommitVerification | null): { state: SignatureState; label: string; detail: string } | null {
  const state = signatureState({ verified });
  if (state === "unsigned" || !verified) return null;
  if (state === "not_known") {
    if (!verified.ok) return null;
    return { state, label: "Signed", detail: `Signed by ${verified.signer || verified.signerLogin || "a key the server knows"}; V19 couldn't read the server's own key, so it can't say whether that's the committer or the server.` };
  }
  if (state === "verified") {
    if (verified.serverKey === true) return { state, label: "Verified", detail: "Signed by the server's own key: the server wrote this commit itself (a merge or a change made on the server)." };
    return { state, label: "Verified", detail: `Signed by ${verified.signer || verified.signerLogin || "a key the server knows"}, the commit's committer, and the server checked the signature.` };
  }
  if (state === "other_signer") {
    const by = verified.signerLogin || verified.signer || verified.signerEmail || "another account";
    const named = verified.committerLogin || verified.committerEmail || "someone else";
    return { state, label: "Signed by someone else", detail: `The signature is valid, but it's ${by}'s key while the commit names ${named} as its committer.` };
  }
  const text = REASON_TEXT.find(([re]) => re.test(verified.reason))?.[1] ?? "The server couldn't verify the signature.";
  return { state, label: "Unverified", detail: text };
}

/** A repository keeps linear history when the server allows no merge commits. */
export function isLinear(styles: MergeStyleSettings): boolean {
  return styles.merge === false;
}

/** The merge styles the server allows, without merge commits for linear history and without rebase when the pull request has merge commits. */
export function allowedMergeStyles(styles: MergeStyleSettings, hasMergeCommits: boolean): MergeStyle[] {
  return ORDER.filter((style) => {
    if (styles[style] === false) return false;
    if (style === "rebase" && hasMergeCommits && isLinear(styles)) return false;
    return true;
  });
}

const short = (sha: string) => sha.slice(0, 7);

export function historyVerdict(commits: HistoryCommit[], rules: HistoryRules, opts: { partial?: boolean } = {}): HistoryVerdict {
  const partial = Boolean(opts.partial) || commits.length >= MAX_HISTORY_COMMITS;
  const signatures: CommitSignature[] = commits.map((c) => ({
    sha: c.sha,
    title: c.title,
    state: signatureState(c),
    signer: c.verified?.signer ?? null,
    reason: (c.verified?.reason ?? "").slice(0, 200),
  }));
  const verifiedCount = signatures.filter((s) => s.state === "verified").length;
  const linear = isLinear(rules.styles);
  const mergeCommits = commits.filter((c) => (c.parentCount ?? 0) > 1).map((c) => c.sha);
  const allowedStyles = allowedMergeStyles(rules.styles, mergeCommits.length > 0);

  const signatureProblems: string[] = [];
  if (rules.signedRequired === true) {
    const bad = signatures.filter((s) => s.state !== "verified");
    if (bad.length > 0) {
      const named = bad.slice(0, 3).map((s) => `${short(s.sha)} (${s.state === "not_known" ? "signature not known" : s.state === "unsigned" ? "not signed" : s.state === "other_signer" ? "signed by someone other than its committer" : "signature not verified"})`).join(", ");
      signatureProblems.push(`${bad.length} commit${bad.length === 1 ? "" : "s"} not verified as signed: ${named}${bad.length > 3 ? ", …" : ""}`);
    }
    if (partial) signatureProblems.push("V19 could only check the first 50 commits; signatures on the rest are not known");
  }
  const serverCannotSign = rules.signedRequired === true && rules.serverSigns === false;
  const blocking = [...signatureProblems];
  if (serverCannotSign) blocking.push("the target branch requires signed commits but the server has no signing key, so it refuses every merge into it until an admin sets one up");
  if (allowedStyles.length === 0) blocking.push("the repository allows no merge style V19 can use for this pull request");

  const parts: string[] = [];
  if (commits.length === 0) parts.push("No commits listed.");
  else parts.push(`${verifiedCount} of ${commits.length}${partial ? "+" : ""} commit${commits.length === 1 ? "" : "s"} verified as signed.`);
  if (rules.signedRequired === true) parts.push("The target branch requires signed commits.");
  else if (rules.signedRequired === null) parts.push("V19 couldn't read the target branch's protection; the server still applies it.");
  if (linear) parts.push(mergeCommits.length > 0 ? "Linear history: this pull request has merge commits, so only squash keeps it linear." : "Linear history: no merge commits on the target branch.");
  return { line: parts.join(" "), signatures, verifiedCount, signedRequired: rules.signedRequired, linear, mergeCommits, allowedStyles, blocking, signatureProblems, serverCannotSign, partial };
}

export type HistoryRefusal = "merge_style_not_allowed" | "unsigned_commits" | "server_cannot_sign";

/** Whether merging with this style breaks the history rules; null when it doesn't. */
export function historyRefusal(verdict: HistoryVerdict, style: MergeStyle): { error: HistoryRefusal; reasons: string[] } | null {
  if (verdict.serverCannotSign) {
    return { error: "server_cannot_sign", reasons: ["the target branch requires signed commits but the server has no signing key to sign the merge"] };
  }
  if (verdict.signatureProblems.length > 0) {
    return { error: "unsigned_commits", reasons: verdict.signatureProblems };
  }
  if (!verdict.allowedStyles.includes(style)) {
    const allowed = verdict.allowedStyles.length ? `allowed here: ${verdict.allowedStyles.join(", ")}` : "the repository allows no merge style V19 can use";
    return { error: "merge_style_not_allowed", reasons: [`${style} is not allowed for this pull request (${allowed})`] };
  }
  return null;
}

/**
 * How a stacked pull request is brought up to date: rebased when the repository keeps linear
 * history, merged otherwise. When its new target requires signed commits, only an update the
 * server signs will do: the server signs the merge commit of an update by merge (when it has a
 * key) but writes rebased commits unsigned, so a linear repository's stacked branch is left for
 * its author to rebase and sign ("none"), as is any branch when the server can't sign.
 */
export function restackStyle(styles: MergeStyleSettings, signing: { signedRequired: boolean | null; serverSigns?: boolean | null } = { signedRequired: false }): "merge" | "rebase" | "none" {
  const linear = isLinear(styles) && styles.rebaseUpdate !== false;
  if (signing.signedRequired === true) {
    if (signing.serverSigns !== true || linear) return "none";
    return "merge";
  }
  return linear ? "rebase" : "merge";
}
