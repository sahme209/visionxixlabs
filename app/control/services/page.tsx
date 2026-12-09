import { redirect } from "next/navigation";
import Link from "next/link";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { buildServiceCatalog, groupServiceCatalog } from "@/lib/releaseops/serviceCatalog";
import { formatRunMinutes, summarizeDeliveryHealth, type DeliveryHealth } from "@/lib/releaseops/deliveryHealth";
import { StatusDot } from "@/components/cockpit/StatusDot";
import { openIncidentsByRepository, rankScorecards, scoreService, type ScoreGrade, type ScoreState } from "@/lib/releaseops/serviceScorecard";
import { TONE_DOT, toneFor } from "@/lib/cockpit/statusTone";
import { ROLLOUT_STRATEGIES } from "@/lib/releaseops/kubernetesRolloutTemplates";
import { DELETABLE_KINDS } from "@/lib/releaseops/kubernetesDeleteRunbookTemplate";
import { SERVERLESS_PLATFORMS } from "@/lib/releaseops/serverlessDeployTemplates";
import { PLATFORM_TARGETS } from "@/lib/releaseops/platformDeployTemplates";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { hasExplicitDeployScope } from "@/lib/desktop/apiKeyDeployAuthority";
import { describeGitTriggerOutcome } from "@/lib/releaseops/gitDeployTriggers";
import { SectionTabs } from "@/components/cockpit/SectionTabs";
import { balancedColumns } from "@/lib/cockpit/balancedColumns";
import { ImageFeedsSection } from "./ImageFeedsSection";
import { AutoPromotionSection } from "./AutoPromotionSection";
import { PreviewEnvironmentsSection } from "./PreviewEnvironmentsSection";
import { BlockedReleasesSection } from "./BlockedReleasesSection";
import { RolloutsSection } from "./RolloutsSection";
import { EmailNotificationsSection } from "./EmailNotificationsSection";
import { SecretsSection } from "./SecretsSection";
import { InV19Section } from "./InV19Section";

export const dynamic = "force-dynamic";
const OUTCOME: Record<string, { label: string; tone: string }> = {
  succeeded: { label: "succeeded", tone: "text-emerald-300" }, failed: { label: "failed", tone: "text-red-300" },
  in_progress: { label: "in progress", tone: "text-sky-300" }, other: { label: "other", tone: "text-zinc-300" },
};

const GRADE: Record<ScoreGrade, { label: string; tone: "success" | "attention" | "failed" | "idle" }> = {
  strong: { label: "Strong", tone: "success" }, fair: { label: "Fair", tone: "attention" }, weak: { label: "Needs work", tone: "failed" }, unknown: { label: "Not enough data", tone: "idle" },
};
const CHECK_MARK: Record<ScoreState, { mark: string; tone: string; label: string }> = {
  pass: { mark: "✓", tone: "text-emerald-300", label: "Passes" }, fail: { mark: "✕", tone: "text-rose-300", label: "Fails" }, unknown: { mark: "–", tone: "text-zinc-500", label: "Unknown" },
};

const TRIGGER_RESULT: Record<string, string> = {
  created: "Git trigger saved. The next matching push or workflow run deploys through the gates.",
  deleted: "Git trigger removed.",
  exists: "That repository, branch and environment already has a trigger.",
  key_unusable: "Choose an API key that is not revoked or expired and has the deploy:request scope.",
  limit: "This workspace has the most Git triggers allowed (50). Remove one first.",
  invalid: "Check the repository, branch, environment and workflow name.",
  not_found: "That trigger no longer exists.",
  unavailable: "Git triggers could not be saved right now. Nothing was changed.",
};

const HEALTH: Record<DeliveryHealth, { label: string; tone: "success" | "attention" | "failed" | "idle" }> = {
  healthy: { label: "Healthy", tone: "success" }, degraded: { label: "Degraded", tone: "attention" }, failing: { label: "Failing", tone: "failed" }, idle: { label: "No recent runs", tone: "idle" },
};

