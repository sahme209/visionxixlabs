import { createHash } from "node:crypto";
import type { CodeOwnersEvidence, MergeCheckVerdict } from "./mergeCheck";
import type { PullRiskResult } from "./pullRisk";
import type { ChangeRecordSignature, ChangeRecordSigner } from "./changeRecordSigning";

/**
 * A change record for one pull request: everything an auditor asks about a
 * change, in one file. Who wrote it, which exact commits, who reviewed which
 * commit, which rules applied and what V19's merge check decided, who owns
 * the touched files, the risk flags, the V19 approvals and every V19 action
 * logged against it. Pure; the evidence route gathers the data.
 *
 * The SHA-256 digest covers the JSON body, so a copy kept in a ticket or a
 * shared drive can be checked against a fresh download later. When the
 * workspace's audit signing key is set, V19 also signs the JSON body with
 * Ed25519 (changeRecordSigning.ts), so the record can be checked offline
 * with the published public key, by anyone, without V19.
 *
 * Version 2 adds the separation-of-duties section: who wrote or committed the
 * change, whose approvals counted, whose didn't and why.
 */

export const CHANGE_RECORD_VERSION = 2;

const SEPARATION_RULE = "An approval counts only from someone other than the author and everyone who wrote or committed a commit in the change, on the exact head commit.";

export interface ChangeEvidenceInput {
  server: string;
  repository: { owner: string; name: string };
  pull: {
    number: number; title: string; body: string; state: string; draft: boolean; authorLogin: string;
    baseRef: string; headRef: string; headSha: string; createdAt: string | null; mergedAt: string | null; mergedBy: string | null;
    additions: number | null; deletions: number | null; changedFiles: number | null; htmlUrl: string;
  };
  commits: ReadonlyArray<{ sha: string; message: string; authorName: string; date: string | null }>;
  files: ReadonlyArray<{ path: string; status: string; additions: number; deletions: number }>;
  reviews: ReadonlyArray<{ login: string; state: string; commitId: string | null; submittedAt: string | null; stale: boolean }>;
  statuses: ReadonlyArray<{ context: string; state: string; description: string }>;
  environments: readonly string[];
  verdict: MergeCheckVerdict | null;
  codeOwners: CodeOwnersEvidence | null;
  /** Commit authors and committers (server logins), when V19 read them. */
  contributors?: { complete: boolean; logins: readonly string[] } | null;
  risk: PullRiskResult;
  approvals: ReadonlyArray<{ environment: string; status: string; requestedBy: string; approvals: ReadonlyArray<{ name: string; note: string }>; requiredApprovals: number; createdAt: string }>;
  activity: ReadonlyArray<{ at: string; kind: string; summary: string; actor: string | null }>;
  generatedAt: Date;
  generatedBy: string;
}

export interface ChangeRecord {
  json: string;
  markdown: string;
  digest: string;
  fileName: string;
  /** Ed25519 signature over the exact bytes of `json`; null when no signing key is set. */
  signature: ChangeRecordSignature | null;
}

const REVIEW_TEXT: Record<string, string> = { APPROVED: "approved", REQUEST_CHANGES: "requested changes", COMMENT: "commented" };

function reviewsAtHead(input: ChangeEvidenceInput) {
  return input.reviews
    .filter((review) => review.state === "APPROVED" || review.state === "REQUEST_CHANGES" || review.state === "COMMENT")
    .map((review) => ({
      reviewer: review.login,
      decision: REVIEW_TEXT[review.state] ?? review.state.toLowerCase(),
      commit: review.commitId,
      atHead: !review.stale && review.commitId === input.pull.headSha,
      submittedAt: review.submittedAt,
    }));
}

