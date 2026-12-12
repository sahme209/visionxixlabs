"use client";
/**
 * Shared pieces of the V19 Hosting cockpit: status words, error messages, sparklines, meters, time labels and the
 * JSON fetch helper. Every status is a dot plus a word, so nothing depends on color alone.
 */
import { useId } from "react";
import { sparklinePath } from "@/lib/hosting/hostingDisplay";

export type Tone = "ok" | "warn" | "bad" | "busy" | "idle";

export const ROLLOUT_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Queued", tone: "busy" },
  building: { label: "Building", tone: "busy" },
  pulling: { label: "Downloading image", tone: "busy" },
  starting: { label: "Starting", tone: "busy" },
  healthy: { label: "Live", tone: "ok" },
  failed: { label: "Failed", tone: "bad" },
  superseded: { label: "Replaced", tone: "idle" },
  removed: { label: "Removed", tone: "idle" },
  cancelled: { label: "Cancelled", tone: "idle" },
};
export const SERVER_HEALTH: Record<string, { label: string; tone: Tone }> = {
  online: { label: "Online", tone: "ok" },
  offline: { label: "Offline", tone: "warn" },
  waiting_for_agent: { label: "Waiting for agent", tone: "idle" },
  revoked: { label: "Removed", tone: "idle" },
};
export const DNS_STATE: Record<string, { label: string; tone: Tone }> = {
  points_here: { label: "DNS points here", tone: "ok" },
  points_elsewhere: { label: "DNS points elsewhere", tone: "warn" },
  not_set: { label: "No DNS record yet", tone: "warn" },
  unknown_server_ip: { label: "Server address not known yet", tone: "idle" },
};

