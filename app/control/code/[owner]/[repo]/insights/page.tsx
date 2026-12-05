import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { codeInsightsPath, codePullPath, codePullsPath } from "@/lib/integrations/forgejo/codePaths";
import { INSIGHT_REVIEW_SAMPLE, loadRepositoryInsights } from "@/lib/integrations/forgejo/forgejoWorkspace";
import { loadActivity } from "@/lib/integrations/forgejo/forgejoReleases";
import { CommitActivityChart, ContributorList, WeekdayChart } from "@/components/cockpit/code/CodeHistoryViews";
import { formatHours, SIZE_BANDS } from "@/lib/integrations/forgejo/pullInsights";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <p className="text-[12px] text-zinc-400">{label}</p>
      <p className="mt-1 text-2xl font-medium tabular-nums tracking-tight text-zinc-100">{value}</p>
      {note && <p className="mt-1 text-[11px] text-zinc-500">{note}</p>}
    </div>
  );
}

function Bars({ title, rows, unit }: { title: string; rows: Array<{ label: string; value: number }>; unit: string }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <section className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <h2 className="text-[13px] font-medium text-zinc-100">{title}</h2>
      <ul className="mt-3 space-y-1.5">
        {rows.map((row) => (
          <li key={row.label} className="grid grid-cols-[6.5rem_1fr_2.5rem] items-center gap-2 text-[12px]">
            <span className="truncate text-zinc-400">{row.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-white/[0.05]" aria-hidden><span className="block h-full rounded-full bg-sky-400/70" style={{ width: `${(row.value / max) * 100}%` }} /></span>
            <span className="text-right tabular-nums text-zinc-200" aria-label={`${row.value} ${unit}`}>{row.value}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How fast changes land in one repository, how big they are and what is waiting. */
export default async function CodeInsightsPage({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const { organizationId } = await codePageContext(codeInsightsPath(owner, repo));
  const [loaded, activityLoaded] = await Promise.all([loadRepositoryInsights(organizationId, owner, repo).catch(() => null), loadActivity(organizationId, owner, repo).catch(() => null)]);
  const activity = activityLoaded?.ok ? activityLoaded.data : null;
  if (!loaded || !loaded.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[loaded?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  const { repo: meta, insights, read } = loaded.data;
  const { reviewed, sampled } = insights.reviewedBeforeMerge;
  return (
    <div className="space-y-5">
      <CodeRepoHeader owner={owner} name={repo} repo={meta} active="insights" trail={[{ label: "Insights" }]} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label={`Merged in the last ${insights.windowDays} days`} value={insights.merged} note={insights.topAuthors.length ? `Most from ${insights.topAuthors.slice(0, 3).map((row) => `${row.login} (${row.merged})`).join(", ")}` : "No merges in this window."} />
        <Stat label="Time to merge" value={formatHours(insights.medianHoursToMerge)} note={insights.p90HoursToMerge === null ? "Median from opening to merge." : `Median; 9 in 10 merge within ${formatHours(insights.p90HoursToMerge)}.`} />
        <Stat label="Time to first review" value={formatHours(insights.medianHoursToFirstReview)} note={`Median, by someone other than the author; over the ${Math.min(INSIGHT_REVIEW_SAMPLE, read)} most recently updated pull requests.`} />
        <Stat label="Reviewed before merge" value={sampled ? `${Math.round((reviewed / sampled) * 100)}%` : "—"} note={sampled ? `${reviewed} of ${sampled} merged pull requests had a review.` : "No merged pull requests in the sample."} />
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <Bars title="Merged per week" unit="merged" rows={insights.weekly.map((row) => ({ label: `Week of ${row.weekStart.slice(5)}`, value: row.merged }))} />
        <Bars title={`Size of merged changes (last ${insights.windowDays} days)`} unit="pull requests" rows={SIZE_BANDS.map((band) => ({ label: { S: "S (≤100 lines)", M: "M (≤400)", L: "L (≤1,000)", XL: "XL (>1,000)" }[band], value: insights.sizes[band] })).concat(insights.sizeUnknown ? [{ label: "Size not given", value: insights.sizeUnknown }] : [])} />
        <Bars title={`Open pull requests by age (${insights.open})`} unit="open" rows={insights.openAges.map((row) => ({ label: row.label, value: row.count }))} />
      </div>
      {insights.oldestOpen && (
        <p className="rounded-xl border border-amber-400/20 bg-amber-400/[0.04] px-4 py-3 text-[13px] text-amber-100">
          Oldest open: <Link href={codePullPath(owner, repo, insights.oldestOpen.number)} className="underline underline-offset-2">#{insights.oldestOpen.number} {insights.oldestOpen.title}</Link>, open {insights.oldestOpen.days} day{insights.oldestOpen.days === 1 ? "" : "s"}. <Link href={codePullsPath(owner, repo)} className="text-amber-200/80 underline underline-offset-2">See all open</Link>
        </p>
      )}
      {activity && (
        <section className="space-y-3" aria-labelledby="v19-activity">
          <h2 id="v19-activity" className="text-[15px] font-medium text-zinc-100">Commit activity and contributors</h2>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <CommitActivityChart weeks={activity.activity.weeks} weekly={activity.activity.weekly} />
            <WeekdayChart byWeekday={activity.activity.byWeekday} />
          </div>
          {activity.activity.contributors.length > 0 ? <ContributorList contributors={activity.activity.contributors.slice(0, 25)} weeks={activity.activity.weeks} /> : <p className="rounded-xl border border-white/10 px-4 py-6 text-center text-[13px] text-zinc-500">No commits on {activity.meta.defaultBranch} yet.</p>}
          <p className="text-[11px] text-zinc-500">From the {activity.activity.commitsRead.toLocaleString("en-US")} most recent commits on {activity.meta.defaultBranch}{activity.complete ? " (all of them)" : activity.activity.since ? `, back to ${activity.activity.since.slice(0, 10)}` : ""}. People are matched by account, or by commit name when a commit has no account.</p>
        </section>
      )}
      <p className="text-[11px] text-zinc-500">Read from the {read} most recently updated pull requests on the server (up to 75 closed and 50 open). Sizes use the same S, M, L and XL labels as the pull request list.</p>
    </div>
  );
}