function separationOfDuties(input: ChangeEvidenceInput, reviews: ReturnType<typeof reviewsAtHead>) {
  const author = input.pull.authorLogin.toLowerCase();
  const writers = new Set([author, ...(input.contributors?.logins ?? []).map((login) => login.toLowerCase())]);
  const approvedAtHead = [...new Set(reviews.filter((review) => review.atHead && review.decision === "approved").map((review) => review.reviewer))];
  const independent = approvedAtHead.filter((login) => !writers.has(login.toLowerCase()));
  const ignored = approvedAtHead.filter((login) => writers.has(login.toLowerCase()));
  const v19Approvers = [...new Set(input.approvals.filter((approval) => approval.status === "approved").flatMap((approval) => approval.approvals.map((row) => row.name)))];
  const mergedBy = input.pull.mergedBy;
  return {
    rule: SEPARATION_RULE,
    author: input.pull.authorLogin,
    writers: input.contributors ? [...new Set(input.contributors.logins)].sort() : null,
    writersComplete: input.contributors ? input.contributors.complete : null,
    independentApprovers: independent,
    ignoredApprovals: ignored,
    v19Approvers,
    mergedBy,
    mergedByWriter: mergedBy ? writers.has(mergedBy.toLowerCase()) : null,
    met: (independent.length > 0 || v19Approvers.length > 0) && (input.contributors?.complete ?? true),
  };
}

export function buildChangeRecord(input: ChangeEvidenceInput, signer: ChangeRecordSigner | null = null): ChangeRecord {
  const reviews = reviewsAtHead(input);
  const body = {
    kind: "v19.change_record",
    version: CHANGE_RECORD_VERSION,
    generatedAt: input.generatedAt.toISOString(),
    generatedBy: input.generatedBy,
    server: input.server,
    repository: `${input.repository.owner}/${input.repository.name}`,
    pullRequest: {
      number: input.pull.number,
      title: input.pull.title,
      url: input.pull.htmlUrl,
      state: input.pull.state,
      draft: input.pull.draft,
      author: input.pull.authorLogin,
      base: input.pull.baseRef,
      head: input.pull.headRef,
      headSha: input.pull.headSha,
      openedAt: input.pull.createdAt,
      mergedAt: input.pull.mergedAt,
      mergedBy: input.pull.mergedBy,
      size: { additions: input.pull.additions, deletions: input.pull.deletions, files: input.pull.changedFiles },
      description: input.pull.body.slice(0, 4000),
    },
    commits: input.commits.map((commit) => ({ sha: commit.sha, author: commit.authorName, date: commit.date, message: commit.message.split("\n")[0].slice(0, 200) })),
    files: input.files.map((file) => ({ path: file.path, status: file.status, additions: file.additions, deletions: file.deletions, owners: [...(input.codeOwners?.files.find((owned) => owned.path === file.path)?.owners ?? [])] })),
    reviews,
    separationOfDuties: separationOfDuties(input, reviews),
    mergeCheck: input.verdict
      ? { state: input.verdict.state, summary: input.verdict.description, environments: input.verdict.environments, reasons: input.verdict.reasons, approvedIn: input.verdict.approvedIn ?? null, filesWaitingForOwners: [...(input.verdict.filesWaitingForOwners ?? [])] }
      : { state: input.pull.state === "open" ? "not_evaluated" : "closed", summary: input.pull.state === "open" ? "V19 couldn't evaluate this pull request." : "The pull request is no longer open; the check was taken when it merged or closed.", environments: [...input.environments], reasons: [], approvedIn: null, filesWaitingForOwners: [] },
    codeOwners: input.codeOwners ? { fileFound: input.codeOwners.fileFound, complete: input.codeOwners.complete } : null,
    risk: { level: input.risk.level, score: input.risk.score, findings: input.risk.findings.map((finding) => ({ flag: finding.flag, text: finding.text, where: [...finding.where] })) },
    checks: input.statuses.map((status) => ({ context: status.context, state: status.state, description: status.description })),
    v19Approvals: input.approvals.map((approval) => ({ environment: approval.environment, status: approval.status, requestedBy: approval.requestedBy, required: approval.requiredApprovals, approvers: approval.approvals.map((row) => ({ name: row.name, note: row.note })), requestedAt: approval.createdAt })),
    activity: [...input.activity].sort((a, b) => a.at.localeCompare(b.at)),
  };
  const json = JSON.stringify(body, null, 2);
  const digest = createHash("sha256").update(json).digest("hex");
  const base = `${input.repository.owner}-${input.repository.name}-pr${input.pull.number}-${input.pull.headSha.slice(0, 7)}`.replace(/[^A-Za-z0-9._-]/g, "_");
  const signature: ChangeRecordSignature | null = signer
    ? { alg: "Ed25519", keyId: signer.keyId, publicKey: signer.publicKey, value: signer.sign(json) }
    : null;
  return { json, digest, signature, markdown: renderMarkdown(body, digest, signature), fileName: `change-record-${base}` };
}