export const HOSTING_ERRORS: Record<string, string> = {
  name_invalid: "Use letters, numbers, spaces, dots, dashes or underscores (up to 48), starting with a letter or number.",
  kind_invalid: "Choose Postgres or Redis.",
  server_invalid: "Choose a server.",
  environment_invalid: "That environment isn't in this workspace.",
  apps_invalid: "Choose up to 20 apps from this workspace.",
  env_var_invalid: "Use an uppercase variable name like DATABASE_URL. PORT, PATH, HOME and V19_ names are reserved.",
  backup_hour_invalid: "Backup hour must be 0 to 23 (UTC).",
  backup_keep_invalid: "Keep between 1 and 30 backups.",
  too_many_databases: "This workspace has reached its database limit (20).",
  database_not_found: "That database no longer exists.",
  database_not_running: "The database isn't running yet. Wait until it shows Running.",
  restore_in_progress: "A restore is already waiting or running. Wait for it to finish.",
  backup_not_found: "That backup is no longer on the server.",
  confirm_name_mismatch: "Type the database name exactly to confirm.",
  encryption_unavailable: "Encryption isn't configured, so V19 can't store the password safely.",
  no_preview_server: "Choose a preview server for this app under Settings first.",
  uploads_need_server_builds: "Folder deploys need an app that builds on your server (Dockerfile or automatic build).",
  workspace_admin_required: "Only workspace owners and admins can change hosting.",
  workspace_membership_required: "Your membership in this workspace couldn't be confirmed.",
  deploy_permission_required: "Your role in this workspace doesn't include deploying.",
  workspace_unavailable: "Your workspace role couldn't be checked. Try again.",
  server_name_invalid: "Use lowercase letters, numbers and dashes (up to 40).",
  server_name_taken: "A server with this name already exists.",
  server_limit_reached: "This workspace has reached its server limit (25).",
  server_not_found: "That server no longer exists.",
  repository_invalid: "Repository must look like owner/name.",
  repository_already_hosted: "This repository is already an app here. Open it from the list.",
  repository_locked: "An app's repository and short name can't change. Create a new app instead.",
  app_name_invalid: "Use up to 60 characters for the name.",
  app_slug_invalid: "Short name: lowercase letters, numbers and dashes, up to 30.",
  app_slug_taken: "Another app already uses that short name.",
  app_limit_reached: "This workspace has reached its app limit (50).",
  app_not_found: "That app no longer exists.",
  app_not_in_environment: "This app doesn't run in that environment yet. Add it under Settings first.",
  build_mode_invalid: "Choose how the app is built.",
  dockerfile_path_invalid: "Dockerfile path must be inside the repository, e.g. Dockerfile or apps/web/Dockerfile.",
  root_directory_invalid: "Root directory must be a folder inside the repository, e.g. apps/web (leave it empty for the repository root).",
  redirect_invalid: "Redirects go from a path (/old or /blog/*) to a path or https:// address; a * in the destination needs one in the source.",
  too_many_redirects: "Up to 50 redirects per app.",
  rewrite_invalid: "Rewrites go from a path (/docs or /docs/*) to another path of the app or a public https:// site by name (no IP, port or local name); a * in the destination needs one in the source.",
  too_many_rewrites: "Up to 20 rewrites per app.",
  branch_previews_invalid: "Use branch names or patterns like feature/*; * stands for anything.",
  branch_domain_invalid: "Write each branch domain as a branch name and a domain such as staging.example.com.",
  too_many_branch_domains: "Up to 5 branches can have their own domain.",
  branch_domain_not_previewed: "A branch with its own domain must be one that gets a branch preview.",
  worker_has_domains: "A background worker has no web address. Remove the custom domains from every environment first.",
  worker_previews_on: "A background worker has no previews. Turn off pull request previews first.",
  worker_branch_previews_on: "A background worker has no previews. Remove the branch previews first.",
  worker_no_gradual_rollouts: "A worker serves no traffic to split. Turn off gradual rollouts for every environment first.",
  autoscale_invalid: "Those autoscaling settings could not be read.",
  autoscale_range_invalid: "Pick fewest and most copies between 1 and 10, with fewest below most.",
  autoscale_needs_signal: "Set at least one target: CPU, memory, p95 response time or requests per copy.",
  autoscale_cpu_invalid: "A CPU target is a whole percentage from 10 to 95.",
  autoscale_memory_invalid: "A memory target is a whole percentage from 10 to 95.",
  autoscale_memory_needs_limit: "A memory target is a share of the memory limit. Set a memory limit per copy first.",
  autoscale_p95_invalid: "A p95 target is from 50 to 10000 ms.",
  autoscale_requests_invalid: "Requests per copy is a whole number from 1 to 100000.",
  autoscale_worker_no_traffic: "A background worker has no traffic. Scale it on CPU or memory.",
  autoscale_disk: "An app with a persistent disk runs one copy, so it can not autoscale.",
  worker_canary_running: "A gradual rollout is under way. Finish or roll it back first.",
  worker_no_previews: "This app runs as a background worker, which has no address, so it has no previews.",
  worker_no_address: "This app runs as a background worker, which has no web address, so there is nothing to open.",
  disk_path_invalid: "The disk folder is an absolute path of plain folder names, like /data or /var/lib/app.",
  disk_path_reserved: "That folder belongs to the image's own system. Use one like /data.",
  disk_needs_one_copy: "A disk belongs to one copy at a time. Set every environment to one copy first.",
  disk_no_gradual_rollouts: "Two versions can't share a disk. Turn off gradual rollouts for every environment first.",
  disk_canary_running: "A gradual rollout is under way. Finish or roll it back, then add the disk.",
  disk_still_on: "Switch the disk off before deleting its files.",
  disk_confirm_mismatch: "Type the app's name exactly to delete the files.",
  disk_backup_hour_invalid: "The backup hour is a whole number from 0 to 23 (UTC).",
  disk_backup_keep_invalid: "Keep between 1 and 30 backups.",
  disk_off: "This app has no persistent disk. Add one first.",
  disk_not_on_server_yet: "The server doesn't have this environment's disk yet. Deploy it once with the disk on.",
  pre_deploy_invalid: "The pre-deploy command can't contain control characters.",
  pre_deploy_too_long: "Keep the pre-deploy command to 1,000 characters; put longer steps in a script in the repository.",
  pre_deploy_timeout_invalid: "The time limit is a whole number of minutes from 1 to 30.",
  build_filter_invalid: "A path can use letters, digits, . _ - @ + / and *; no .. or empty folders.",
  too_many_build_filters: "Up to 20 watched and 20 ignored paths.",
  build_filter_ignores_everything: "That ignored path covers every file, so nothing would ever build. Turn auto-deploy off instead.",
  branch_domain_repeated: "Each branch and each domain can appear only once.",
  too_many_branch_patterns: "Keep it to 10 branch patterns.",
  domain_redirect_invalid: "Each domain redirect needs two different domains, and a domain can redirect only once and can't be another redirect's destination (no chains).",
  too_many_domain_redirects: "Up to 10 domain redirects per app.",
  domain_redirect_not_app_domain: "Both domains of a domain redirect must be custom domains of this app. Add the domain in the Domains tab first.",
  maintenance_invalid: "The maintenance message must be one sentence of up to 200 characters without quotes, braces, backslashes or < > &, with up to 20 addresses or ranges to still let in.",
  maintenance_not_app_environment: "Maintenance mode can only be turned on for environments this app runs in.",
  routing_changed: "Someone changed this app's routing a moment ago. Reload to see it, then try again.",
  no_automation_token: "This app has no automation token.",
  member_sign_in_off: "Sign in with V19 is already off for this app.",
  member_sign_in_unavailable: "Sign in with V19 is not available on this V19 installation right now (no signing secret is set).",
  share_hours_invalid: "Choose 1 hour, 1 day or 7 days.",
  share_address_not_found: "That address is gone. Share it again once it is running.",
  share_not_protected: "That address is already open to everyone, so it needs no share link.",
  header_invalid: "Headers need a path (/* for everything), a name like X-Frame-Options and a value without quotes or braces. Host, Set-Cookie and similar can't be set.",
  too_many_headers: "Up to 20 header rules per app.",
  protection_invalid: "Choose what the password protects.",
  password_too_short: "The password needs 8 to 128 characters.",
  invalid_drain_url: "Use an https:// address of a public server.",
  invalid_drain_streams: "Choose at least one kind of log to send.",
  no_log_drain: "Set a log drain address first.",
  firewall_invalid: "Firewall entries must be IPv4 or IPv6 addresses or ranges (like 10.0.0.0/8), up to 100 per list.",
  firewall_rule_invalid: "Each firewall rule needs a name and at least one condition: a path starting with / (ending in * for everything under it), methods, or up to 80 letters, digits and simple punctuation a User-Agent or header must contain (no quotes or *; Authorization, Cookie and Host can't be matched).",
  too_many_firewall_rules: "An app can have up to 20 firewall rules.",
  firewall_managed_invalid: "Each protection set is Off, Count only or Refuse.",
  rate_limit_invalid: "Each rate limit needs a name, a path like /api/login or /api/*, a number of requests from 1 to 10,000 and a window.",
  urls_invalid: "Choose how trailing slashes are handled and whether .html is dropped.",
  too_many_rate_limits: "Keep it to 10 rate limits.",
  build_command_invalid: "Install, build and start commands must be one line of at most 500 characters.",
  image_repository_invalid: "Image must be a repository without tag or digest, e.g. ghcr.io/acme/web.",
  port_invalid: "Port must be between 1 and 65535.",
  health_path_invalid: "Health path must start with / (for example /api/status).",
  secret_names_invalid: "Secret names: lowercase letters, numbers, dots, dashes and underscores.",
  domain_invalid: "One of the domains isn't a valid host name.",
  domain_in_use: "That domain already belongs to an environment or another app. Take it off there first.",
  too_many_domains: "Up to 5 domains per environment.",
  slot_taken: "Another app on that server already uses this name in that environment.",
  environment_not_found: "That environment no longer exists.",
  placement_required: "Choose at least one environment and server.",
  other_target_exists: "This repository already deploys another way in that environment.",
  target_not_found: "That environment entry no longer exists.",
  canary_steps_invalid: "Use up to 4 rising shares between 1% and 99%, like 10, 25, 50.",
  canary_minutes_invalid: "Each step lasts 1 to 1,440 minutes (24 hours), or until someone moves it on.",
  canary_not_running: "That release is no longer rolling out gradually; it was promoted, rolled back or replaced. The page now shows where it stands.",
  canary_last_step: "This is the last step before 100%. Use Promote to give it all traffic.",
  canary_changed: "The rollout moved on while you were looking (a step ended, or someone else acted). The page now shows where it stands.",
  github_not_connected: "Connect GitHub for this workspace first (Integrations).",
  github_token_unavailable: "V19 couldn't reach GitHub to confirm that commit just now. Check GitHub is connected under Integrations, then try again.",
  github_unavailable: "GitHub didn't answer. Try again in a moment.",
  ref_not_found: "That branch or tag doesn't exist in the repository.",
  source_ref_moved: "The branch moved on since that deploy. Deploy the branch instead of promoting.",
  branch_policy_promotion_commit_mismatch: "The branch moved on since that deploy, so it can't be promoted as the same release.",
  branch_policy_promotion_not_successful: "Only a deploy that finished successfully can be promoted.",
  deploy_approval_required: "This environment needs an approval first. Request it under Deployments; once approved, deploy again.",
  stability_warning_active: "This environment has an active stability warning. Give a reason to deploy anyway.",
  hosting_server_not_connected: "The server for this environment isn't connected. Check it under Servers.",
  idempotency_key_required: "The request was incomplete. Try again.",
  rollback_not_available: "That deployment can't be rolled back to.",
  rollback_target_not_pinned: "That deploy has no exact image V19 can run again (it was never pinned to one commit and image digest), so it can't be rolled back to. Pick another, or deploy that commit.",
  rollback_target_is_current: "That version is already what serves now.",
  rollback_target_not_successful: "That deploy didn't finish successfully, so it can't be rolled back to.",
  rollback_target_not_found: "That deploy no longer exists. Refresh to see the current list.",
  release_not_found: "That deploy no longer exists. Refresh to see the current list.",
  release_never_ran: "Only a deploy that went live can open on its own address.",
  release_cannot_be_copied: "V19 can't run an exact copy of this deploy: its image isn't pinned to a digest and V19 doesn't build this app on its servers.",
  release_blocked: "That version is blocked from release, so it can't run again.",
  hosting_unavailable: "Hosting is briefly unavailable. Try again.",
  not_running: "Live output is only available while this version runs.",
  cross_origin_refused: "Refresh the page and try again.",
  instances_invalid: "Copies must be between 1 and 10.",
  cpu_limit_invalid: "CPU per copy must be between 0.1 and 64, or empty for no limit.",
  memory_limit_invalid: "Memory per copy must be a whole number of MB between 64 and 262144, or empty.",
  branch_invalid: "That isn't a valid branch name.",
  too_many_jobs: "Up to 10 jobs per app.",
  job_name_invalid: "Job names: lowercase letters, numbers and dashes, up to 40.",
  job_name_taken: "Two jobs have the same name.",
  schedule_invalid: "Schedules use 5 cron fields in UTC, for example 0 3 * * * (daily at 03:00).",
  command_invalid: "Each job needs a command of up to 1000 characters.",
  job_not_found: "That job no longer exists.",
  jobs_not_placed: "Choose an environment to run jobs in first (Jobs → Where jobs run).",
  nothing_running: "Nothing is running in that environment yet. Deploy first.",
  job_already_running: "That job is already queued or running.",
  no_alert_destinations: "Turn on email or add a Slack or webhook URL first.",
  invalid_slack_url: "That isn't a Slack incoming webhook URL (https://hooks.slack.com/services/…).",
  invalid_webhook_url: "Use a public HTTPS URL without a password or custom port.",
  invalid_threshold: "Error rate must be 0.1 to 100 percent and p95 a whole number of milliseconds from 50 to 60000.",
  invalid_environments: "Pick which environments alert.",
  variable_key_invalid: "Variable names: letters, numbers and underscores, not starting with a number.",
  variable_key_reserved: "PORT and names starting with V19_ are set by V19.",
  variable_value_invalid: "Variable values can be up to 4096 characters.",
  too_many_variables: "Up to 100 variables per scope.",
  scope_invalid: "One of the variables applies to an environment this app doesn't run in, or to a branch name Git would not accept.",
  too_many_branches: "Up to 20 branches can have their own preview variables.",
  role_cannot_triage_issues: "Owners, admins, operators and security reviewers can resolve or ignore errors.",
  issue_not_found: "That error is gone: it was not seen for 30 days.",
  guard_unavailable: "The production guard couldn't check this environment. Try again in a minute.",
  guard_rules_broken: "The production guard holds this deploy. Watch → Production guard shows what is missing.",
  guard_fix_reason_required: "Production is unhealthy. Say what this deploy fixes to fix forward.",
};
export function errorText(code: string | undefined, fallback = "That didn't work. Try again."): string {
  return (code && HOSTING_ERRORS[code]) || fallback;
}

