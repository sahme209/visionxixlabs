import Link from "next/link";
import { BadgeCheck, CheckCircle2, CircleDashed, Download, FileCode2, GitBranch, GitPullRequest, Package, Rocket, ShieldAlert, ShieldCheck, ShieldQuestion, Tag, XCircle } from "lucide-react";
import type { CodeCommit, CodeRelease, CodeTag } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { signatureBadge, type CommitVerification } from "@/lib/integrations/forgejo/historyRules";
import { branchDeleteBlock, dayHeading, groupByDay, type BranchRow, type RollupState } from "@/lib/integrations/forgejo/history";
import type { ContributorRow } from "@/lib/integrations/forgejo/repoActivity";
import { codeCommitPath, codeCommitsPath, codeComparePath, codePullPath, codeTreePath, hostingDeployPath } from "@/lib/integrations/forgejo/codePaths";
import { CodeMarkdown } from "./CodeMarkdown";
import { Pill } from "./CodeChrome";
import { CopyText } from "./CodeClientBits";
import { BranchDeleteButton, ReleaseActions } from "./CodeHistoryBits";
import { formatBytes, relativeTime, shortSha } from "./codeFormat";

/** V19 Code history views: commit lists, branches, releases and tags. Server components. */

const BLOCK_TEXT = { default_branch: "The default branch can't be deleted.", branch_protected: "Protected branches can't be deleted.", branch_has_open_pull: "This branch has an open pull request." } as const;

export function CheckIcon({ state }: { state: RollupState }) {
  if (state === "success") return <CheckCircle2 aria-label="Checks passed" className="h-4 w-4 text-emerald-300" />;
  if (state === "failure") return <XCircle aria-label="Checks failed" className="h-4 w-4 text-rose-300" />;
  if (state === "pending") return <CircleDashed aria-label="Checks running" className="h-4 w-4 text-amber-200" />;
  return null;
}

const BADGE_TONE = {
  verified: "border-emerald-400/30 text-emerald-200",
  other_signer: "border-rose-400/40 text-rose-200",
  unverified: "border-white/15 text-zinc-300",
} as const;

