/**
 * V19 Hosting activity, like a Vercel project's Activity feed: every change to one app and every deploy of it, newest
 * first, in plain words, with who did it and a way to open the place it changed. Pure; hostingActivityStore.ts reads.
 *
 * Sources: the app's own audit entries (settings, variables, scaling, Git, alerts, previews, canaries, health events)
 * and its releases and folder uploads. Nothing is invented: a line with no person says V19 did it on its own.
 */

export type ActivityCategory = "deploys" | "settings" | "variables" | "scaling" | "git" | "health" | "previews";
export type ActivityTab = "deployments" | "settings" | "environment" | "scaling" | "jobs" | "observability" | "previews";
export type ActivityTone = "ok" | "warn" | "bad" | "idle" | "busy";

export const ACTIVITY_CATEGORIES: Array<{ id: ActivityCategory; label: string }> = [
  { id: "deploys", label: "Deploys" },
  { id: "settings", label: "Settings" },
  { id: "variables", label: "Variables" },
  { id: "scaling", label: "Scaling and jobs" },
  { id: "git", label: "Git" },
  { id: "health", label: "Health and alerts" },
  { id: "previews", label: "Previews" },
];

export type AuditInput = { id: string; kind: string; summary: string; outcome: string; actorUserId: string | null; createdAt: Date };
export type RolloutInput = {
  id: string; kind: string; status: string; environmentName: string | null; commitSha: string; branch: string | null;
  createdAt: Date; triggeredByUserId: string | null; reason: string | null;
};
export type ActivityEntry = {
  id: string; at: string; category: ActivityCategory; tone: ActivityTone; title: string; detail: string | null;
  who: string; link: { tab: ActivityTab; rolloutId?: string } | null;
};