export default async function ServicesPage({ searchParams }: { searchParams?: Promise<{ ownership?: string | string[]; system?: string | string[]; trigger?: string | string[]; feed?: string | string[]; feedResult?: string | string[]; feedDetail?: string | string[]; feedTrigger?: string | string[]; promotion?: string | string[]; preview?: string | string[]; block?: string | string[]; rollout?: string | string[]; email?: string | string[]; secret?: string | string[] }> }) {
  const params = await searchParams;
  const triggerResult = typeof params?.trigger === "string" ? TRIGGER_RESULT[params.trigger] ?? null : null;
  const feedParam = typeof params?.feed === "string" && /^[a-z0-9]{1,40}$/.test(params.feed) ? params.feed : null;
  const feedResult = typeof params?.feedResult === "string" ? params.feedResult : null;
  const feedDetail = typeof params?.feedDetail === "string" ? params.feedDetail.slice(0, 200) : null;
  const feedTriggerResult = typeof params?.feedTrigger === "string" ? params.feedTrigger : null;
  const promotionResult = typeof params?.promotion === "string" ? params.promotion : null;
  const previewResult = typeof params?.preview === "string" ? params.preview : null;
  const blockResult = typeof params?.block === "string" ? params.block : null;
  const rolloutResult = typeof params?.rollout === "string" ? params.rollout : null;
  const emailResult = typeof params?.email === "string" ? params.email : null;
  const secretResult = typeof params?.secret === "string" ? params.secret : null;
  const ownershipParam = params?.ownership;
  const systemParam = typeof params?.system === "string" && params.system.length <= 100 ? params.system : null;
  const synced = typeof ownershipParam === "string" && /^\d+-\d+-\d+-\d+$/.test(ownershipParam) ? ownershipParam.split("-").map(Number) : null;
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/services");
  const organizationId = String(context.organizationId);
  const since = new Date(Date.now() - 90 * 86_400_000);
  const data = await (async () => {
    const [repos, components, executions, environments] = await Promise.all([
      prisma.repository.findMany({ where: { organizationId }, take: 200, select: { id: true, remoteOwner: true, remoteName: true, defaultBranch: true, codeownersPresent: true, protectedBranches: true, catalogOwner: true, catalogSystem: true, catalogLifecycle: true, ownershipSyncedAt: true } }),
      prisma.component.findMany({ where: { organizationId }, take: 1000, select: { repositoryId: true, name: true, ownerTeamLabel: true } }),
      prisma.deploymentExecution.findMany({ where: { organizationId, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 2000, select: { repositoryFullName: true, environmentId: true, sourceCommitSha: true, status: true, conclusion: true, createdAt: true } }),
      prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true, displayOrder: true } }),
    ]);
    const catalog = buildServiceCatalog(repos.map((r) => ({ id: r.id, fullName: `${r.remoteOwner}/${r.remoteName}`, defaultBranch: r.defaultBranch, codeownersPresent: r.codeownersPresent, protectedBranches: r.protectedBranches, catalogOwner: r.catalogOwner, catalogSystem: r.catalogSystem, catalogLifecycle: r.catalogLifecycle })), components, executions, environments);
    const incidentsByRepo = await (async () => {
      const incidents = await prisma.deploymentIncident.findMany({ where: { organizationId, status: { in: ["open", "mitigated"] } }, take: 1000, select: { releaseId: true, status: true } });
      const releases = incidents.length ? await prisma.release.findMany({ where: { organizationId, id: { in: [...new Set(incidents.map((i) => i.releaseId))] } }, select: { id: true, evidenceRepositoryId: true } }) : [];
      return openIncidentsByRepository(incidents, releases);
    })().catch(() => null);
    const idByName = new Map(repos.map((r) => [`${r.remoteOwner}/${r.remoteName}`, r.id]));
    const now = new Date();
    const scorecards = rankScorecards(catalog.rows.map((row) => scoreService(row, incidentsByRepo === null ? null : incidentsByRepo.get(idByName.get(row.repository) ?? "") ?? 0, now)));
    const lastSync = repos.reduce<Date | null>((m, r) => (r.ownershipSyncedAt && (!m || r.ownershipSyncedAt > m) ? r.ownershipSyncedAt : m), null);
    return { ...catalog, scorecards, lastSync };
  })().catch(() => null);
  const health = await (async () => {
    const [runs, environments] = await Promise.all([
      prisma.deploymentExecution.findMany({ where: { organizationId, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, orderBy: { createdAt: "desc" }, take: 2000, select: { environmentId: true, status: true, conclusion: true, createdAt: true, completedAt: true, lastObservedAt: true } }),
      prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true, displayOrder: true } }),
    ]);
    return summarizeDeliveryHealth(runs, environments, new Date());
  })().catch(() => null);

  // Git triggers: deploy on push, or when a workflow succeeds, through an API key as its owner.
  const canManageTriggers = isAdminOrOwner({ email: context.email, roles: context.roles });
  const triggers = await (async () => {
    const [rows, keys, environments, repos] = await Promise.all([
      prisma.pushDeployTrigger.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 50, select: { id: true, repositoryFullName: true, branch: true, environmentId: true, event: true, workflowName: true, apiKeyId: true, lastFiredAt: true, lastOutcome: true, lastCommitSha: true } }),
      prisma.apiKey.findMany({ where: { organizationId, revokedAt: null }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, name: true, prefix: true, scopes: true, expiresAt: true } }),
      prisma.environment.findMany({ where: { organizationId }, orderBy: { displayOrder: "asc" }, select: { id: true, name: true } }),
      prisma.repository.findMany({ where: { organizationId, provider: "github" }, take: 200, select: { remoteOwner: true, remoteName: true, defaultBranch: true } }),
    ]);
    const now = new Date();
    const deployKeys = keys.filter((k) => (!k.expiresAt || k.expiresAt > now) && hasExplicitDeployScope(Array.isArray(k.scopes) ? (k.scopes as unknown[]).filter((x): x is string => typeof x === "string") : []));
    const keyName = new Map(keys.map((k) => [k.id, `${k.name} (${k.prefix}…)`]));
    const envName = new Map(environments.map((e) => [e.id, e.name]));
    return { rows: rows.map((r) => ({ ...r, environment: envName.get(r.environmentId) ?? "Removed environment", key: keyName.get(r.apiKeyId) ?? "Revoked or removed key" })), deployKeys, environments, repos: repos.map((r) => ({ fullName: `${r.remoteOwner}/${r.remoteName}`, defaultBranch: r.defaultBranch })) };
  })().catch(() => null);

  const triggerOptions = triggers ? { repos: triggers.repos.map((r) => r.fullName), environments: triggers.environments, deployKeys: triggers.deployKeys.map((k) => ({ id: k.id, label: `${k.name} (${k.prefix}…)` })) } : null;
  // Rendered here (not as an async child) so the page stays one server render.
  const imageFeeds = await ImageFeedsSection({ organizationId, canManage: canManageTriggers, selectedFeedId: feedParam, result: feedResult, detail: feedDetail, triggerResult: feedTriggerResult, triggerOptions });
  const autoPromotion = await AutoPromotionSection({ organizationId, canManage: canManageTriggers, result: promotionResult, options: triggerOptions });
  const previewEnvironments = await PreviewEnvironmentsSection({ organizationId, canManage: canManageTriggers, result: previewResult, options: triggerOptions });
  const rollouts = await RolloutsSection({ organizationId, canManage: canManageTriggers, result: rolloutResult });
  const blockedReleases = await BlockedReleasesSection({ organizationId, canManage: canManageTriggers, result: blockResult, repos: triggerOptions?.repos ?? null });
  const inV19 = await InV19Section({ organizationId });
  const secretsSection = await SecretsSection({ organizationId, canManage: canManageTriggers, result: secretResult });
  const emailNotifications = context.userId ? await EmailNotificationsSection({ organizationId, userId: String(context.userId), result: emailResult }) : null;

  // Project groups: the Backstage system each repository's catalog-info.yaml names.
  const systems = data ? groupServiceCatalog(data.rows).map((g) => g.system ?? "") : [];
  const showGroups = systems.some((name) => name !== "");
  // With many environments the cells go compact so the table fits without sideways scrolling.
  const compact = (data?.environments.length ?? 0) > 6;

  // A form on this page comes back with its result in the query; open the tab that result belongs to.
  const has = (...keys: Array<keyof NonNullable<typeof params>>) => keys.some((k) => typeof params?.[k] === "string");
  const openTab = has("feed", "feedResult", "feedTrigger", "trigger", "promotion", "preview") ? "automation" : has("rollout", "block") ? "releases" : has("secret", "email") ? "secrets" : "catalog";

  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Services</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Every connected repository with its components and owners, its guardrails, and the latest recorded run in each environment over the last 90 days. Built from recorded data only; it is not the live state of your systems.</p>
      <div className="mt-6">
      <SectionTabs label="Services sections" keepMounted initialId={openTab} items={[
        { id: "catalog", label: "Catalog", content: <>
      <section aria-labelledby="delivery-health-heading" className="mt-8">
        <h2 id="delivery-health-heading" className="text-base font-medium">Delivery health</h2>
        <p className="mt-1 max-w-2xl text-sm text-zinc-400">How each environment&apos;s delivery pipeline has behaved over the last 30 days: success rate, typical run time, and runs that look stuck or lost tracking.</p>
        {health === null ? <p role="status" className="cockpit-unread mt-3">Delivery health could not be read.</p>
          : health.length === 0 ? <p className="cockpit-empty-line mt-3">No environments yet.</p>
          : <ul className="cockpit-health-grid mt-3" style={{ "--cols": balancedColumns(health.length, 4) } as React.CSSProperties}>{health.map((h) => (
            <li key={h.environmentId} className={`rounded-xl border p-4 ${h.health === "failing" ? "border-rose-400/30" : h.health === "degraded" ? "border-white/10" : "border-white/8"}`}>
              <div className="flex items-center justify-between gap-2"><p className="truncate text-sm text-zinc-100">{h.name}</p><StatusDot tone={HEALTH[h.health].tone} label={HEALTH[h.health].label} className="text-xs" /></div>
              <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                <div><dt className="text-zinc-500">Runs</dt><dd className="tabular-nums text-zinc-200">{h.runs}</dd></div>
                <div><dt className="text-zinc-500">Succeeded</dt><dd className="tabular-nums text-zinc-200">{h.successRate === null ? "—" : `${h.successRate}%`}</dd></div>
                <div><dt className="text-zinc-500">Median</dt><dd className="tabular-nums text-zinc-200">{h.medianMinutes === null ? "—" : formatRunMinutes(h.medianMinutes)}</dd></div>
              </dl>
              {h.successRate !== null && <span className="cockpit-meter" data-tone={h.health} data-tip={`${h.successRate}% of ${h.runs} runs succeeded in the last 30 days`} aria-hidden="true"><i style={{ width: `${h.successRate}%` }} /></span>}
              {h.reasons.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-zinc-400">{h.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
              {h.lastRunAt && <p className="mt-2 text-[12px] text-zinc-500">Last run {new Date(h.lastRunAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</p>}
            </li>))}</ul>}
      </section>
      {inV19}
      {data !== null && data.scorecards.length > 0 && (
        <section aria-labelledby="scorecards-heading" className="mt-8">
          <h2 id="scorecards-heading" className="text-base font-medium">Scorecards</h2>
          <p className="mt-1 max-w-2xl text-sm text-zinc-400">Six checks per service from recorded data: ownership, guardrails, delivery and open incidents. Unknown never counts as a pass. Weakest first.</p>
          <ul className="mt-3 grid gap-3 md:grid-cols-2">{data.scorecards.map((c) => (
            <li key={c.repository} className={`rounded-xl border p-4 ${c.grade === "weak" ? "border-rose-400/30" : c.grade === "fair" ? "border-white/10" : "border-white/8"}`}>
              <div className="flex items-center justify-between gap-2">
                <p className="truncate font-mono text-xs text-zinc-100">{c.repository}</p>
                <span className="flex shrink-0 items-center gap-2 text-xs"><span className="tabular-nums text-zinc-300">{c.passed}/{c.known}</span><StatusDot tone={GRADE[c.grade].tone} label={GRADE[c.grade].label} /></span>
              </div>
              <ul className="mt-3 grid gap-1 text-xs sm:grid-cols-2">{c.checks.map((k) => (
                <li key={k.id} className="flex gap-2" title={k.detail}><span aria-hidden className={CHECK_MARK[k.state].tone}>{CHECK_MARK[k.state].mark}</span><span className="text-zinc-300"><span className="sr-only">{CHECK_MARK[k.state].label}: </span>{k.label}<span className="block text-[12px] text-zinc-500">{k.detail}</span></span></li>))}
              </ul>
              {c.nextStep && <p className="mt-3 border-t border-white/[0.06] pt-2 text-xs text-zinc-400"><span className="text-zinc-200">Next:</span> {c.nextStep}</p>}
            </li>))}
          </ul>
        </section>)}
      <section aria-labelledby="ownership-sync-heading" className="mt-8 rounded-xl border border-white/8 p-4">
        <h2 id="ownership-sync-heading" className="text-base font-medium">Ownership from GitHub</h2>
        <p className="mt-1 max-w-2xl text-sm text-zinc-400">Read each repository&apos;s Backstage <code>catalog-info.yaml</code> (owner, system, lifecycle) and whether it has a CODEOWNERS file, from the default branch. Read-only on GitHub; owners, admins and operators can run it.{data?.lastSync ? ` Last read ${data.lastSync.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.` : ""}</p>
        <form method="post" action="/api/control/services/ownership-sync" className="mt-3"><button type="submit" className="cockpit-btn cockpit-btn-primary">Read ownership files</button></form>
        {synced && <p role="status" className="mt-2 text-sm text-zinc-300">Read {synced[0]} repositories: {synced[1]} with a catalog file, {synced[2]} with CODEOWNERS{synced[3] ? `, ${synced[3]} could not be read and kept their previous values` : ""}.</p>}
      </section>
      {data === null ? <p role="status" className="cockpit-unread mt-8">The service catalog could not be read. Nothing is shown rather than an estimate.</p>
        : data.rows.length === 0 ? <p className="cockpit-empty-line mt-6">No repositories are connected yet. Connect a repository in the desktop app to see it here.</p>
        : (<>
          {showGroups && <nav aria-label="Filter services by system" className="mt-8 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-zinc-400">Systems:</span>
            <Link href="/control/services" aria-current={systemParam === null ? "page" : undefined} className={`rounded-full border px-3 py-1 ${systemParam === null ? "border-white/30 text-zinc-100" : "border-white/10 text-zinc-400 hover:text-zinc-200"}`}>All</Link>
            {systems.map((name) => <Link key={name || "none"} href={`/control/services?system=${encodeURIComponent(name)}`} aria-current={systemParam === name ? "page" : undefined} className={`rounded-full border px-3 py-1 ${systemParam === name ? "border-white/30 text-zinc-100" : "border-white/10 text-zinc-400 hover:text-zinc-200"}`}>{name || "Not in a system"}</Link>)}
          </nav>}
          <div className={`${showGroups ? "mt-3" : "mt-8"} overflow-x-auto rounded-xl border border-white/8`}>
            <table className="w-full min-w-[720px] text-left text-sm" data-compact={compact || undefined}>
              <caption className="sr-only">Services with owners, guardrails and the latest recorded run per environment</caption>
              <thead className="bg-white/[0.03] text-xs text-zinc-400"><tr>
                <th scope="col" className="px-4 py-3 font-medium">Repository</th>
                <th scope="col" className="px-4 py-3 font-medium">Owners</th>
                <th scope="col" className="px-4 py-3 font-medium">Guardrails</th>
                {data.environments.map((e) => <th key={e.id} scope="col" className={compact ? "px-2 py-3 align-bottom font-medium" : "px-4 py-3 font-medium"}>{e.name}</th>)}
                <th scope="col" className="px-4 py-3 font-medium">Recent failures</th>
              </tr></thead>
              {groupServiceCatalog(data.rows, systemParam).map((g) => (
              <tbody key={g.system ?? ""} className="divide-y divide-white/[0.07] border-t border-white/[0.07]">
                {(showGroups || systemParam !== null) && <tr className="bg-white/[0.02]"><th scope="rowgroup" colSpan={4 + data.environments.length} className="px-4 py-2 text-left text-xs font-medium text-zinc-300">{g.system ? `System ${g.system}` : "Not in a system"}<span className="font-normal text-zinc-500"> · {g.rows.length} {g.rows.length === 1 ? "service" : "services"}{g.failingNow > 0 ? ` · ${g.failingNow} failing ${g.failingNow === 1 ? "environment" : "environments"}` : ""}{g.lastDeployedAt ? ` · last deployed ${new Date(g.lastDeployedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : ""}</span></th></tr>}
                {g.rows.map((r) => (
                <tr key={r.repository} className="align-top">
                  <th scope="row" className="px-4 py-3 font-normal"><span className="font-mono text-xs text-zinc-100">{r.repository}</span>{r.components.length > 0 && <span className="mt-1 block text-xs text-zinc-400">{r.components.join(", ")}</span>}</th>
                  <td className="px-4 py-3 text-xs text-zinc-300">{r.owners.length ? r.owners.join(", ") : <span className="text-zinc-400">Not recorded</span>}{(r.system || r.lifecycle) && <span className="mt-1 block text-zinc-400">{[r.system && `System ${r.system}`, r.lifecycle].filter(Boolean).join(" · ")}</span>}</td>
                  <td className="px-4 py-3 text-xs"><span className={r.guardrails.codeowners ? "text-zinc-200" : "text-amber-300"}>{r.guardrails.codeowners ? "CODEOWNERS" : "No CODEOWNERS"}</span><br /><span className={r.guardrails.defaultBranchProtected ? "text-zinc-200" : "text-amber-300"}>{r.guardrails.defaultBranchProtected ? "Default branch protected" : "Default branch not protected"}</span></td>
                  {r.environments.map((cell, i) => <td key={data.environments[i].id} className={compact ? "px-2 py-3 text-xs" : "px-4 py-3 text-xs"}>{cell && compact ? <span className="cockpit-catalog-cell" data-tip={`${data.environments[i].name}: ${cell.commit ?? "no commit"} · ${OUTCOME[cell.outcome].label} · ${new Date(cell.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`}><StatusDot tone={toneFor(cell.outcome)} label={new Date(cell.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })} /><span className="sr-only"> {OUTCOME[cell.outcome].label}, {cell.commit ?? "no commit"}</span>{cell.recent.length > 1 && <span role="img" aria-label={`Last ${cell.recent.length} runs, oldest first: ${cell.recent.map((o) => OUTCOME[o].label).join(", ")}`} className="mt-1.5 flex gap-[3px]">{cell.recent.map((o, i) => <span key={i} aria-hidden className={`h-2 w-2 rounded-[2px] ${TONE_DOT[toneFor(o)]}`} />)}</span>}</span> : cell ? <><span className="font-mono text-zinc-200">{cell.commit ?? "no commit"}</span><br /><StatusDot tone={toneFor(cell.outcome)} label={OUTCOME[cell.outcome].label} /> <span className="whitespace-nowrap text-zinc-400">· {new Date(cell.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>{cell.recent.length > 1 && <span role="img" aria-label={`Last ${cell.recent.length} runs, oldest first: ${cell.recent.map((o) => OUTCOME[o].label).join(", ")}`} className="mt-1.5 flex gap-[3px]">{cell.recent.map((o, i) => <span key={i} aria-hidden className={`h-2 w-2 rounded-[2px] ${TONE_DOT[toneFor(o)]}`} />)}</span>}</> : <span className="text-zinc-400">{compact ? <span aria-label="No recorded run" data-tip={`${data.environments[i].name}: no recorded run`}>—</span> : "No recorded run"}</span>}</td>)}
                  <td className="px-4 py-3 text-xs text-zinc-300">{r.recentFailureRate === null ? <span className="text-zinc-400">—</span> : compact ? <span data-tip={`${r.recentFailureRate}% of recent finished runs failed`}>{r.recentFailureRate}%</span> : `${r.recentFailureRate}% of recent finished runs`}</td>
                </tr>))}
              </tbody>))}
            </table>
          </div></>)}
        </> },
        { id: "automation", label: "Automation", content: <div className="cockpit-insight-flow">
      <section id="git-triggers" aria-labelledby="git-triggers-heading" className="mt-8 rounded-xl border border-white/8 p-4">
        <h2 id="git-triggers-heading" className="text-base font-medium">Git triggers</h2>
        <p className="mt-1 max-w-2xl text-sm text-zinc-400">Deploy a repository to an environment when its branch receives a push, or when a named workflow succeeds on that branch.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>The trigger deploys through an API key, as that key&apos;s owner, so every gate still applies: change windows and freezes, branch policy, checks, ring order and approvals for that exact commit. It deploys the branch as it is when GitHub reports the event, at most once per commit. Revoke the key to stop it. Owners and admins can add triggers.</p></details>
        {triggerResult && <p role="status" className="mt-2 text-sm text-zinc-300">{triggerResult}</p>}
        {triggers === null ? <p role="status" className="cockpit-unread mt-3">Git triggers could not be read.</p> : (<>
          {triggers.rows.length === 0 ? <p className="cockpit-empty-line mt-3">No Git triggers yet.</p> : (
            <ul className="mt-3 divide-y divide-white/[0.07] rounded-lg border border-white/8 text-sm">
              {triggers.rows.map((t) => (
                <li key={t.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
                  <div>
                    <span className="font-mono text-xs text-zinc-100">{t.repositoryFullName}@{t.branch}</span>
                    <span className="text-zinc-300"> → {t.environment}</span>
                    <span className="block text-xs text-zinc-400">{t.event === "push" ? "On every push" : t.workflowName ? `When workflow “${t.workflowName}” succeeds` : "When any push workflow succeeds"} · as {t.key}</span>
                    <span className="block text-xs text-zinc-400">Last: {describeGitTriggerOutcome(t.lastOutcome)}{t.lastFiredAt ? ` · ${t.lastFiredAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : ""}{t.lastCommitSha ? ` · ${t.lastCommitSha.slice(0, 7)}` : ""}</span>
                  </div>
                  {canManageTriggers && <form method="post" action="/api/control/services/git-triggers"><input type="hidden" name="action" value="delete" /><input type="hidden" name="id" value={t.id} /><button type="submit" className="cockpit-btn cockpit-btn-sm">Remove</button></form>}
                </li>))}
            </ul>)}
          {canManageTriggers && (triggers.repos.length === 0 || triggers.environments.length === 0
            ? <p className="mt-3 text-sm text-zinc-400">Connect a repository and add an environment in the desktop app first.</p>
            : triggers.deployKeys.length === 0
            ? <p className="mt-3 text-sm text-zinc-400">Create an API key with the <code>deploy:request</code> scope on the <Link href="/control/api-keys" className="underline">API keys</Link> page first; the trigger deploys as that key&apos;s owner.</p>
            : (
            <form method="post" action="/api/control/services/git-triggers" className="mt-4 grid max-w-2xl gap-3 sm:grid-cols-2 lg:max-w-none lg:grid-cols-4">
              <input type="hidden" name="action" value="create" />
              <label className="text-xs text-zinc-400">Repository<select name="repository" required className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100">{triggers.repos.map((r) => <option key={r.fullName} value={r.fullName}>{r.fullName}</option>)}</select></label>
              <label className="text-xs text-zinc-400">Branch<input name="branch" required maxLength={200} defaultValue={triggers.repos[0]?.defaultBranch ?? "main"} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100" /></label>
              <label className="text-xs text-zinc-400">Environment<select name="environmentId" required className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100">{triggers.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
              <label className="text-xs text-zinc-400">Deploy<select name="event" className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100"><option value="push">On every push to the branch</option><option value="workflow_success">When a workflow succeeds on the branch</option></select></label>
              <label className="text-xs text-zinc-400">Workflow name (workflow trigger only, optional)<input name="workflowName" maxLength={100} placeholder="CI" className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100" /></label>
              <label className="text-xs text-zinc-400">Deploy as API key<select name="apiKeyId" required className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100">{triggers.deployKeys.map((k) => <option key={k.id} value={k.id}>{k.name} ({k.prefix}…)</option>)}</select></label>
              <div className="flex items-end sm:col-span-2 lg:justify-end"><button type="submit" className="cockpit-btn cockpit-btn-primary">Add Git trigger</button></div>
            </form>))}
        </>)}
      </section>
      {autoPromotion}
      {previewEnvironments}
      {imageFeeds}
        </div> },
        { id: "releases", label: "Rollouts and blocks", content: <>
      <div className="cockpit-pair">
      {rollouts}
      {blockedReleases}
      </div>
        </> },
        { id: "secrets", label: "Secrets and email", content: <>
      {secretsSection}
      {emailNotifications}
        </> },
        { id: "templates", label: "Deploy templates", content: <>
      <h2 className="mt-8 text-base font-medium">Deploy templates</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">Download a GitHub Actions workflow for a rollout strategy.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>Open one to fill it in. Commit it to <code>.github/workflows/</code> and add its file name as a workflow target in the desktop app (Settings → Environments). Each workflow deploys the commit V19 checked and finds the image by the digest CI reported, using a <code>V19_IMAGE_REPOSITORY</code> repository variable; AMI and instance-template workflows find the one your build tagged <code>v19-commit</code> with the commit.</p></details>
      <div className="cockpit-template-grid">
      <details className="group mt-4 rounded-xl border border-white/[0.07] px-4 py-3 open:pb-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden"><h3 id="k8s-templates-heading" className="text-sm font-medium">Kubernetes rollout templates</h3><span className="cockpit-template-hint">Rolling, blue/green or canary on a cluster</span><span aria-hidden className="text-xs text-zinc-500 group-open:rotate-90">›</span></summary>
      <section aria-labelledby="k8s-templates-heading">
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Generate a GitHub Actions workflow for your repository. V19 dispatches it only after the environment&apos;s policy, checks, rings, change window and approvals pass. Cluster access stays in your CI through a KUBE_CONFIG secret.</p>
        <ul className="mt-3 max-w-2xl space-y-1 text-xs text-zinc-400">{ROLLOUT_STRATEGIES.map((s) => <li key={s.id}><span className="text-zinc-200">{s.label}:</span> {s.summary}</li>)}</ul>
        <form method="get" action="/api/control/templates/kubernetes" className="mt-4 flex max-w-3xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Strategy
            <select name="strategy" defaultValue="rolling" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200">{ROLLOUT_STRATEGIES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
          </label>
          {[["namespace", "Namespace", "shop"], ["deployment", "Deployment", "checkout"], ["container", "Container", "web"]].map(([name, label, placeholder]) => (
            <label key={name} className="text-xs text-zinc-400">{label}
              <input name={name} required pattern="[a-z0-9]([\-a-z0-9]*[a-z0-9])?" maxLength={63} placeholder={placeholder} spellCheck={false} className="mt-1 block w-36 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-200" />
            </label>))}
          <label className="text-xs text-zinc-400">Canary pods
            <input name="canaryReplicas" type="number" min={1} max={10} defaultValue={1} className="mt-1 block w-24 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">Watch minutes
            <input name="observeMinutes" type="number" min={1} max={60} defaultValue={5} className="mt-1 block w-24 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <button type="submit" className="cockpit-btn">Download workflow</button>
        </form>
      </section>
      </details>

      <details className="group mt-3 rounded-xl border border-white/[0.07] px-4 py-3 open:pb-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden"><h3 id="k8s-delete-heading" className="text-sm font-medium">Kubernetes delete runbook</h3><span className="cockpit-template-hint">Delete one named resource as an approved runbook run</span><span aria-hidden className="text-xs text-zinc-500 group-open:rotate-90">›</span></summary>
      <section aria-labelledby="k8s-delete-heading">
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Generate a workflow that deletes one named resource, then make it a runbook&apos;s execution workflow under <a href="/control/runbooks" className="underline">Runbooks</a>. It runs only as an approved runbook run, after the freeze, change window and change ticket checks pass again. It dry-runs first and records what it removed. Namespaces, Secrets and volume claims can&apos;t be deleted this way.</p>
        <form method="get" action="/api/control/templates/kubernetes-delete" className="mt-4 flex max-w-3xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Kind
            <select name="kind" defaultValue="deployment" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200">{DELETABLE_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select>
          </label>
          <label className="text-xs text-zinc-400">Namespace
            <input name="namespace" required pattern="[a-z0-9]([\-a-z0-9]*[a-z0-9])?" maxLength={63} placeholder="shop" spellCheck={false} className="mt-1 block w-36 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">Name
            <input name="name" required pattern="[a-z0-9]([\-a-z0-9.]*[a-z0-9])?" maxLength={200} placeholder="old-checkout" spellCheck={false} className="mt-1 block w-44 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-200" />
          </label>
          <button type="submit" className="cockpit-btn">Download workflow</button>
        </form>
      </section>
      </details>

      <details className="group mt-3 rounded-xl border border-white/[0.07] px-4 py-3 open:pb-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden"><h3 id="cfn-delete-heading" className="text-sm font-medium">CloudFormation stack delete runbook</h3><span className="cockpit-template-hint">Delete one named stack as an approved runbook run</span><span aria-hidden className="text-xs text-zinc-500 group-open:rotate-90">›</span></summary>
      <section aria-labelledby="cfn-delete-heading">
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Generate a workflow that deletes one named CloudFormation stack, then make it a runbook&apos;s execution workflow under <a href="/control/runbooks" className="underline">Runbooks</a>. It runs only as an approved runbook run, after the freeze, change window and change ticket checks pass again. It records the stack and the reason, waits until AWS confirms the stack is gone, and won&apos;t touch a stack with termination protection on. AWS access uses short-lived sign-in (OIDC) through the <code>V19_AWS_DEPLOY_ROLE_ARN</code> repository variable.</p>
        <form method="get" action="/api/control/templates/cloudformation-delete" className="mt-4 flex max-w-3xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Stack
            <input name="stack" required pattern="[A-Za-z][A-Za-z0-9\-]*" maxLength={128} placeholder="orders-preview" spellCheck={false} className="mt-1 block w-44 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">Region
            <input name="region" required pattern="[a-z]{2}(-[a-z]+)+-[0-9]{1,2}" maxLength={30} placeholder="us-east-1" spellCheck={false} className="mt-1 block w-36 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-200" />
          </label>
          <button type="submit" className="cockpit-btn">Download workflow</button>
        </form>
      </section>
      </details>

      <details className="group mt-3 rounded-xl border border-white/[0.07] px-4 py-3 open:pb-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden"><h3 id="serverless-templates-heading" className="text-sm font-medium">Serverless deploy templates</h3><span className="cockpit-template-hint">AWS Lambda, Google Cloud Run, Azure Functions</span><span aria-hidden className="text-xs text-zinc-500 group-open:rotate-90">›</span></summary>
      <section aria-labelledby="serverless-templates-heading">
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Generate a GitHub Actions workflow that shifts traffic gradually and keeps the previous version for rollback. Cloud access uses short-lived sign-in (OIDC) that you set up in your cloud account, named in repository variables; no cloud keys are stored anywhere.</p>
        <ul className="mt-3 max-w-2xl space-y-1 text-xs text-zinc-400">{SERVERLESS_PLATFORMS.map((p) => <li key={p.id}><span className="text-zinc-200">{p.label}:</span> {p.summary}</li>)}</ul>
        <form method="get" action="/api/control/templates/serverless" className="mt-4 flex max-w-3xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Platform
            <select name="platform" defaultValue="aws_lambda" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200">{SERVERLESS_PLATFORMS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
          </label>
          {[["name", "Function or service", "checkout-api", true], ["region", "Region", "us-east-1", true], ["resourceGroup", "Azure resource group", "only for Azure", false]].map(([name, label, placeholder, required]) => (
            <label key={String(name)} className="text-xs text-zinc-400">{label}
              <input name={String(name)} required={Boolean(required)} maxLength={90} placeholder={String(placeholder)} spellCheck={false} className="mt-1 block w-40 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-200" />
            </label>))}
          <label className="text-xs text-zinc-400">First traffic %
            <input name="canaryPercent" type="number" min={1} max={50} defaultValue={10} className="mt-1 block w-24 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">Watch minutes
            <input name="observeMinutes" type="number" min={1} max={60} defaultValue={5} className="mt-1 block w-24 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <button type="submit" className="cockpit-btn">Download serverless workflow</button>
        </form>
      </section>
      </details>

      <details className="group mt-3 rounded-xl border border-white/[0.07] px-4 py-3 open:pb-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden"><h3 id="platform-templates-heading" className="text-sm font-medium">More deploy templates: Helm, Kustomize, Service and Ingress, Terraform, GitOps, Serverless, Cloud Foundry, Azure, AWS, Google Cloud, servers</h3><span aria-hidden className="text-xs text-zinc-500 group-open:rotate-90">›</span></summary>
      <section aria-labelledby="platform-templates-heading">
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Each workflow checks health and rolls back by itself. Cloud access uses short-lived sign-in (OIDC); cluster, server, Cloud Foundry and GitOps repository access stay in your repository secrets. Fill in only the fields the target needs.</p>
        <ul className="mt-3 max-w-2xl space-y-1 text-xs text-zinc-400">{PLATFORM_TARGETS.map((p) => <li key={p.id}><span className="text-zinc-200">{p.label}:</span> {p.summary} <span className="text-zinc-500">Needs {p.needs}.</span></li>)}</ul>
        <form method="get" action="/api/control/templates/platform" className="mt-4 flex max-w-3xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Target
            <select name="target" defaultValue="helm" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200">{PLATFORM_TARGETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
          </label>
          {[["name", "Name", "checkout-api"], ["namespace", "Namespace", "Kubernetes only"], ["region", "Region", "us-east-1"], ["resourceGroup", "Azure resource group", "Azure only"], ["path", "Repository path", "charts/api or infra/stack.yaml"], ["imageName", "Base image name", "Kustomize or GitOps overlay"], ["valuesKey", "Values key", "image (Helm or values file)"], ["gitopsRepo", "GitOps repository", "acme/gitops"], ["gitopsBranch", "GitOps branch", "main"], ["runtime", "Runtime or tool version", "nodejs22, 1.9.8 or 3.39.0"], ["cfOrg", "Cloud Foundry org", "Cloud Foundry only"], ["cfSpace", "Cloud Foundry space", "prod"], ["host", "Server or Ingress host", "SSH or Ingress"], ["selector", "Service selector", "app=api"], ["ingressClass", "Ingress class", "nginx"], ["tlsSecret", "TLS secret", "api-tls"], ["user", "Server user", "deploy"], ["appDir", "App folder", "/srv/app"], ["service", "Service", "app.service"], ["port", "Server or container port", "8080"], ["healthPath", "Health path", "/health"]].map(([name, label, placeholder]) => (
            <label key={name} className="text-xs text-zinc-400">{label}
              <input name={name} maxLength={200} placeholder={placeholder} spellCheck={false} className="mt-1 block w-40 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-200" />
            </label>))}
          <label className="text-xs text-zinc-400">Terraform cloud sign-in
            <select name="cloud" defaultValue="none" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="none">None (backend and providers sign in)</option><option value="aws">AWS (OIDC)</option><option value="azure">Azure (OIDC)</option><option value="gcp">Google Cloud (OIDC)</option></select>
          </label>
          <label className="text-xs text-zinc-400">Watch minutes
            <input name="observeMinutes" type="number" min={1} max={60} defaultValue={5} className="mt-1 block w-24 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <button type="submit" className="cockpit-btn">Download workflow</button>
        </form>
      </section>
      </details>
      </div>
        </> },
      ]} />
      </div>

      <p className="mt-6 max-w-2xl text-xs leading-5 text-zinc-400">Owners come from components recorded in V19. Guardrails come from the repository&apos;s last scan. See <Link href="/control/checks" className="underline underline-offset-4">Checks</Link> and <Link href="/control/governance" className="underline underline-offset-4">Governance</Link> for what gates each release.</p>
    </div>
  );
}