/** GitHub-style signature badge: Verified, Signed by someone else, or Unverified; nothing for an unsigned commit. */
export function SignatureBadge({ verified, showDetail = false }: { verified: CommitVerification | null | undefined; showDetail?: boolean }) {
  const badge = signatureBadge(verified ?? null);
  if (!badge || badge.state === "unsigned" || badge.state === "not_known") return null;
  const tone = BADGE_TONE[badge.state];
  const Icon = badge.state === "verified" ? BadgeCheck : badge.state === "other_signer" ? ShieldAlert : ShieldQuestion;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-px text-xs ${tone}`} title={badge.detail} aria-label={`${badge.label}. ${badge.detail}`}>
        <Icon aria-hidden className="h-3.5 w-3.5" />{badge.label}
      </span>
      {showDetail && <span className="text-xs text-zinc-400">{badge.detail}</span>}
    </span>
  );
}

export function CommitList({ owner, name, commits, checks, now }: { owner: string; name: string; commits: CodeCommit[]; checks: Record<string, RollupState>; now: Date }) {
  return (
    <div className="space-y-4">
      {groupByDay(commits, (commit) => commit.date).map((group) => (
        <section key={group.day ?? "undated"}>
          <h2 className="mb-2 flex items-center gap-2 text-[12px] text-zinc-500"><span aria-hidden className="h-2 w-2 rounded-full border border-zinc-600" />Commits on {dayHeading(group.day)}</h2>
          <ol className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/10">
            {group.items.map((commit) => (
              <li key={commit.sha} className="flex flex-wrap items-center gap-3 px-4 py-2.5 hover:bg-white/[0.02]">
                <div className="min-w-0 flex-1">
                  <Link href={codeCommitPath(owner, name, commit.sha)} className="text-[14px] text-zinc-100 hover:underline">{commit.title}</Link>
                  <p className="mt-0.5 text-[12px] text-zinc-500"><span className="text-zinc-300">{commit.authorName}</span> committed {relativeTime(commit.date, now)}</p>
                </div>
                <SignatureBadge verified={commit.verified} />
                <CheckIcon state={checks[commit.sha] ?? "none"} />
                <span className="inline-flex items-center overflow-hidden rounded-md border border-white/10 text-[12px]">
                  <Link href={codeCommitPath(owner, name, commit.sha)} className="px-2 py-0.5 font-mono text-zinc-300 hover:bg-white/5">{shortSha(commit.sha)}</Link>
                  <span className="border-l border-white/10"><CopyText text={commit.sha} label="Copy the full SHA" compact /></span>
                </span>
                <Link href={codeTreePath(owner, name, commit.sha)} title="Browse the files at this commit" aria-label={`Browse files at ${shortSha(commit.sha)}`} className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/10 text-zinc-400 hover:bg-white/5 hover:text-white"><FileCode2 aria-hidden className="h-3.5 w-3.5" /></Link>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

export function BranchTable({ owner, name, rows, canDelete, now }: { owner: string; name: string; rows: BranchRow[]; canDelete: boolean; now: Date }) {
  const maxCount = Math.max(1, ...rows.map((row) => Math.max(row.ahead ?? 0, row.behind ?? 0)));
  return (
    <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/10">
      {rows.map((row) => {
        const block = branchDeleteBlock(row);
        return (
          <li key={row.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 md:grid-cols-[minmax(0,1fr)_10rem_12rem_auto]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <GitBranch aria-hidden className="h-4 w-4 text-zinc-500" />
                <Link href={codeTreePath(owner, name, row.name)} className="truncate font-mono text-[13px] text-sky-200 hover:underline">{row.name}</Link>
                {row.isDefault && <Pill>Default</Pill>}
                {row.protected && <Pill tone="violet"><ShieldCheck aria-hidden className="h-3 w-3" />Protected</Pill>}
              </div>
              <p className="mt-0.5 truncate text-[12px] text-zinc-500">{row.message || "No commit message"}{row.updatedAt ? ` · updated ${relativeTime(row.updatedAt, now)}` : ""}</p>
            </div>
            <div className="hidden md:block">
              {row.isDefault ? <span className="text-[12px] text-zinc-500">Base for comparisons</span> : row.ahead === null || row.behind === null ? <span className="text-[12px] text-zinc-600">Not compared</span> : (
                <div title={`${row.behind} behind, ${row.ahead} ahead of the default branch`} aria-label={`${row.behind} commits behind, ${row.ahead} ahead`}>
                  <div className="flex justify-between font-mono text-[12px] text-zinc-400"><span>{row.behind}</span><span>{row.ahead}</span></div>
                  <div className="mt-1 flex h-1 gap-px">
                    <div className="flex flex-1 justify-end"><span className="rounded-l-full bg-zinc-500" style={{ width: `${(row.behind / maxCount) * 100}%` }} /></div>
                    <div className="flex-1"><span className="block h-full rounded-r-full bg-sky-400/70" style={{ width: `${(row.ahead / maxCount) * 100}%` }} /></div>
                  </div>
                </div>
              )}
            </div>
            <div className="hidden text-[12px] md:block">
              {row.pull ? <Link href={codePullPath(owner, name, row.pull.number)} className="inline-flex max-w-full items-center gap-1 text-emerald-200 hover:underline"><GitPullRequest aria-hidden className="h-3.5 w-3.5 shrink-0" /><span className="truncate">#{row.pull.number} {row.pull.title}</span></Link>
                : !row.isDefault && (row.ahead ?? 1) > 0 ? <Link href={codeComparePath(owner, name, undefined, row.name)} className="text-zinc-400 hover:text-white">New pull request</Link> : null}
            </div>
            <div className="flex items-center gap-1">
              <Link href={codeCommitsPath(owner, name, row.name)} className="rounded-md px-2 py-1 text-[12px] text-zinc-400 hover:bg-white/5 hover:text-white">History</Link>
              {canDelete && row.sha && <BranchDeleteButton repository={`${owner}/${name}`} branch={row.name} sha={row.sha} blockedReason={block ? BLOCK_TEXT[block] : null} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ReleaseList({ owner, name, releases, tags, now, canEdit = false }: { owner: string; name: string; releases: CodeRelease[]; tags: CodeTag[]; now: Date; canEdit?: boolean }) {
  const latest = releases.find((release) => !release.draft && !release.prerelease);
  return (
    <ol className="space-y-4">
      {releases.map((release, index) => {
        const tag = tags.find((row) => row.name === release.tag);
        const previous = releases.slice(index + 1).find((row) => !row.draft);
        return (
          <li key={release.id} className="grid gap-4 rounded-xl border border-white/10 p-4 md:grid-cols-[11rem_minmax(0,1fr)]">
            <div className="space-y-1.5 text-[12px] text-zinc-400">
              <p>{relativeTime(release.publishedAt, now)}</p>
              {release.author && <p className="text-zinc-300">{release.author}</p>}
              <p className="inline-flex items-center gap-1 font-mono text-zinc-300"><Tag aria-hidden className="h-3.5 w-3.5" />{release.tag}</p>
              {tag?.sha && <p><Link href={codeCommitPath(owner, name, tag.sha)} className="font-mono hover:text-white hover:underline">{shortSha(tag.sha)}</Link></p>}
              {previous && <p><Link href={codeComparePath(owner, name, previous.tag, release.tag)} className="hover:text-white hover:underline">Compare with {previous.tag}</Link></p>}
              {canEdit && <ReleaseActions repository={`${owner}/${name}`} id={release.id} tag={release.tag} draft={release.draft} />}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[20px] font-semibold text-zinc-100">{release.name}</h2>
                {release === latest && <Pill tone="emerald">Latest</Pill>}
                {release.prerelease && <Pill tone="amber">Pre-release</Pill>}
                {release.draft && <Pill>Draft</Pill>}
                <Link href={hostingDeployPath(owner, name, release.tag)} className="cockpit-btn cockpit-btn-sm ml-auto gap-1.5"><Rocket aria-hidden className="h-3.5 w-3.5" />Deploy {release.tag} with V19 Hosting</Link>
              </div>
              <div className="mt-3 text-[13px]">{release.body.trim() ? <CodeMarkdown source={release.body.slice(0, 100_000)} /> : <p className="cockpit-empty-line">No release notes.</p>}</div>
              <details className="mt-4 rounded-lg border border-white/10" open={release.assets.length > 0}>
                <summary className="cursor-pointer px-3 py-2 text-[13px] text-zinc-200"><Package aria-hidden className="mr-1.5 inline h-4 w-4 text-zinc-500" />Assets <span className="text-zinc-500">{release.assets.length + (tag?.zipUrl ? 1 : 0) + (tag?.tarUrl ? 1 : 0)}</span></summary>
                <ul className="divide-y divide-white/[0.06] border-t border-white/10 text-[12px]">
                  {release.assets.map((asset) => (
                    <li key={asset.id} className="flex items-center gap-3 px-3 py-1.5">
                      {asset.url ? <a href={asset.url} className="min-w-0 flex-1 truncate font-mono text-sky-200 hover:underline">{asset.name}</a> : <span className="min-w-0 flex-1 truncate font-mono text-zinc-300">{asset.name}</span>}
                      <span className="text-zinc-500">{formatBytes(asset.size)}</span>
                      <span className="w-24 text-right text-zinc-500">{asset.downloads.toLocaleString("en-US")} download{asset.downloads === 1 ? "" : "s"}</span>
                    </li>
                  ))}
                  <SourceArchives tag={tag} />
                </ul>
              </details>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Source code downloads come straight from the server's archive of the tag (opens on the server, which checks access). */
function SourceArchives({ tag }: { tag: CodeTag | undefined }) {
  if (!tag || (!tag.zipUrl && !tag.tarUrl)) return null;
  return (
    <>
      {tag.zipUrl && <li className="flex items-center gap-3 px-3 py-1.5"><Download aria-hidden className="h-3.5 w-3.5 text-zinc-500" /><a href={tag.zipUrl} className="text-zinc-200 hover:underline">Source code (zip)</a></li>}
      {tag.tarUrl && <li className="flex items-center gap-3 px-3 py-1.5"><Download aria-hidden className="h-3.5 w-3.5 text-zinc-500" /><a href={tag.tarUrl} className="text-zinc-200 hover:underline">Source code (tar.gz)</a></li>}
    </>
  );
}

export function TagList({ owner, name, tags }: { owner: string; name: string; tags: CodeTag[] }) {
  return (
    <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/10">
      {tags.map((tag) => (
        <li key={tag.name} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <Tag aria-hidden className="h-4 w-4 text-zinc-500" />
          <Link href={codeTreePath(owner, name, tag.name)} className="font-mono text-[13px] text-sky-200 hover:underline">{tag.name}</Link>
          {tag.message && <span className="min-w-0 flex-1 truncate text-[12px] text-zinc-500">{tag.message.split("\n")[0]}</span>}
          <span className="ml-auto flex items-center gap-3 text-[12px]">
            {tag.sha && <Link href={codeCommitPath(owner, name, tag.sha)} className="font-mono text-zinc-400 hover:text-white hover:underline">{shortSha(tag.sha)}</Link>}
            {tag.zipUrl && <a href={tag.zipUrl} className="text-zinc-400 hover:text-white">zip</a>}
            {tag.tarUrl && <a href={tag.tarUrl} className="text-zinc-400 hover:text-white">tar.gz</a>}
            <Link href={hostingDeployPath(owner, name, tag.name)} className="inline-flex items-center gap-1 text-zinc-400 hover:text-white"><Rocket aria-hidden className="h-3.5 w-3.5" />Deploy</Link>
          </span>
        </li>
      ))}
    </ul>
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Weekly commit columns: one series, bars anchored to the baseline, a hover title on each and the busiest week labeled. */
export function CommitActivityChart({ weeks, weekly }: { weeks: string[]; weekly: number[] }) {
  const max = Math.max(1, ...weekly);
  const peak = weekly.indexOf(Math.max(...weekly));
  const total = weekly.reduce((sum, value) => sum + value, 0);
  return (
    <figure className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <figcaption className="flex items-baseline justify-between text-[13px] font-medium text-zinc-100">Commits per week<span className="text-[12px] font-normal text-zinc-500">{total} in the last {weeks.length} weeks</span></figcaption>
      <div className="relative mt-4 h-28">
        <div aria-hidden className="absolute inset-x-0 bottom-0 border-t border-white/10" />
        <ol className="flex h-full items-end gap-[2px]" aria-label="Commits per week, oldest first">
          {weekly.map((value, index) => (
            <li key={weeks[index]} className="group relative flex h-full flex-1 items-end" title={`Week of ${weekLabel(weeks[index])}: ${value} commit${value === 1 ? "" : "s"}`} aria-label={`Week of ${weekLabel(weeks[index])}: ${value} commits`}>
              <span className={`block w-full rounded-t-[4px] ${value ? "bg-sky-400/70 group-hover:bg-sky-300" : ""}`} style={{ height: value ? `${Math.max(4, (value / max) * 100)}%` : 0 }} />
              {index === peak && value > 0 && <span className="absolute -top-4 left-1/2 -translate-x-1/2 text-[12px] tabular-nums text-zinc-300">{value}</span>}
            </li>
          ))}
        </ol>
      </div>
      <div className="mt-1.5 flex justify-between text-[12px] text-zinc-500"><span>{weekLabel(weeks[0])}</span><span>This week</span></div>
    </figure>
  );
}

export function WeekdayChart({ byWeekday }: { byWeekday: number[] }) {
  const max = Math.max(1, ...byWeekday);
  return (
    <figure className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <figcaption className="text-[13px] font-medium text-zinc-100">Commits by weekday <span className="font-normal text-zinc-500">(UTC)</span></figcaption>
      <ul className="mt-3 space-y-1.5">
        {byWeekday.map((value, index) => (
          <li key={WEEKDAYS[index]} className="grid grid-cols-[2.5rem_1fr_2.5rem] items-center gap-2 text-[12px]">
            <span className="text-zinc-400">{WEEKDAYS[index]}</span>
            <span aria-hidden className="h-2 overflow-hidden rounded-full bg-white/[0.05]"><span className="block h-full rounded-full bg-sky-400/70" style={{ width: `${(value / max) * 100}%` }} /></span>
            <span className="text-right tabular-nums text-zinc-200" aria-label={`${value} commits on ${WEEKDAYS[index]}`}>{value}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** Contributors ranked by commits, each with lines added/removed and a small weekly trend. */
export function ContributorList({ contributors, weeks }: { contributors: ContributorRow[]; weeks: string[] }) {
  const max = Math.max(1, ...contributors.flatMap((row) => row.weekly));
  return (
    <table className="w-full overflow-hidden rounded-xl border border-white/10 text-[13px]">
      <caption className="sr-only">Contributors by commits</caption>
      <thead className="bg-white/[0.02] text-left text-[11px] uppercase tracking-wide text-zinc-500">
        <tr><th scope="col" className="px-4 py-2 font-medium">Contributor</th><th scope="col" className="px-2 py-2 text-right font-medium">Commits</th><th scope="col" className="hidden px-2 py-2 text-right font-medium sm:table-cell">Lines</th><th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">Last {weeks.length} weeks</th><th scope="col" className="hidden px-4 py-2 text-right font-medium lg:table-cell">Active</th></tr>
      </thead>
      <tbody className="divide-y divide-white/[0.06]">
        {contributors.map((row, rank) => (
          <tr key={row.key}>
            <td className="px-4 py-2"><span className="mr-2 tabular-nums text-zinc-600">#{rank + 1}</span><span className="text-zinc-100">{row.name}</span>{row.login && row.login !== row.name && <span className="ml-1.5 text-[12px] text-zinc-500">@{row.login}</span>}</td>
            <td className="px-2 py-2 text-right tabular-nums text-zinc-100">{row.commits.toLocaleString("en-US")}</td>
            <td className="hidden px-2 py-2 text-right tabular-nums sm:table-cell"><span className="text-emerald-300">+{row.additions.toLocaleString("en-US")}</span> <span className="text-rose-300">−{row.deletions.toLocaleString("en-US")}</span></td>
            <td className="hidden px-4 py-2 md:table-cell">
              <span className="flex h-6 items-end gap-px" aria-label={`${row.weekly.reduce((sum, value) => sum + value, 0)} commits in the last ${weeks.length} weeks`}>
                {row.weekly.map((value, index) => <span key={weeks[index]} title={`Week of ${weekLabel(weeks[index])}: ${value}`} className={`w-1.5 rounded-t-[2px] ${value ? "bg-sky-400/70" : "bg-white/[0.06]"}`} style={{ height: value ? `${Math.max(15, (value / max) * 100)}%` : "2px" }} />)}
              </span>
            </td>
            <td className="hidden px-4 py-2 text-right text-[12px] text-zinc-500 lg:table-cell">{row.firstAt && row.lastAt ? `${row.firstAt.slice(0, 10)} → ${row.lastAt.slice(0, 10)}` : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
