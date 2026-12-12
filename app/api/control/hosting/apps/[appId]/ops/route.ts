/**
 * GET  /api/control/hosting/apps/<appId>/ops?range=1h|24h|7d   Traffic, uptime, events, scaling, auto-deploy,
 *                                                             deploy hook, scheduled jobs and runs, app variables.
 * POST /api/control/hosting/apps/<appId>/ops   { action, ... }
 *   scale               { targetId, instances, cpuLimit?, memoryLimitMb? }   (owners and admins)
 *   gradual_rollout     { targetId, steps: [10, 50] | [], stepMinutes | null, autoRollback } (owners and admins)
 *   auto_deploy         { targetId, branch | null }                          (owners and admins)
 *   deploy_hook_create  { targetId, branch }  -> the secret URL, shown once (owners and admins)
 *   deploy_hook_delete  { targetId }                                         (owners and admins)
 *   jobs                { jobs: [{ name, schedule, command }] }              (owners and admins)
 *   run_jobs            { targetId | null }                                  (owners and admins)
 *   variables           { variables: { "*": {...}, "<environmentId>": {...} } } (owners and admins)
 *   alerts              { email?, slackUrl?, webhookUrl?, rotateWebhookSecret?, environments?, rules? }
 *                         -> a new webhook signing secret, shown once        (owners and admins)
 *   routing             { redirects, headers, protect, password? }  password: omit to keep, null to remove (owners and admins)
 *   automation_token_create {}  -> the token for tests and monitors, shown once (owners and admins)
 *   automation_token_remove {}                                           (owners and admins)
 *   member_sign_in      { mode: "on" | "off" | "sign_out_everyone" }     sign in with V19 on protected addresses (owners and admins)
 *   branch_previews     { branches: ["feature/*", ...] | [], domains?: [{ branch, domain }] }  previews for every push to these branches, optional own domain per branch (owners and admins)
 *   build_filters       { include: ["apps/web/**"], ignore: ["docs/**"] }  which pushes build (Git auto-deploy, branch previews) (owners and admins)
 *   alerts_test         {}  -> where the test message was delivered          (owners and admins)
 *   run_job             { name }                                             (members who may deploy)
 *   run_one_off         { targetId, command }                                (members who may deploy)
 *   open_release        { releaseId } -> its own address and when it stops    (members who may deploy)
 *   share_link          { rolloutId, hours: 1 | 24 | 168, path? } -> a link that opens one protected address without
 *                         an account until it ends (needs sign in with V19 on) (members who may deploy)
 *   clear_build_cache   {}  the next build of each environment runs every step (owners and admins)
 *   disk                { mountPath, backupsEnabled?, backupHourUtc?, backupKeep? }  persistent disk and its daily backups (owners and admins)
 *   worker              { on }  run as a background worker without a web address (owners and admins)
 *   disk_delete         { confirm }  delete the disk's files and backups, the app's name typed (owners and admins)
 *   disk_backup         { targetId }  back the disk up at the server's next check (owners and admins)
 *   disk_restore        { targetId, file }  current files backed up, then replaced by the backup's (owners and admins)
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { resolveCockpitDeployActor } from "@/lib/hosting/cockpitDeployAuthority";
import { saveAlertSettings, sendTestAlert } from "@/lib/hosting/hostingAlertsStore";
import { createAutomationToken, removeAutomationToken, saveRouting, setBranchPreviews, setBuildFilters, setMemberSignIn, setPreDeploy, setDisk, setWorker, deleteDiskData } from "@/lib/hosting/hostingRoutingStore";
import { requestDiskBackup, requestDiskRestore } from "@/lib/hosting/hostingDiskBackupStore";
import { openReleaseAddress } from "@/lib/hosting/hostingReleaseAddressStore";
import { createShareLink } from "@/lib/hosting/hostingShareLinkStore";
import { clearBuildCache } from "@/lib/hosting/hostingBuildCacheStore";
import { saveLogDrain, testLogDrain } from "@/lib/hosting/hostingLogDrainStore";
import { appOperations, setAutoscale, setGradualRollout, createDeployHook, deleteDeployHook, RANGES, requestJobRun, requestOneOff, setAutoDeploy, setAutoDeployWaitChecks, setJobs, setRunJobs, setVariables, updateScale, type Range } from "@/lib/hosting/hostingOpsStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const { appId } = await params;
  const r = request.nextUrl.searchParams.get("range");
  const range: Range = r && r in RANGES ? (r as Range) : "24h";
  try {
    const data = await appOperations(ctx.organizationId, appId, range);
    if (!data) return fail("app_not_found", 404);
    return NextResponse.json({ ok: true, data: { ...data, canEdit: ctx.isAdmin } }, { headers: noStore });
  } catch {
    return fail("hosting_unavailable", 503);
  }
}

type Result = { ok: true; url?: string | null; endsAt?: string; reused?: boolean; runId?: string; webhookSecret?: string; delivered?: string[]; secret?: string; drainDelivered?: boolean; drainError?: string | null } | { ok: false; error: string; key?: string; index?: number };
const STATUS: Record<string, number> = { member_sign_in_off: 409, member_sign_in_unavailable: 503, no_alert_destinations: 409, no_log_drain: 409, target_not_found: 404, app_not_found: 404, job_not_found: 404, jobs_not_placed: 409, nothing_running: 409, job_already_running: 409, release_not_found: 404, release_never_ran: 409, no_preview_server: 409, release_cannot_be_copied: 409, auto_deploy_off: 409, routing_changed: 409, no_automation_token: 409, share_address_not_found: 404, share_not_protected: 409, share_hours_invalid: 400, disk_off: 409, disk_not_on_server_yet: 409, backup_not_found: 404, restore_in_progress: 409, worker_no_address: 409, worker_has_domains: 409, worker_previews_on: 409, worker_branch_previews_on: 409, worker_no_gradual_rollouts: 409, worker_canary_running: 409, worker_no_previews: 409, autoscale_disk: 409, autoscale_worker_no_traffic: 409, autoscale_memory_needs_limit: 409 };

export async function POST(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const text = await request.text();
  if (text.length > 256 * 1024) return fail("payload_too_large", 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { return fail("invalid_payload", 400); }
  const { appId } = await params;
  if (body.action !== "run_job" && body.action !== "run_one_off" && body.action !== "open_release" && body.action !== "share_link" && !ctx.isAdmin) return fail("workspace_admin_required", 403);
  try {
    let result: Result;
    switch (body.action) {
      case "scale": result = await updateScale(ctx, appId, body.targetId, body); break;
      case "autoscale": result = await setAutoscale(ctx, appId, body.targetId, body); break;
      case "gradual_rollout": result = await setGradualRollout(ctx, appId, body.targetId, body); break;
      case "auto_deploy": result = await setAutoDeploy(ctx, appId, body.targetId, body.branch ?? null); break;
      case "auto_deploy_wait_checks": result = await setAutoDeployWaitChecks(ctx, appId, body.targetId, body.on); break;
      case "deploy_hook_create": result = await createDeployHook(ctx, appId, body.targetId, body.branch, request.nextUrl.origin); break;
      case "deploy_hook_delete": result = await deleteDeployHook(ctx, appId, body.targetId); break;
      case "jobs": result = await setJobs(ctx, appId, body.jobs); break;
      case "run_jobs": result = await setRunJobs(ctx, appId, body.targetId ?? null); break;
      case "variables": result = await setVariables(ctx, appId, body.variables); break;
      case "alerts": result = await saveAlertSettings(ctx, appId, body); break;
      case "alerts_test": result = await sendTestAlert(ctx, appId); break;
      case "routing": result = await saveRouting(ctx, appId, body); break;
      case "automation_token_create": result = await createAutomationToken(ctx, appId); break;
      case "automation_token_remove": result = await removeAutomationToken(ctx, appId); break;
      case "build_filters": result = await setBuildFilters(ctx, appId, { include: body.include, ignore: body.ignore }); break;
      case "disk": result = await setDisk(ctx, appId, { mountPath: body.mountPath, backupsEnabled: body.backupsEnabled, backupHourUtc: body.backupHourUtc, backupKeep: body.backupKeep }); break;
      case "disk_backup": result = await requestDiskBackup(ctx, appId, body.targetId); break;
      case "disk_restore": result = await requestDiskRestore(ctx, appId, body.targetId, body.file); break;
      case "disk_delete": result = await deleteDiskData(ctx, appId, body.confirm); break;
      case "worker": result = await setWorker(ctx, appId, { on: body.on }); break;
      case "pre_deploy": result = await setPreDeploy(ctx, appId, { command: body.command, timeoutMinutes: body.timeoutMinutes }); break;
      case "branch_previews": result = await setBranchPreviews(ctx, appId, body.branches, body.domains); break;
      case "member_sign_in": {
        const mode = body.mode;
        if (mode !== "on" && mode !== "off" && mode !== "sign_out_everyone") return fail("mode_invalid", 422);
        result = await setMemberSignIn(ctx, appId, mode);
        break;
      }
      case "log_drain": result = await saveLogDrain(ctx, appId, body); break;
      case "log_drain_test": result = await testLogDrain(ctx, appId); break;
      case "clear_build_cache": result = await clearBuildCache(ctx, appId); break;
      case "run_job": {
        const actor = await resolveCockpitDeployActor(ctx.organizationId, ctx.userId);
        if (!actor.ok) return fail(actor.error, actor.status);
        result = await requestJobRun(ctx, appId, body.name);
        break;
      }
      case "run_one_off": {
        const actor = await resolveCockpitDeployActor(ctx.organizationId, ctx.userId);
        if (!actor.ok) return fail(actor.error, actor.status);
        result = await requestOneOff(ctx, appId, body.targetId, body.command);
        break;
      }
      case "open_release": {
        const actor = await resolveCockpitDeployActor(ctx.organizationId, ctx.userId);
        if (!actor.ok) return fail(actor.error, actor.status);
        result = await openReleaseAddress(ctx, appId, body.releaseId);
        break;
      }
      case "share_link": {
        const actor = await resolveCockpitDeployActor(ctx.organizationId, ctx.userId);
        if (!actor.ok) return fail(actor.error, actor.status);
        const r = await createShareLink(ctx, appId, body);
        result = r.ok ? { ok: true, url: r.url, endsAt: r.endsAt } : r;
        break;
      }
      default: return fail("invalid_action", 400);
    }
    if (!result.ok) return fail(result.error, STATUS[result.error] ?? 422, { ...(result.key ? { key: result.key } : {}), ...(result.index !== undefined ? { index: result.index } : {}) });
    return NextResponse.json({ ok: true, data: { ...(result.url ? { url: result.url } : {}), ...(result.endsAt ? { endsAt: result.endsAt, reused: Boolean(result.reused) } : {}), ...(result.runId ? { runId: result.runId } : {}), ...(result.webhookSecret ? { webhookSecret: result.webhookSecret } : {}), ...(result.delivered ? { delivered: result.delivered } : {}), ...(result.secret ? { secret: result.secret } : {}), ...(result.drainDelivered !== undefined ? { drainDelivered: result.drainDelivered, drainError: result.drainError ?? null } : {}) } }, { headers: noStore });
  } catch {
    return fail("hosting_unavailable", 503);
  }
}