const cell = (value: unknown) => String(value ?? "—").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

function renderMarkdown(body: {
  generatedAt: string; generatedBy: string; server: string; repository: string;
  pullRequest: { number: number; title: string; url: string; state: string; draft: boolean; author: string; base: string; head: string; headSha: string; openedAt: string | null; mergedAt: string | null; mergedBy: string | null; size: { additions: number | null; deletions: number | null; files: number | null } };
  commits: Array<{ sha: string; author: string; date: string | null; message: string }>;
  files: Array<{ path: string; status: string; additions: number; deletions: number; owners: string[] }>;
  reviews: Array<{ reviewer: string; decision: string; commit: string | null; atHead: boolean; submittedAt: string | null }>;
  separationOfDuties: ReturnType<typeof separationOfDuties>;
  mergeCheck: { state: string; summary: string; environments: string[]; reasons: unknown[]; approvedIn: "server" | "v19" | null; filesWaitingForOwners: string[] };
  risk: { level: string; score: number; findings: Array<{ flag: string; text: string; where: string[] }> };
  checks: Array<{ context: string; state: string; description: string }>;
  v19Approvals: Array<{ environment: string; status: string; requestedBy: string; required: number; approvers: Array<{ name: string; note: string }>; requestedAt: string }>;
  activity: Array<{ at: string; kind: string; summary: string; actor: string | null }>;
}, digest: string, signature: ChangeRecordSignature | null): string {
  const pr = body.pullRequest;
  const lines: string[] = [];
  lines.push(`# Change record: ${body.repository}#${pr.number}`, "");
  lines.push(`**${cell(pr.title)}**`, "");
  lines.push("| | |", "|---|---|");
  lines.push(`| Pull request | [${body.repository}#${pr.number}](${pr.url}) |`);
  lines.push(`| State | ${pr.state}${pr.draft ? " (draft)" : ""} |`);
  lines.push(`| Author | ${cell(pr.author)} |`);
  lines.push(`| Into | \`${cell(pr.base)}\` from \`${cell(pr.head)}\` |`);
  lines.push(`| Head commit | \`${pr.headSha}\` |`);
  lines.push(`| Opened | ${cell(pr.openedAt)} |`);
  if (pr.mergedAt) lines.push(`| Merged | ${pr.mergedAt} by ${cell(pr.mergedBy)} |`);
  lines.push(`| Size | +${pr.size.additions ?? "?"} −${pr.size.deletions ?? "?"} in ${pr.size.files ?? "?"} files |`);
  lines.push(`| Server | ${body.server} |`, "");

  lines.push("## V19 merge check", "");
  lines.push(`**${body.mergeCheck.state}** — ${body.mergeCheck.summary}`, "");
  if (body.mergeCheck.environments.length) lines.push(`Environments this branch feeds: ${body.mergeCheck.environments.join(", ")}`, "");
  if (body.mergeCheck.approvedIn) lines.push(`The required approval was given ${body.mergeCheck.approvedIn === "v19" ? "in V19" : "on the server"}.`, "");
  if (body.mergeCheck.filesWaitingForOwners.length) lines.push(`Waiting for a code owner: ${body.mergeCheck.filesWaitingForOwners.map((path) => `\`${cell(path)}\``).join(", ")}`, "");

  const duties = body.separationOfDuties;
  lines.push("## Separation of duties", "");
  lines.push(`**${duties.met ? "Met" : "Not met"}.** ${duties.rule}`, "");
  lines.push("| | |", "|---|---|");
  lines.push(`| Wrote or committed the change | ${duties.writers ? cell([...new Set([duties.author, ...duties.writers])].join(", ")) : `${cell(duties.author)} (commits not read)`}${duties.writersComplete === false ? " — incomplete, too many commits to read" : ""} |`);
  lines.push(`| Approvals that counted | ${duties.independentApprovers.length ? cell(duties.independentApprovers.join(", ")) : "none on the server"}${duties.v19Approvers.length ? `; in V19: ${cell(duties.v19Approvers.join(", "))}` : ""} |`);
  if (duties.ignoredApprovals.length) lines.push(`| Approvals that didn't count | ${cell(duties.ignoredApprovals.join(", "))} (wrote or committed part of the change) |`);
  if (duties.mergedBy) lines.push(`| Merged by | ${cell(duties.mergedBy)}${duties.mergedByWriter ? " (also wrote or committed part of it)" : ""} |`);
  lines.push("");

  lines.push("## Reviews", "");
  if (body.reviews.length === 0) lines.push("No reviews.", "");
  else {
    lines.push("| Reviewer | Decision | On the head commit | When |", "|---|---|---|---|");
    for (const review of body.reviews) lines.push(`| ${cell(review.reviewer)} | ${review.decision} | ${review.atHead ? "yes" : `no (${review.commit?.slice(0, 7) ?? "unknown"})`} | ${cell(review.submittedAt)} |`);
    lines.push("");
  }

  lines.push("## V19 approvals", "");
  if (body.v19Approvals.length === 0) lines.push("No V19 approval requests on the head commit.", "");
  else for (const approval of body.v19Approvals) {
    lines.push(`- **${cell(approval.environment)}**: ${approval.status}, ${approval.approvers.length} of ${approval.required} (asked by ${cell(approval.requestedBy)}, ${approval.requestedAt})`);
    for (const approver of approval.approvers) lines.push(`  - ${cell(approver.name)}${approver.note ? `: “${cell(approver.note)}”` : ""}`);
  }
  if (body.v19Approvals.length) lines.push("");

  lines.push("## Risk", "");
  lines.push(`Level **${body.risk.level}** (score ${body.risk.score}).`, "");
  for (const finding of body.risk.findings) lines.push(`- ${cell(finding.text)}${finding.where.length ? ` — ${finding.where.slice(0, 5).map((where) => `\`${cell(where)}\``).join(", ")}${finding.where.length > 5 ? ` and ${finding.where.length - 5} more` : ""}` : ""}`);
  if (body.risk.findings.length) lines.push("");

  lines.push("## Checks on the head commit", "");
  if (body.checks.length === 0) lines.push("No checks reported.", "");
  else { lines.push("| Check | State | Detail |", "|---|---|---|"); for (const check of body.checks) lines.push(`| ${cell(check.context)} | ${check.state} | ${cell(check.description)} |`); lines.push(""); }

  lines.push(`## Files (${body.files.length})`, "");
  lines.push("| File | Change | Owners |", "|---|---|---|");
  for (const file of body.files) lines.push(`| \`${cell(file.path)}\` | ${file.status} +${file.additions} −${file.deletions} | ${file.owners.length ? cell(file.owners.join(", ")) : "—"} |`);
  lines.push("");

  lines.push(`## Commits (${body.commits.length})`, "");
  for (const commit of body.commits) lines.push(`- \`${commit.sha.slice(0, 12)}\` ${cell(commit.message)} — ${cell(commit.author)}, ${cell(commit.date)}`);
  lines.push("");

  lines.push("## V19 activity", "");
  if (body.activity.length === 0) lines.push("No V19 actions logged on this pull request.", "");
  else for (const event of body.activity) lines.push(`- ${event.at} — ${cell(event.summary)}${event.actor ? ` (${cell(event.actor)})` : ""}`);
  lines.push("");

  lines.push("---", "");
  lines.push(`Generated ${body.generatedAt} by ${cell(body.generatedBy)} with V19. SHA-256 of the JSON record: \`${digest}\`.`);
  if (signature) {
    lines.push("", `V19 signs the JSON form of this record with ${signature.alg} key \`${signature.keyId}\` (public key \`${signature.publicKey}\`, published at /api/trust/change-record-key). Download the signed record to check it offline, without V19.`);
  } else {
    lines.push("", "Not signed: this V19 server has no audit signing key set.");
  }
  return `${lines.join("\n")}\n`;
}