type KindRule = { category: ActivityCategory; title: string; tab: ActivityTab | null };
const RULES: Record<string, KindRule> = {
  "hosting.app_created": { category: "settings", title: "Created the app", tab: "settings" },
  "hosting.app_updated": { category: "settings", title: "Changed build or app settings", tab: "settings" },
  "hosting.routing_changed": { category: "settings", title: "Changed redirects, rewrites, headers or access", tab: "settings" },
  "hosting.maintenance_changed": { category: "settings", title: "Turned maintenance mode on or off", tab: "settings" },
  "hosting.automation_token_created": { category: "settings", title: "Made or replaced the automation token", tab: "settings" },
  "hosting.automation_token_removed": { category: "settings", title: "Removed the automation token", tab: "settings" },
  "hosting.member_sign_in_on": { category: "settings", title: "Turned on sign in with V19", tab: "settings" },
  "hosting.member_sign_in_off": { category: "settings", title: "Turned off sign in with V19", tab: "settings" },
  "hosting.member_sign_in_reset": { category: "settings", title: "Signed everyone out of protected addresses", tab: "settings" },
  "hosting.member_access_granted": { category: "settings", title: "Opened a protected address signed in with V19", tab: "settings" },
  "hosting.build_cache_cleared": { category: "settings", title: "Cleared the build cache", tab: "settings" },
  "hosting.target_set": { category: "settings", title: "Set where an environment runs", tab: "settings" },
  "hosting.target_removed": { category: "settings", title: "Removed an environment", tab: "settings" },
  "hosting.app_placed": { category: "settings", title: "Placed the app on a server", tab: "settings" },
  "hosting.app_unplaced": { category: "settings", title: "Took the app off a server", tab: "settings" },
  "hosting.variables_updated": { category: "variables", title: "Changed variables", tab: "environment" },
  "hosting.app_scaled": { category: "scaling", title: "Changed copies or limits", tab: "scaling" },
  "hosting.gradual_rollout_on": { category: "scaling", title: "Turned on gradual rollouts", tab: "scaling" },
  "hosting.gradual_rollout_off": { category: "scaling", title: "Turned off gradual rollouts", tab: "scaling" },
  "hosting.jobs_updated": { category: "scaling", title: "Changed scheduled jobs", tab: "jobs" },
  "hosting.jobs_placed": { category: "scaling", title: "Chose where jobs run", tab: "jobs" },
  "hosting.job_run_requested": { category: "scaling", title: "Ran a job by hand", tab: "jobs" },
  "hosting.one_off_requested": { category: "scaling", title: "Ran a one-off command", tab: "jobs" },
  "hosting.offsite_backups_set": { category: "settings", title: "Backups copied to your bucket", tab: "settings" },
  "hosting.offsite_backups_removed": { category: "settings", title: "Stopped copying backups off the servers", tab: "settings" },
  "hosting.offsite_copy_failed": { category: "health", title: "A backup could not be copied to your bucket", tab: "settings" },
  "hosting.auto_deploy_on": { category: "git", title: "Turned on Git auto-deploy", tab: "settings" },
  "hosting.auto_deploy_off": { category: "git", title: "Turned off Git auto-deploy", tab: "settings" },
  "hosting.auto_deploy_wait_checks_on": { category: "git", title: "Now waits for checks before deploying a push", tab: "settings" },
  "hosting.auto_deploy_wait_checks_off": { category: "git", title: "Stopped waiting for checks", tab: "settings" },
  "hosting.deploy_hook_created": { category: "git", title: "Made a deploy hook", tab: "settings" },
  "hosting.deploy_hook_deleted": { category: "git", title: "Deleted a deploy hook", tab: "settings" },
  "hosting.auto_deploy_started": { category: "deploys", title: "A push started a deploy", tab: "deployments" },
  "hosting.auto_deploy_refused": { category: "deploys", title: "A push wasn't deployed", tab: "deployments" },
  "hosting.auto_deploy_held": { category: "deploys", title: "A push was held by its checks", tab: "deployments" },
  "hosting.auto_deploy_waiting": { category: "deploys", title: "A push is waiting for its checks", tab: "deployments" },
  "hosting.auto_deploy_skipped": { category: "deploys", title: "A push was skipped", tab: "deployments" },
  "hosting.build_filters_changed": { category: "git", title: "Changed which pushes build", tab: "settings" },
  "hosting.worker_changed": { category: "settings", title: "Switched between web service and background worker", tab: "settings" },
  "hosting.autoscale_changed": { category: "scaling", title: "Changed autoscaling", tab: "scaling" },
  "hosting.autoscaled": { category: "scaling", title: "Autoscaling changed the number of copies", tab: "scaling" },
  "hosting.disk_changed": { category: "settings", title: "Changed the persistent disk", tab: "settings" },
  "hosting.disk_deleted": { category: "settings", title: "Deleted the persistent disk files", tab: "settings" },
  "hosting.disk_backup_requested": { category: "settings", title: "Asked for a disk backup", tab: "settings" },
  "hosting.disk_backup_failed": { category: "health", title: "A disk backup failed", tab: "settings" },
  "hosting.disk_restore_requested": { category: "settings", title: "Asked to restore the disk from a backup", tab: "settings" },
  "hosting.disk_restored": { category: "settings", title: "Restored the disk from a backup", tab: "settings" },
  "hosting.disk_restore_failed": { category: "health", title: "Restoring the disk failed", tab: "settings" },
  "hosting.pre_deploy_changed": { category: "settings", title: "Changed the pre-deploy command", tab: "settings" },
  "hosting.deploy_hook_used": { category: "deploys", title: "A deploy hook started a deploy", tab: "deployments" },
  "hosting.deploy_hook_refused": { category: "deploys", title: "A deploy hook was refused", tab: "deployments" },
  "hosting.upload_deployed": { category: "deploys", title: "Deployed a folder from the CLI", tab: "previews" },
  "hosting.release_opened": { category: "deploys", title: "Opened a release on its own address", tab: "deployments" },
  "hosting.canary_started": { category: "deploys", title: "Started a gradual rollout", tab: "deployments" },
  "hosting.canary_advanced": { category: "deploys", title: "Moved a rollout to its next step", tab: "deployments" },
  "hosting.canary_promoted": { category: "deploys", title: "Sent all traffic to the new version", tab: "deployments" },
  "hosting.canary_rolled_back": { category: "deploys", title: "Rolled a gradual rollout back", tab: "deployments" },
  "hosting.canary_replaced": { category: "deploys", title: "A newer deploy replaced a rollout", tab: "deployments" },
  "hosting.deploy_cancelled": { category: "deploys", title: "Cancelled a deploy in progress", tab: "deployments" },
  "hosting.alerts_changed": { category: "health", title: "Changed alerts", tab: "observability" },
  "hosting.alert_test": { category: "health", title: "Sent a test alert", tab: "observability" },
  "hosting.alert_firing": { category: "health", title: "An alert fired", tab: "observability" },
  "hosting.alert_resolved": { category: "health", title: "An alert cleared", tab: "observability" },
  "hosting.alert_notice": { category: "health", title: "Sent an alert notice", tab: "observability" },
  "hosting.issue_status": { category: "health", title: "Resolved, ignored or reopened an error", tab: null },
  "hosting.log_drain_changed": { category: "health", title: "Changed log drains", tab: "observability" },
  "hosting.app_crashed": { category: "health", title: "The app crashed", tab: "observability" },
  "hosting.app_out_of_memory": { category: "health", title: "The app ran out of memory", tab: "observability" },
  "hosting.app_down": { category: "health", title: "The app stopped answering", tab: "observability" },
  "hosting.preview_started": { category: "previews", title: "Built a pull request preview", tab: "previews" },
  "hosting.preview_removed": { category: "previews", title: "Removed a preview", tab: "previews" },
  "hosting.branch_preview_started": { category: "previews", title: "Built a branch preview", tab: "previews" },
  "hosting.branch_preview_removed": { category: "previews", title: "Removed a branch preview", tab: "previews" },
  "hosting.branch_previews_changed": { category: "previews", title: "Changed which branches get a preview", tab: "previews" },
  "hosting.share_link_created": { category: "previews", title: "Made a share link", tab: "previews" },
};

