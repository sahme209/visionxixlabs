import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, CircleDashed, Download, FlaskConical, ExternalLink, FileDiff, FileSignature, GitCommitHorizontal, GitMerge, GitPullRequest, Layers, ListOrdered, GitPullRequestClosed, MessageSquare, Package, Rocket, ShieldAlert, ShieldCheck, Sparkles, Users, XCircle } from "lucide-react";
import { PullApprovalDecision } from "@/components/cockpit/pulls/PullApprovalDecision";
import { AiSummaryPanel, AllowSecretButton, AskApprovalButton, AskExceptionForm, CommentForm, MergeBox, UpdateBranchButton } from "@/components/cockpit/code/CodeClientBits";
import { askableExceptionRules, EXCEPTION_RULE_LABEL, exceptionRuleNames } from "@/lib/integrations/forgejo/mergeExceptions";
import { listExceptionsFor, type ExceptionView } from "@/lib/integrations/forgejo/forgejoMergeExceptions";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT, Pill } from "@/components/cockpit/code/CodeChrome";
import { CodeMarkdown } from "@/components/cockpit/code/CodeMarkdown";
import { batchableSuggestions, commentAuthor, DiffFileCard, fileAnchor, ThreadView, type ThreadContext } from "@/components/cockpit/code/CodeViews";
import { SuggestionBatch } from "@/components/cockpit/code/CodeReviewBits";
import { cookies } from "next/headers";
import { ChangedFilesNav, DIFF_LAYOUT_COOKIE, DiffLayoutToggle } from "@/components/cockpit/code/CodeReviewProgress";
import { relativeTime, shortSha } from "@/components/cockpit/code/codeFormat";
import { codeBlobPath, codeChangeRecordPath, codeCommitPath, v19RunPathForTarget, codePullPath, codePullsPath, hostingDeployPath } from "@/lib/integrations/forgejo/codePaths";
import { loadPullReview } from "@/lib/integrations/forgejo/forgejoCode";
import { requirementsFor, type Requirement } from "@/lib/integrations/forgejo/mergeRequirements";
import { describePullRisk, FLAG_LABEL, RISK_LABEL } from "@/lib/integrations/forgejo/pullRisk";
import { fallbackSummary } from "@/lib/integrations/forgejo/forgejoPullSummary";
import { diffFileDigest, viewedStorageKey } from "@/lib/integrations/forgejo/reviewMarks";
import { isOnCurrentLine, unresolvedThreads } from "@/lib/integrations/forgejo/lineThreads";
import type { ParsedDiff } from "@/lib/integrations/forgejo/unifiedDiff";
import type { PullStack } from "@/lib/integrations/forgejo/pullStacks";
import { FAIL_TEXT, inQueueOrder, queueLine, queuePlace, REMOVE_TEXT, type FailReason, type RemoveReason } from "@/lib/integrations/forgejo/mergeQueue";
import { readQueue, type QueueView } from "@/lib/integrations/forgejo/mergeQueueServer";
import { autoMergeEnding, daysLeft, VIA_QUEUE, waitingLine } from "@/lib/integrations/forgejo/autoMerge";
import type { HistoryVerdict, SignatureState } from "@/lib/integrations/forgejo/historyRules";
import { openSecretFindings, secretPlace, type SecretEvidence } from "@/lib/integrations/forgejo/secretRule";
import { decideDependencies, dependencySummary, type DependencyEvidence } from "@/lib/integrations/forgejo/dependencyRule";
import { freshnessLine, NEEDS_SIGNED_UPDATE_TEXT } from "@/lib/integrations/forgejo/upToDateRule";
import { codePageContext, SEGMENT } from "../../../../codeAccess";
import { ReactionBar, ReviewersPanel } from "@/components/cockpit/code/CodeCollabBits";
import { ownersToRequest, reviewerSentence, reviewerSummary } from "@/lib/integrations/forgejo/reviewRequests";
import { readReactions } from "@/lib/integrations/forgejo/collaborationStore";

export const dynamic = "force-dynamic";

/** The text of one line in the pull request's diff, when the diff shows it. */
function lineTextAt(diff: ParsedDiff | null, path: string, side: "new" | "old", line: number): string | null {
  const file = diff?.files.find((entry) => entry.path === path);
  for (const hunk of file?.hunks ?? []) {
    for (const row of hunk.lines) {
      if (row.kind === "meta") continue;
      if (side === "new" && row.kind !== "del" && row.newNumber === line) return row.text;
      if (side === "old" && row.kind !== "add" && row.oldNumber === line) return row.text;
    }
  }
  return null;
}

function StateIcon({ state }: { state: Requirement["state"] }) {
  if (state === "ok") return <CheckCircle2 aria-label="Done" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />;
  if (state === "failed") return <XCircle aria-label="Blocking" className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />;
  return <CircleDashed aria-label="Waiting" className="mt-0.5 h-4 w-4 shrink-0 text-amber-200" />;
}