export function StatusDot({ tone, live = false }: { tone: Tone; live?: boolean }) {
  return <span aria-hidden className="hosting-dot" data-tone={tone} data-live={live ? "true" : undefined} />;
}
export function StatusPill({ label, tone, live }: { label: string; tone: Tone; live?: boolean }) {
  return <span className="hosting-pill"><StatusDot tone={tone} live={live} />{label}</span>;
}
export function RolloutPill({ status }: { status: string }) {
  const s = ROLLOUT_STATUS[status] ?? { label: status, tone: "idle" as Tone };
  return <StatusPill label={s.label} tone={s.tone} live={s.tone === "busy"} />;
}

export function Sparkline({ values, max, label }: { values: number[]; max?: number; label: string }) {
  const id = useId().replace(/:/g, "");
  const line = sparklinePath(values, 100, 32, max);
  if (!line) return <p className="cockpit-empty-line">No samples yet</p>;
  const area = `${line} L100,32 L0,32 Z`;
  return (
    <svg className="hosting-spark" viewBox="0 0 100 32" preserveAspectRatio="none" role="img" aria-label={label}>
      <defs><linearGradient id={`hosting-spark-fill-${id}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#e4e4e7" stopOpacity=".18" /><stop offset="1" stopColor="#e4e4e7" stopOpacity="0" /></linearGradient></defs>
      <path d={area} fill={`url(#hosting-spark-fill-${id})`} stroke="none" />
      <path className="line" d={line} />
    </svg>
  );
}

export function Meter({ percent, label }: { percent: number; label: string }) {
  const p = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  return <div className="hosting-meter" data-tone={p >= 90 ? "bad" : p >= 75 ? "warn" : undefined} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p)} aria-label={label}><span style={{ width: `${p}%` }} /></div>;
}

export function timeAgo(value: string | Date | null | undefined, now = Date.now()): string {
  if (!value) return "";
  const s = Math.round((now - new Date(value).getTime()) / 1000);
  if (!Number.isFinite(s)) return "";
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
export const shortSha = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "");
export const gb = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; message?: string };
export async function api<T>(url: string, init?: RequestInit & { json?: unknown; idempotent?: boolean }): Promise<ApiResult<T>> {
  try {
    const headers: Record<string, string> = {};
    if (init?.json !== undefined) headers["Content-Type"] = "application/json";
    if (init?.idempotent) headers["Idempotency-Key"] = crypto.randomUUID();
    const res = await fetch(url, { cache: "no-store", ...init, headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) }, body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; message?: string; data?: T } | null;
    if (!res.ok || !body?.ok) return { ok: false, error: body?.error ?? "hosting_unavailable", message: body?.message };
    return { ok: true, data: (body.data ?? ({} as T)) };
  } catch {
    return { ok: false, error: "hosting_unavailable" };
  }
}