/** The rule for an audit kind; unknown hosting kinds still show, under Settings, with their own summary. */
export function ruleFor(kind: string): KindRule {
  return RULES[kind] ?? (kind.startsWith("hosting.alert") ? { category: "health", title: "Alert", tab: "observability" } : { category: "settings", title: "Changed the app", tab: null });
}

const short = (sha: string) => sha.slice(0, 7);

function rolloutEntry(r: RolloutInput, who: string): ActivityEntry {
  const env = r.environmentName ?? "an environment";
  const what = r.kind === "upload" ? "a folder upload" : short(r.commitSha);
  const title =
    r.status === "healthy" ? `Deployed ${what} to ${env}` :
    r.status === "failed" ? `Deploy of ${what} to ${env} failed` :
    r.status === "superseded" ? `Deployed ${what} to ${env} (replaced since)` :
    r.status === "removed" ? `Deployed ${what} to ${env} (removed since)` :
    r.status === "cancelled" ? `Deploy of ${what} to ${env} cancelled` :
    `Deploying ${what} to ${env}`;
  const tone: ActivityTone = r.status === "healthy" ? "ok" : r.status === "failed" ? "bad" : r.status === "superseded" || r.status === "removed" || r.status === "cancelled" ? "idle" : "busy";
  const detail = (r.status === "failed" || r.status === "cancelled") && r.reason ? r.reason : r.branch ? `From ${r.branch}` : null;
  return { id: `r_${r.id}`, at: r.createdAt.toISOString(), category: "deploys", tone, title, detail, who, link: { tab: r.kind === "upload" ? "previews" : "deployments", rolloutId: r.id } };
}

function auditEntry(e: AuditInput, who: string): ActivityEntry {
  const rule = ruleFor(e.kind);
  const tone: ActivityTone = e.kind.endsWith("_resolved") ? "ok" : e.outcome === "error" ? "bad" : e.outcome === "rejected" ? "warn" : /crashed|out_of_memory|_down|alert_firing|refused|held/.test(e.kind) ? "warn" : "idle";
  return { id: `a_${e.id}`, at: e.createdAt.toISOString(), category: rule.category, tone, title: rule.title, detail: e.summary || null, who, link: rule.tab ? { tab: rule.tab } : null };
}

/** Newest first; at most `limit` entries; ties keep deploys before the audit line that explains them. */
export function buildActivity(input: { audits: AuditInput[]; rollouts: RolloutInput[]; names: Map<string, string>; limit: number }): ActivityEntry[] {
  const who = (id: string | null) => (id ? input.names.get(id) ?? "A former member" : "V19");
  const all = [...input.rollouts.map((r) => rolloutEntry(r, who(r.triggeredByUserId))), ...input.audits.map((a) => auditEntry(a, who(a.actorUserId)))];
  return all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : Number(b.category === "deploys") - Number(a.category === "deploys"))).slice(0, input.limit);
}

/** Entries matching a category ("all" = every one) and words in the title, detail or person (case-insensitive, all words). */
export function filterActivity(entries: ActivityEntry[], category: ActivityCategory | "all", query: string): ActivityEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => (category === "all" || e.category === category)
    && words.every((w) => `${e.title} ${e.detail ?? ""} ${e.who}`.toLowerCase().includes(w)));
}

export function categoryCounts(entries: ActivityEntry[]): Record<ActivityCategory, number> {
  const counts = Object.fromEntries(ACTIVITY_CATEGORIES.map((c) => [c.id, 0])) as Record<ActivityCategory, number>;
  for (const e of entries) counts[e.category] += 1;
  return counts;
}

/** Entries grouped by the reader's calendar day, newest day first ("Today", "Yesterday", else a date). */
export function groupByDay(entries: ActivityEntry[], now: Date, timeZone?: string): Array<{ label: string; entries: ActivityEntry[] }> {
  const key = (d: Date) => d.toLocaleDateString("en-CA", { timeZone });
  const today = key(now);
  const yesterday = key(new Date(now.getTime() - 86_400_000));
  const groups: Array<{ label: string; key: string; entries: ActivityEntry[] }> = [];
  for (const e of entries) {
    const d = new Date(e.at);
    const k = key(d);
    let g = groups[groups.length - 1];
    if (!g || g.key !== k) {
      const label = k === today ? "Today" : k === yesterday ? "Yesterday" : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone, ...(k.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) });
      g = { label, key: k, entries: [] };
      groups.push(g);
    }
    g.entries.push(e);
  }
  return groups.map(({ label, entries: list }) => ({ label, entries: list }));
}

/** Back-to-back lines with the same title by the same person collapse into one (the newest, with how many). */
export function collapseRepeats(entries: ActivityEntry[]): Array<ActivityEntry & { repeat: number }> {
  const out: Array<ActivityEntry & { repeat: number }> = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (last && !e.id.startsWith("r_") && last.title === e.title && last.who === e.who && last.at.slice(0, 10) === e.at.slice(0, 10)) last.repeat += 1;
    else out.push({ ...e, repeat: 1 });
  }
  return out;
}