function Card({ title, icon, children, tone }: { title: string; icon: ReactNode; children: ReactNode; tone?: string }) {
  return (
    <section className={`rounded-xl border p-4 ${tone ?? "border-white/10 bg-white/[0.02]"}`}>
      <h2 className="flex items-center gap-2 text-[13px] font-medium text-zinc-100">{icon}{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** Credentials the pull request's commits add (secret protection rule). Kind and place only, never the value. */
function SecretsCard({ secrets, repository, number, canManage, owner, repo }: { secrets: SecretEvidence; repository: string; number: number; canManage: boolean; owner: string; repo: string }) {
  const open = openSecretFindings(secrets);
  const allowed = secrets.findings.filter((finding, index, all) => finding.allowed && all.findIndex((other) => other.fingerprint === finding.fingerprint) === index);
  const blocked = !secrets.complete || open.length > 0;
  return (
    <Card title="Secrets" icon={blocked ? <ShieldAlert aria-hidden className="h-4 w-4 text-rose-300" /> : <ShieldCheck aria-hidden className="h-4 w-4 text-emerald-300" />} tone={blocked ? "border-rose-400/30 bg-rose-400/[0.04]" : undefined}>
      {!secrets.complete && <p className="text-[12px] text-rose-200">V19 couldn&apos;t read every commit (50 or more, a diff over 3 MB, or a failed read), so this doesn&apos;t pass.</p>}
      {secrets.complete && open.length === 0 && allowed.length === 0 && <p className="text-[12px] text-zinc-400">No commit adds a credential in a format V19 looks for. That isn&apos;t proof there are none.</p>}
      {open.length > 0 && (
        <>
          <p className="text-[12px] text-zinc-400">These commits add a credential. Removing it in a later commit isn&apos;t enough: rewrite the branch without it, and revoke it wherever it works.</p>
          <ul className="mt-2 space-y-2">
            {open.map((finding) => (
              <li key={finding.fingerprint} className="text-[12px] text-rose-200">
                <Link href={codeCommitPath(owner, repo, finding.commit)} className="hover:underline">{secretPlace(finding)}</Link>
                {canManage && <div><AllowSecretButton repository={repository} number={number} fingerprint={finding.fingerprint} /></div>}
              </li>
            ))}
          </ul>
        </>
      )}
      {allowed.length > 0 && (
        <ul className="mt-2 space-y-1">
          {allowed.map((finding) => <li key={finding.fingerprint} className="text-[12px] text-zinc-400">Allowed by {finding.allowed?.by ?? "an admin"} {relativeTime(finding.allowed?.at ?? null)}: {secretPlace(finding)}. &ldquo;{finding.allowed?.reason}&rdquo;</li>)}
        </ul>
      )}
    </Card>
  );
}

const CHANGE_WORD = { added: "added", removed: "removed", upgraded: "upgraded", downgraded: "downgraded", changed: "changed" } as const;

/** What the pull request changes in its lockfiles: blocked findings, ones worth a look, and the package changes. */
function DependenciesCard({ evidence, required }: { evidence: DependencyEvidence; required: boolean }) {
  const decision = decideDependencies(evidence);
  const report = evidence.report;
  const failing = required && (decision.unverifiable || decision.blocked.length > 0);
  const findings = report?.findings ?? [];
  return (
    <Card title="Dependencies" icon={<Package aria-hidden className={`h-4 w-4 ${failing ? "text-rose-300" : findings.length > 0 ? "text-amber-200" : "text-zinc-300"}`} />} tone={failing ? "border-rose-400/30 bg-rose-400/[0.04]" : undefined}>
      <p className="text-[12px] text-zinc-400">{dependencySummary(evidence)}</p>
      {!required && <p className="mt-1 text-xs text-zinc-500">Shown for information with the default policy; no rule needs it before merging.</p>}
      {findings.length > 0 && (
        <ul className="mt-2 space-y-2">
          {findings.slice(0, 8).map((finding) => (
            <li key={`${finding.rule}-${finding.name}-${finding.to}`} className={`text-[12px] ${finding.action === "block" ? "text-rose-200" : "text-amber-100"}`}>
              <span className="font-medium">{finding.action === "block" ? "Blocks: " : "Worth a look: "}</span>{finding.why}
              <div className="text-xs text-zinc-500">{finding.fix}</div>
            </li>
          ))}
          {findings.length > 8 && <li className="text-xs text-zinc-500">and {findings.length - 8} more</li>}
        </ul>
      )}
      {report && report.changes.length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {report.changes.slice(0, 8).map((change) => (
            <li key={`${change.file}-${change.name}`} className="text-xs text-zinc-400">
              <span className="font-mono text-zinc-300">{change.name}</span> {CHANGE_WORD[change.change]}{change.from && change.to ? ` ${change.from} → ${change.to}` : change.to ? ` ${change.to}` : change.from ? ` ${change.from}` : ""}{change.direct ? " (direct)" : ""}
            </li>
          ))}
          {report.changes.length > 8 && <li className="text-xs text-zinc-500">and {report.changes.length - 8} more package changes</li>}
        </ul>
      )}
      <p className="mt-2 text-xs text-zinc-500">V19 reads npm, Cargo, Go and pip lockfiles. It does not check for known vulnerabilities.</p>
    </Card>
  );
}

/** Why an entry left the queue, in plain words. */
function queueOutcome(entry: QueueView["recent"][number]): string {
  if (entry.state === "merged") return entry.reason === "no_checks" ? "merged (no checks reported, so only a clean merge was proven)" : "merged after its checks passed";
  if (entry.state === "failed") return `${FAIL_TEXT[entry.reason as FailReason] ?? "failed"}${entry.reasonContexts.length ? ` (${entry.reasonContexts.slice(0, 3).join(", ")})` : ""}`;
  if (entry.reason === "by_person") return "taken out by a person";
  return REMOVE_TEXT[entry.reason as RemoveReason] ?? "left the queue";
}

/** The merge queue of this pull request's target branch: what's ahead, what's being tested, how this one last left it. */
const SIGNATURE_TEXT: Record<SignatureState, string> = { verified: "Verified", other_signer: "Signed by someone else", unverified: "Not verified", unsigned: "Not signed", not_known: "Not known" };

function HistoryCard({ history, owner, repo }: { history: HistoryVerdict; owner: string; repo: string }) {
  const blocked = history.blocking.length > 0;
  return (
    <Card title="Signatures and history" icon={<FileSignature aria-hidden className={`h-4 w-4 ${blocked ? "text-rose-300" : history.signatures.length > 0 && history.verifiedCount === history.signatures.length ? "text-emerald-300" : "text-zinc-300"}`} />} tone={blocked ? "border-rose-400/30 bg-rose-400/[0.04]" : undefined}>
      <p className="text-[12px] text-zinc-400">{history.line}</p>
      {blocked && <ul className="mt-2 space-y-1">{history.blocking.map((b) => <li key={b} className="text-[12px] text-rose-200">{b}.</li>)}</ul>}
      {history.signatures.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {history.signatures.slice(0, 8).map((s) => (
            <li key={s.sha} className="flex items-center gap-2 text-[12px]">
              <Link href={codeCommitPath(owner, repo, s.sha)} className="font-mono text-sky-200 hover:underline">{s.sha.slice(0, 7)}</Link>
              <span className="min-w-0 flex-1 truncate text-zinc-300" title={s.title}>{s.title}</span>
              <Pill tone={s.state === "verified" ? "emerald" : s.state === "other_signer" ? "rose" : s.state === "not_known" ? undefined : "amber"}>{SIGNATURE_TEXT[s.state]}{s.state === "verified" && s.signer ? ` · ${s.signer}` : ""}</Pill>
            </li>
          ))}
          {history.signatures.length > 8 && <li className="text-[12px] text-zinc-500">and {history.signatures.length - 8} more.</li>}
        </ul>
      )}
    </Card>
  );
}

function QueueCard({ queue, current, baseRef, owner, repo }: { queue: QueueView; current: number; baseRef: string; owner: string; repo: string }) {
  const line = inQueueOrder(queue.active.filter((entry) => entry.baseRef === baseRef));
  const last = queue.recent.find((entry) => entry.number === current);
  const lastIsNews = last && !line.some((entry) => entry.number === current);
  if (line.length === 0 && !lastIsNews) return null;
  return (
    <Card title={line.length ? `Merge queue for ${baseRef} · ${line.length}` : "Merge queue"} icon={<ListOrdered aria-hidden className="h-4 w-4 text-sky-300" />}>
      {lastIsNews && last && <p className={`text-[12px] ${last.state === "failed" ? "text-amber-200" : "text-zinc-300"}`}>Last time in the queue, this {queueOutcome(last)}{last.finishedAt ? `, ${relativeTime(last.finishedAt.toISOString())}` : ""}.</p>}
      {line.length > 0 && (
        <ol className={`space-y-1.5 ${lastIsNews ? "mt-3" : ""}`}>
          {line.map((entry, index) => (
            <li key={entry.id} className="text-[12px]">
              <Link href={codePullPath(owner, repo, entry.number)} aria-current={entry.number === current ? "page" : undefined} className={`flex min-w-0 gap-1.5 rounded px-1 py-0.5 ${entry.number === current ? "bg-white/[0.06] text-zinc-100" : "text-zinc-300 hover:text-sky-200 hover:underline"}`}>
                <span className="shrink-0 font-mono text-zinc-500">{index + 1}.</span>
                <span className="shrink-0 font-mono text-zinc-500">#{entry.number}</span>
                <span className="truncate" title={entry.title}>{entry.title}</span>
              </Link>
              <p className="pl-6 text-zinc-500">{queueLine(entry, index + 1, line.length)}</p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

/** The chain of pull requests this one is part of, bottom first, with what merging does to it. */
function StackCard({ stack, current, owner, repo }: { stack: PullStack; current: number; owner: string; repo: string }) {
  const here = stack.entries.find((entry) => entry.number === current);
  const below = here?.parent ?? null;
  return (
    <Card title={`Stack of ${stack.entries.length}`} icon={<Layers aria-hidden className="h-4 w-4 text-sky-300" />}>
      <p className="text-[12px] text-zinc-400">
        {below === null
          ? `This is the bottom of the stack and lands on ${stack.landsOn}. Merging it in V19 moves the pull request above onto ${stack.landsOn} and brings it up to date.`
          : `This builds on #${below} and merges into its branch, not ${stack.landsOn}. Merge #${below} first; V19 then moves this one onto ${stack.landsOn} and brings it up to date.`}
      </p>
      <ol className="mt-3 space-y-1.5">
        {stack.entries.map((entry) => (
          <li key={entry.number} style={{ paddingLeft: `${Math.min(entry.depth, 6) * 12}px` }} className="text-[12px]">
            <Link href={codePullPath(owner, repo, entry.number)} aria-current={entry.number === current ? "page" : undefined} className={`flex min-w-0 gap-1.5 rounded px-1 py-0.5 ${entry.number === current ? "bg-white/[0.06] text-zinc-100" : "text-zinc-300 hover:text-sky-200 hover:underline"}`}>
              <span className="shrink-0 font-mono text-zinc-500">#{entry.number}</span>
              <span className="truncate" title={entry.title}>{entry.title}</span>
              {entry.draft && <span className="shrink-0 text-zinc-500">draft</span>}
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** One pull request: conversation, merge check, risk, AI summary, approvals, merge; commits; files changed. */
export default async function CodePullPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string; number: string }>; searchParams: Promise<{ tab?: string; diff?: string }> }) {
  const { owner, repo, number: rawNumber } = await params;
  const number = Number.parseInt(rawNumber, 10);
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo) || !Number.isInteger(number) || number < 1 || String(number) !== rawNumber) notFound();
  const query = await searchParams;
  const tab = query.tab === "files" ? "files" : query.tab === "commits" ? "commits" : "conversation";
  // ?diff=split|unified for a shared link; otherwise the reviewer's remembered choice.
  const savedLayout = (await cookies()).get(DIFF_LAYOUT_COOKIE)?.value;
  const layout: "unified" | "split" = (query.diff ?? savedLayout) === "split" ? "split" : "unified";
  const { organizationId, userId, canMerge, canManage } = await codePageContext(codePullPath(owner, repo, number));
  const loaded = await loadPullReview(organizationId, userId, owner, repo, number).catch(() => ({ ok: false as const, error: "forgejo_api_failed" as const }));
  if (!loaded.ok) return <CodeUnavailable title={`${owner}/${repo}#${number}`} message={FORGEJO_ERROR_TEXT[loaded.error] ?? FORGEJO_ERROR_TEXT.forgejo_api_failed} action={{ href: codePullsPath(owner, repo), label: "Back to pull requests" }} />;
  const data = loaded.data;
  const { pull, verdict, risk, meta } = data;
  const writers = new Set([pull.authorLogin, ...(data.contributors?.logins ?? [])].map((login) => login.toLowerCase()));
  const signedRecords = Boolean(process.env.AUDIT_SIGNING_KEY && process.env.AUDIT_SIGNING_KEY.trim().length >= 32);
  const repository = `${data.repository.owner}/${data.repository.name}`;
  const requirements = requirementsFor(data);
  const pendingApprovals = data.approvals.filter((approval) => approval.status === "pending");
  const approvedApprovals = data.approvals.filter((approval) => approval.status === "approved");
  const ownersByFile = new Map((data.codeOwners?.files ?? []).map((file) => [file.path, [...file.owners]]));
  const waiting = new Set(verdict?.filesWaitingForOwners ?? []);
  const blockedText = !verdict || verdict.state === "success" ? "" : "Merging unlocks once every item above is ticked.";
  const lineTarget = pull.state === "open" ? { repository, number: pull.number, headSha: pull.headSha } : null;
  const viewedKey = viewedStorageKey(repository, pull.number);
  const digests = new Map((data.diff?.files ?? []).map((file) => [file.path, diffFileDigest(file)]));
  const threadContext: ThreadContext = { repository, number: pull.number, headSha: pull.headSha, headRef: pull.headRef, open: pull.state === "open" };
  const unresolved = unresolvedThreads(data.threads);
  const history = data.history;
  const historyBlocked = Boolean(history && history.blocking.length > 0);
  const ready = pull.state === "open" && verdict?.state === "success" && pull.mergeable !== false && !historyBlocked;
  // Waiting only because the branch is behind: the merge queue tests it on the latest target, so it may join.
  const queueReady = ready || (pull.state === "open" && verdict?.state === "pending" && verdict.reasons.length > 0 && verdict.reasons.every((reason) => reason === "branch_behind") && pull.mergeable !== false && !historyBlocked);
  const freshness = data.freshness;
  const behind = freshness && freshness.evidence.complete && !freshness.evidence.viaQueue ? freshness.evidence.behind : 0;
  const queue = await readQueue(organizationId, data.repository.id);
  const exceptions: ExceptionView[] | null = pull.state === "open" ? await listExceptionsFor(organizationId, data.repository.owner, data.repository.name, pull.number, pull.headSha).catch(() => null) : [];
  const askable = pull.state === "open" && canMerge && verdict ? askableExceptionRules(data.rules.filter((rule) => data.environments.includes(rule.environmentName)), verdict.reasons) : [];
  const openExceptionRules = new Set((exceptions ?? []).filter((item) => item.status === "pending" || item.status === "approved").flatMap((item) => item.rules));
  const askRules = askable.filter((rule) => !openExceptionRules.has(rule)).map((rule) => ({ rule, label: EXCEPTION_RULE_LABEL[rule] }));
  const place = queue ? queuePlace(queue.active, pull.number) : null;
  const waitingEntry = pull.state === "open" ? queue?.waiting.find((entry) => entry.number === pull.number) ?? null : null;
  const autoMerge = waitingEntry ? {
    byName: waitingEntry.queuedByName,
    viaQueue: waitingEntry.reason === VIA_QUEUE,
    style: waitingEntry.style,
    daysLeft: daysLeft(waitingEntry, new Date()),
    line: waitingLine({ headSha: waitingEntry.headSha, enqueuedAt: waitingEntry.enqueuedAt, viaQueue: waitingEntry.reason === VIA_QUEUE }, waitingEntry.reasonContexts),
  } : null;
  const lastAutoMerge = pull.state === "open" ? queue?.autoRecent.find((entry) => entry.number === pull.number && entry.reason !== "auto:merged") ?? null : null;
  const requested = pull.requestedReviewers ?? [];
  const ownerLogins = data.codeOwners?.complete ? [...new Set(data.codeOwners.files.flatMap((file) => file.owners))] : [];
  const humanReviews = data.reviews.filter((review) => data.botLogin === null || review.login.toLowerCase() !== data.botLogin);
  const reviewerLines = reviewerSummary({ requested, reviews: humanReviews, owners: ownerLogins, author: pull.authorLogin });
  const ownersMissing = pull.state === "open" ? ownersToRequest({ owners: data.codeOwners, author: pull.authorLogin, botLogin: data.botLogin, alreadyRequested: requested, reviewed: humanReviews.filter((review) => review.state.toUpperCase() !== "REQUEST_REVIEW" && !review.stale).map((review) => review.login) }) : [];
  const reactions = await readReactions(organizationId, data.repository.id, [`pull:${pull.number}`, ...data.comments.map((comment) => `comment:${comment.id}`)], userId);
  const reactionsFor = (subject: string) => (reactions ? reactions[subject] ?? [] : null);
  const timeline = [
    ...data.reviews.filter((review) => review.state === "APPROVED" || review.state === "REQUEST_CHANGES" || review.body.trim()).map((review) => ({ kind: "review" as const, at: review.submittedAt ?? "", review })),
    ...data.comments.map((comment) => ({ kind: "comment" as const, at: comment.createdAt ?? "", comment })),
    ...data.threads.map((thread) => ({ kind: "thread" as const, at: thread.createdAt ?? "", thread })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const stateBadge = pull.state === "merged" ? <Pill tone="violet"><GitMerge aria-hidden className="h-3 w-3" />Merged</Pill>
    : pull.state === "closed" ? <Pill tone="rose"><GitPullRequestClosed aria-hidden className="h-3 w-3" />Closed</Pill>
    : pull.draft ? <Pill><GitPullRequest aria-hidden className="h-3 w-3" />Draft</Pill>
    : <Pill tone="emerald"><GitPullRequest aria-hidden className="h-3 w-3" />Open</Pill>;
  const tabLink = (id: "conversation" | "commits" | "files", label: string, icon: ReactNode, count?: number) => (
    <Link href={codePullPath(owner, repo, number, id === "conversation" ? undefined : id)} aria-current={tab === id ? "page" : undefined} className={`inline-flex items-center gap-2 border-b-2 px-3 pb-2.5 pt-1 text-[13px] ${tab === id ? "border-zinc-100 text-zinc-100" : "border-transparent text-zinc-400 hover:text-white"}`}>
      {icon}{label}{count !== undefined && <span className="rounded-full bg-white/10 px-1.5 text-[12px] text-zinc-200">{count}</span>}
    </Link>
  );

  return (
    <div className="space-y-4">
      <CodeRepoHeader owner={owner} name={repo} repo={meta} active="pulls" trail={[{ label: "Pull requests", href: codePullsPath(owner, repo) }, { label: `#${number}` }]} />
      <div>
        <h1 className="text-2xl font-medium tracking-tight text-zinc-100">{pull.title} <span className="font-normal text-zinc-500">#{pull.number}</span></h1>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-zinc-400">
          {stateBadge}
          <span><span className="font-medium text-zinc-200">{pull.authorLogin}</span> {pull.state === "merged" ? `merged ${relativeTime(pull.mergedAt)}` : `wants to merge ${data.commits.length} commit${data.commits.length === 1 ? "" : "s"}`} into <code className="rounded bg-sky-400/10 px-1.5 py-px font-mono text-[12px] text-sky-200">{pull.baseRef}</code> from <code className="rounded bg-sky-400/10 px-1.5 py-px font-mono text-[12px] text-sky-200">{pull.headRef}</code></span>
          <span className="text-emerald-300">+{risk.totals.additions}</span><span className="text-rose-300">−{risk.totals.deletions}</span>
          <span className="ml-auto flex items-center gap-2">
            <a href={codeChangeRecordPath(owner, repo, pull.number)} download title="Who wrote it, which commits, who reviewed which commit, the merge check, owners, risk, V19 approvals and every V19 action, with a SHA-256 digest" className="cockpit-btn cockpit-btn-sm gap-1.5"><Download aria-hidden className="h-3.5 w-3.5" />Change record</a>
            {signedRecords && <a href={codeChangeRecordPath(owner, repo, pull.number, "signed")} download title="The change record's JSON with V19's Ed25519 signature, to check offline against the key at /api/trust/change-record-key" className="cockpit-btn cockpit-btn-sm gap-1.5"><ShieldCheck aria-hidden className="h-3.5 w-3.5" />Signed copy</a>}
            <Link href={hostingDeployPath(owner, repo, pull.headRef)} className="cockpit-btn cockpit-btn-sm gap-1.5"><Rocket aria-hidden className="h-3.5 w-3.5" />Deploy this branch</Link>
            <a href={pull.htmlUrl} target="_blank" rel="noreferrer noopener" className="cockpit-btn cockpit-btn-sm gap-1">On server<ExternalLink aria-hidden className="h-3 w-3" /></a>
          </span>
        </div>
        <div className="mt-4 flex gap-1 border-b border-white/10">
          {tabLink("conversation", "Conversation", <MessageSquare aria-hidden className="h-4 w-4" />, timeline.length)}
          {tabLink("commits", "Commits", <GitCommitHorizontal aria-hidden className="h-4 w-4" />, data.commits.length)}
          {tabLink("files", "Files changed", <FileDiff aria-hidden className="h-4 w-4" />, data.files.length)}
        </div>
      </div>

      {tab === "files" && (
        <div className="grid gap-4 xl:grid-cols-[16rem_minmax(0,1fr)]">
          <nav aria-label="Changed files" className="hidden xl:block">
            <ChangedFilesNav storageKey={viewedKey} files={data.files.map((file) => ({ path: file.path, anchor: fileAnchor(file.path), status: file.status, digest: digests.get(file.path) ?? "", flagged: (risk.fileFlags[file.path]?.length ?? 0) > 0 }))} />
          </nav>
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
            {lineTarget ? <p className="min-w-0 flex-1 text-[12px] text-zinc-500">Hover a line and press <span className="rounded bg-sky-500 px-1 text-white">+</span> to comment on it, or to suggest new text the author can apply in one click. Comments land on commit <code className="font-mono">{shortSha(pull.headSha)}</code>.{data.threads.length > 0 ? ` ${unresolved.length} of ${data.threads.length} conversation${data.threads.length === 1 ? "" : "s"} unresolved.` : ""}</p> : <span />}
            <DiffLayoutToggle layout={layout} />
            </div>
            {pull.state === "open" && (!pull.headRepo || pull.headRepo.toLowerCase() === repository.toLowerCase()) && (
              <SuggestionBatch repository={repository} number={pull.number} headSha={pull.headSha} headRef={pull.headRef} suggestions={batchableSuggestions(data.threads, (thread) => lineTextAt(data.diff, thread.path, thread.side, thread.line), pull.headSha, data.botLogin)} />
            )}
            {data.diffTooLarge && <p className="rounded-xl border border-white/10 bg-white/4 px-4 py-3 text-[13px] text-amber-100">This diff is too large to show here in full. The file list and risk check still cover every file; open the pull request on the server for the full diff.</p>}
            {(data.diff?.files ?? []).map((file) => (
              <DiffFileCard key={file.path} layout={layout} viewed={{ storageKey: viewedKey, digest: digests.get(file.path) ?? "" }} file={file} owners={ownersByFile.get(file.path) ?? []} flags={risk.fileFlags[file.path] ?? []} waitingForOwner={waiting.has(file.path)} viewHref={file.status === "deleted" ? undefined : codeBlobPath(owner, repo, pull.headRef, file.path)} threads={data.threads.filter((thread) => thread.path === file.path)} target={lineTarget} context={threadContext} botLogin={data.botLogin} />
            ))}
            {data.diff?.truncated && <p className="text-xs text-zinc-500">More files changed than V19 shows inline.</p>}
          </div>
        </div>
      )}

      {tab === "commits" && (
        <ol className="overflow-hidden rounded-xl border border-white/10">
          {data.commits.map((commit) => (
            <li key={commit.sha} className="flex flex-wrap items-center gap-3 border-b border-white/[0.06] px-4 py-3 last:border-0">
              <GitCommitHorizontal aria-hidden className="h-4 w-4 text-zinc-500" />
              <div className="min-w-0 flex-1">
                <Link href={codeCommitPath(owner, repo, commit.sha)} className="block truncate text-[13px] text-zinc-100 hover:underline">{commit.title}</Link>
                <p className="text-[12px] text-zinc-500">{commit.authorName} · {relativeTime(commit.date)}</p>
              </div>
              <Link href={codeCommitPath(owner, repo, commit.sha)} className="rounded bg-white/5 px-2 py-0.5 font-mono text-[12px] text-zinc-300 hover:text-white">{shortSha(commit.sha)}</Link>
              {commit.sha === pull.headSha && <Pill tone="sky">Head</Pill>}
            </li>
          ))}
          {data.commits.length === 0 && <li className="px-4 py-6 text-center text-[13px] text-zinc-500">No commits.</li>}
        </ol>
      )}

      {tab === "conversation" && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-4">
            <article className="overflow-hidden rounded-xl border border-white/10">
              <header className="border-b border-white/10 bg-white/[0.03] px-4 py-2 text-[12px] text-zinc-400"><span className="font-medium text-zinc-200">{pull.authorLogin}</span> opened this {relativeTime(pull.createdAt)}</header>
              <div className="px-4 py-4">{pull.body.trim() ? <CodeMarkdown source={pull.body} /> : <p className="cockpit-empty-line">No description provided.</p>}</div>
              <div className="border-t border-white/5 px-4 py-2"><ReactionBar repository={repository} subject={`pull:${pull.number}`} initial={reactionsFor(`pull:${pull.number}`)} /></div>
            </article>

            <ol className="space-y-3 border-l border-white/10 pl-4">
              {timeline.map((item) => {
                if (item.kind === "review") {
                  const review = item.review;
                  const approved = review.state === "APPROVED";
                  const changes = review.state === "REQUEST_CHANGES";
                  const isBot = data.botLogin !== null && review.login.toLowerCase() === data.botLogin;
                  return (
                    <li key={`r${review.id}`} className="relative">
                      <span aria-hidden className={`absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full ${approved ? "bg-emerald-400" : changes ? "bg-rose-400" : "bg-zinc-500"}`} />
                      <p className="text-[12px] text-zinc-400"><span className="font-medium text-zinc-200">{review.login}</span> {approved ? "approved these changes" : changes ? "requested changes" : "reviewed"} {relativeTime(review.submittedAt)}{review.commitId && review.commitId !== pull.headSha ? <> on an older commit <span className="text-amber-200">(doesn&apos;t count for the latest)</span></> : null}{review.stale ? " (dismissed)" : ""}{isBot ? " (V19's account, never counted)" : ""}{approved && !isBot && writers.has(review.login.toLowerCase()) ? <span className="text-zinc-500"> (wrote or committed part of this change, so it doesn&apos;t count)</span> : null}</p>
                      {review.body.trim() && <div className="mt-2 rounded-xl border border-white/10 px-4 py-3"><CodeMarkdown source={review.body} /></div>}
                    </li>
                  );
                }
                if (item.kind === "thread") {
                  const thread = item.thread;
                  const currentText = lineTextAt(data.diff, thread.path, thread.side, thread.line);
                  const outdated = !isOnCurrentLine(thread, currentText, pull.headSha);
                  return (
                    <li key={`t${thread.rootId}`} className="relative">
                      <span aria-hidden className={`absolute -left-[1.4rem] top-3 h-2.5 w-2.5 rounded-full ${thread.resolved ? "bg-emerald-500/70" : "bg-sky-500/70"}`} />
                      <article className="overflow-hidden rounded-xl border border-white/10">
                        <header className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-2 text-[12px] text-zinc-400">
                          <span>Conversation on</span>
                          <Link href={`${codePullPath(owner, repo, number, "files")}#${fileAnchor(thread.path)}`} className="font-mono text-[12px] text-sky-200 hover:underline">{thread.path}{thread.side === "old" ? " (old)" : ""} line {thread.line}</Link>
                          {outdated && <Pill tone="amber">Outdated</Pill>}
                          {thread.resolved ? <Pill tone="emerald">Resolved</Pill> : <Pill tone="sky">Open</Pill>}
                        </header>
                        <div className="px-4 py-3"><ThreadView thread={thread} botLogin={data.botLogin} lineText={currentText} outdated={outdated} context={threadContext} textAt={outdated ? null : (line) => lineTextAt(data.diff, thread.path, "new", line)} /></div>
                      </article>
                    </li>
                  );
                }
                const comment = item.comment;
                const { author, body, viaV19: via } = commentAuthor(comment.login, comment.body, data.botLogin);
                return (
                  <li key={`c${comment.id}`} className="relative">
                    <span aria-hidden className="absolute -left-[1.4rem] top-3 h-2.5 w-2.5 rounded-full bg-zinc-600" />
                    <article className="overflow-hidden rounded-xl border border-white/10">
                      <header className="flex items-center gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-2 text-[12px] text-zinc-400"><span className="font-medium text-zinc-200">{author}</span>{via && <Pill tone="sky">via V19</Pill>}<span>commented {relativeTime(comment.createdAt)}</span></header>
                      <div className="px-4 py-3"><CodeMarkdown source={body} /></div>
                      <div className="border-t border-white/5 px-4 py-2"><ReactionBar repository={repository} subject={`comment:${comment.id}`} initial={reactionsFor(`comment:${comment.id}`)} /></div>
                    </article>
                  </li>
                );
              })}
            </ol>

            {pull.state === "open" && (
              <section className={`rounded-xl border p-4 ${ready ? "border-emerald-400/30 bg-emerald-400/[0.04]" : verdict?.state === "failure" ? "border-rose-400/25 bg-rose-400/[0.03]" : "border-white/10 bg-white/4"}`}>
                <div className="flex items-start gap-3">
                  {ready ? <ShieldCheck aria-hidden className="mt-0.5 h-5 w-5 text-emerald-300" /> : <ShieldAlert aria-hidden className={`mt-0.5 h-5 w-5 ${verdict?.state === "failure" ? "text-rose-300" : "text-zinc-300"}`} />}
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[14px] font-medium text-zinc-100">{place ? "In the merge queue" : autoMerge ? "Merges when ready" : ready ? "Ready to merge" : pull.mergeable === false ? "This branch has conflicts" : verdict?.state === "failure" ? "Merging is blocked" : "Waiting on the merge check"}</h2>
                    <p className="mt-0.5 text-[12px] text-zinc-400">{data.environments.length > 0 ? `${pull.baseRef} feeds ${data.environments.join(", ")}. V19's rules for those environments decide.` : `No V19 deploy rule covers ${pull.baseRef}; only the server's own branch protection applies.`}</p>
                    {requirements.length > 0 && (
                      <ul className="mt-3 space-y-2">
                        {requirements.map((item) => <li key={item.label} className="flex gap-2 text-[13px]">{item.trial ? <FlaskConical aria-label="On trial, not blocking" className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" /> : item.excepted ? <ShieldCheck aria-label="Excepted for this commit" className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" /> : <StateIcon state={item.state} />}<span><span className="font-medium text-zinc-200">{item.label}</span>{item.trial && <> <Pill tone="sky">Trial{item.state === "ok" ? "" : item.state === "failed" ? ", would fail" : ", would wait"}</Pill></>}{item.excepted && <> <Pill tone="violet">Exception approved</Pill></>} <span className="text-zinc-400">{item.detail}</span></span></li>)}
                      </ul>
                    )}
                    {freshness && !place && (freshness.required || behind > 0 || !freshness.evidence.complete) && (
                      <div className="mt-3 flex flex-wrap items-center gap-3 text-[12px]">
                        <span className={behind > 0 && freshness.required ? "text-amber-200" : "text-zinc-400"}>{freshnessLine(freshness.evidence, pull.baseRef)}{freshness.required ? "; the rule for this branch needs it up to date before merging (the merge queue counts)." : "."}</span>
                        {behind > 0 && canMerge && pull.mergeable !== false && (freshness.updateStyle === "none"
                          ? <span className="text-zinc-500">{NEEDS_SIGNED_UPDATE_TEXT}.</span>
                          : <UpdateBranchButton repository={repository} number={pull.number} headSha={pull.headSha} baseRef={pull.baseRef} behind={behind} style={freshness.updateStyle} />)}
                      </div>
                    )}
                    {exceptions === null && <p className="mt-3 text-[12px] text-amber-200">V19 couldn&apos;t read the exceptions asked for on this commit. Try again shortly.</p>}
                    {exceptions && exceptions.length > 0 && (
                      <ul className="mt-3 space-y-1 text-[12px]">
                        {exceptions.map((item) => (
                          <li key={item.id} className="text-zinc-300">
                            <Pill tone={item.status === "approved" ? "violet" : item.status === "pending" ? undefined : "rose"}>{item.status === "approved" ? "Exception approved" : item.status === "pending" ? "Exception asked" : item.status === "used" ? "Exception used" : `Exception ${item.status}`}</Pill>{" "}
                            {exceptionRuleNames(item.rules)} for {item.environment}, asked by {item.requestedBy}{item.approvedBy && item.status !== "pending" ? `, decided by ${item.approvedBy}` : ""}: <span className="text-zinc-400">{item.why}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {askRules.length > 0 && <AskExceptionForm repository={repository} number={pull.number} headSha={pull.headSha} rules={askRules} />}
                    {unresolved.length > 0 && <p className="mt-3 text-[12px] text-sky-200">{unresolved.length} review conversation{unresolved.length === 1 ? " is" : "s are"} still open. Resolve {unresolved.length === 1 ? "it" : "them"} once answered; V19 records who resolved each.</p>}
                    <div className="mt-4"><MergeBox repository={repository} number={pull.number} headSha={pull.headSha} headRef={pull.headRef} baseRef={pull.baseRef} canMerge={canMerge} ready={ready} queueReady={queueReady} queue={place} queueOffered={queue !== null} autoMerge={autoMerge} allowedStyles={history?.allowedStyles} blockedText={pull.mergeable === false ? "Resolve the conflicts with the target branch first." : historyBlocked && verdict?.state === "success" ? `History rules: ${history!.blocking.join("; ")}.` : blockedText} /></div>
                    {!autoMerge && !place && lastAutoMerge && <p className={`mt-2 text-[12px] ${lastAutoMerge.state === "failed" ? "text-amber-200" : "text-zinc-400"}`}>Merge when ready (switched on by {lastAutoMerge.queuedByName}) {autoMergeEnding(lastAutoMerge.reason)}{lastAutoMerge.finishedAt ? `, ${relativeTime(lastAutoMerge.finishedAt.toISOString())}` : ""}.</p>}
                  </div>
                </div>
              </section>
            )}
            {pull.state === "merged" && <p className="rounded-xl border border-violet-400/25 bg-violet-400/[0.05] px-4 py-3 text-[13px] text-violet-100"><GitMerge aria-hidden className="mr-2 inline h-4 w-4" />Merged{pull.mergedBy ? ` by ${pull.mergedBy}` : ""} {relativeTime(pull.mergedAt)}.</p>}
            <CommentForm repository={repository} number={pull.number} />
          </div>

          <aside className="space-y-4">
            <Card title="Reviewers" icon={<Users aria-hidden className="h-4 w-4 text-sky-300" />}>
              <p className="mb-3 text-[12px] text-zinc-400">{reviewerSentence(reviewerLines, ownersMissing)}</p>
              <ReviewersPanel repository={repository} number={pull.number} lines={reviewerLines} ownersMissing={ownersMissing} assignees={data.assignees.filter((login) => login.toLowerCase() !== pull.authorLogin.toLowerCase() && login.toLowerCase() !== data.botLogin)} open={pull.state === "open"} />
            </Card>
            {queue && pull.state === "open" && <QueueCard queue={queue} current={pull.number} baseRef={pull.baseRef} owner={owner} repo={repo} />}
            {history && <HistoryCard history={history} owner={owner} repo={repo} />}
            {data.secrets && pull.state === "open" && <SecretsCard secrets={data.secrets} repository={repository} number={pull.number} canManage={canManage} owner={owner} repo={repo} />}
            {data.dependencies && pull.state === "open" && (data.dependencies.required || data.dependencies.evidence.report || !data.dependencies.evidence.complete) && <DependenciesCard evidence={data.dependencies.evidence} required={data.dependencies.required} />}
            {data.stack && <StackCard stack={data.stack} current={pull.number} owner={owner} repo={repo} />}
            <Card title={RISK_LABEL[risk.level]} icon={<ShieldAlert aria-hidden className={`h-4 w-4 ${risk.level === "critical" ? "text-rose-300" : risk.level === "high" ? "text-amber-300" : risk.level === "medium" ? "text-amber-200" : "text-emerald-300"}`} />} tone={risk.level === "critical" ? "border-rose-400/30 bg-rose-400/[0.05]" : undefined}>
              <p className="text-[12px] text-zinc-400">{describePullRisk(risk)}</p>
              {risk.findings.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {risk.findings.slice(0, 6).map((finding) => (
                    <li key={finding.flag} className="text-[12px]">
                      <Pill tone={finding.flag === "possible_secret" ? "rose" : "amber"}>{FLAG_LABEL[finding.flag]}</Pill>
                      <p className="mt-1 text-zinc-300">{finding.text}</p>
                      {finding.where.length > 0 && <p className="mt-0.5 truncate font-mono text-[12px] text-zinc-500" title={finding.where.join(", ")}>{finding.where.join(", ")}</p>}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-[12px] text-zinc-500">Worked out by V19 from the changed files, the same way every time.</p>
            </Card>

            <Card title="AI review summary" icon={<Sparkles aria-hidden className="h-4 w-4 text-violet-300" />}>
              <AiSummaryPanel repository={repository} number={pull.number} fallback={fallbackSummary(pull, risk, verdict)} />
            </Card>

            {pull.state === "open" && data.environments.length > 0 && (
              <Card title="Approval in V19" icon={<Users aria-hidden className="h-4 w-4 text-sky-300" />}>
                <p className="text-[12px] text-zinc-400">People who may approve deploys to {data.environments.join(", ")} can approve this merge here, with a written reason. It covers commit <code className="font-mono">{shortSha(pull.headSha)}</code> only; a new push needs a new approval.</p>
                <ul className="mt-3 space-y-3">
                  {approvedApprovals.map((approval) => <li key={approval.id} className="text-[12px]"><Pill tone="emerald">Approved</Pill> <span className="text-zinc-300">{approval.environment}</span>{approval.approvals.map((a, i) => <p key={i} className="mt-1 text-zinc-500">{a.name}: “{a.note}”</p>)}</li>)}
                  {pendingApprovals.map((approval) => (
                    <li key={approval.id} className="space-y-1.5 text-[12px]">
                      <p><Pill tone="amber">Waiting</Pill> <span className="text-zinc-300">{approval.environment}</span> <span className="text-zinc-500">· asked by {approval.requestedBy} · {approval.approvals.length}/{approval.requiredApprovals}</span></p>
                      {approval.requestedByMe ? <p className="text-zinc-500">You asked for this approval, so someone else has to decide it.</p> : <PullApprovalDecision approvalId={approval.id} />}
                    </li>
                  ))}
                </ul>
                {pendingApprovals.length === 0 && approvedApprovals.length < data.environments.length && <div className="mt-3"><AskApprovalButton repository={repository} number={pull.number} /></div>}
              </Card>
            )}

            <Card title="Checks" icon={<CheckCircle2 aria-hidden className="h-4 w-4 text-zinc-400" />}>
              {data.statuses.length === 0 ? <p className="cockpit-empty-line">No checks reported on the latest commit.</p> : (
                <ul className="space-y-2">
                  {data.statuses.map((status) => (
                    <li key={status.context} className="flex gap-2 text-[12px]">
                      <StateIcon state={status.state === "success" ? "ok" : status.state === "failure" || status.state === "error" ? "failed" : "waiting"} />
                      <span className="min-w-0">{(() => { const v19 = v19RunPathForTarget(status.targetUrl, new URL(data.repository.remoteUrl).origin, owner, repo); return v19 ? <Link href={v19} className="font-medium text-zinc-200 hover:text-sky-200 hover:underline">{status.context}</Link> : <span className="font-medium text-zinc-200">{status.context}</span>; })()}{status.description && <span className="block truncate text-zinc-500" title={status.description}>{status.description}</span>}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </aside>
        </div>
      )}
    </div>
  );
}
