import "server-only";
/**
 * Saving an app's routing rules (redirects, headers, password protection). Servers pick them up on their next
 * check-in and apply them without a redeploy. The password is stored only as a bcrypt hash; the server receives
 * that hash, never the password.
 */
import { randomBytes } from "node:crypto";
import { forgetDiskBackups } from "@/lib/hosting/hostingDiskBackupStore";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { AUTOMATION_USER, automationAccessOf, describeRouting, routingOf, validateRouting, type RoutingRules } from "@/lib/hosting/hostingRouting";
import { memberAccessSecret, memberSignInOf, memberSignInVersionOf } from "@/lib/hosting/hostingMemberAccess";
import { buildFiltersOf, describeBuildFilters, validateBuildFilters, type BuildFilters } from "@/lib/hosting/hostingBuildFilters";
import { describePreDeploy, preDeployJson, preDeployOf, validatePreDeploy, type PreDeploy } from "@/lib/hosting/hostingPreDeploy";
import { checkDiskDelete, describeDisk, diskDeleteOf, diskJson, diskOf, validateDisk, type Disk } from "@/lib/hosting/hostingDisk";
import { describeWorker, validateWorker, workerJson, workerOf, type Worker } from "@/lib/hosting/hostingWorker";
import { branchDomainOf, branchMatches, branchPreviewsOf, describeBranchPreviews, validateBranchPreviews, type BranchPreviews } from "@/lib/hosting/hostingBranchPreviews";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
type Ctx = { organizationId: string; userId: string };

/**
 * `automation`: when the automation token was made (never the token or its hash).
 * `memberSignIn`: sign in with V19 is on (since when), and whether V19 can sign hand-offs right now.
 */
export interface RoutingView extends RoutingRules { passwordSet: boolean; automation: { createdAt: string } | null; memberSignIn: { changedAt: string; available: boolean } | null; branchPreviews: string[]; branchDomains: Array<{ branch: string; domain: string }>; buildFilters: BuildFilters; preDeploy: PreDeploy | null; disk: Disk | null; diskDeleteRequestedAt: string | null; worker: Worker | null }

export function routingView(app: { routing: unknown; previewPasswordHash: string | null }): RoutingView {
  const automation = automationAccessOf(app.routing);
  const member = memberSignInOf(app.routing);
  return { ...routingOf(app.routing), passwordSet: Boolean(app.previewPasswordHash), automation: automation ? { createdAt: automation.createdAt } : null, memberSignIn: member ? { changedAt: member.changedAt, available: Boolean(memberAccessSecret()) } : null, branchPreviews: branchPreviewsOf(app.routing).branches, branchDomains: branchPreviewsOf(app.routing).domains, buildFilters: buildFiltersOf(app.routing), preDeploy: preDeployOf(app.routing), disk: diskOf(app.routing), diskDeleteRequestedAt: diskDeleteOf(app.routing)?.toISOString() ?? null, worker: workerOf(app.routing) };
}

/** The routing JSON's buildFilters entry, or nothing when no filter is set. */
function buildFiltersJson(f: BuildFilters): Record<string, unknown> {
  return f.include.length || f.ignore.length ? { buildFilters: { include: f.include, ignore: f.ignore } } : {};
}

/** The routing JSON's branchPreviews entry, or nothing when branch previews are off. */
function branchPreviewsJson(b: BranchPreviews): Record<string, unknown> {
  if (!b.branches.length) return {};
  return { branchPreviews: { branches: b.branches, ...(b.domains.length ? { domains: b.domains } : {}) } };
}

/** The automation token, the sign-in with V19 setting and branch previews keep living in the routing JSON when the rules are saved. */
function keepAutomation(routing: unknown): Record<string, unknown> {
  const a = automationAccessOf(routing);
  const base = routing && typeof routing === "object" && !Array.isArray(routing) ? (routing as Record<string, unknown>) : {};
  const member = base.memberSignIn && typeof base.memberSignIn === "object" ? { memberSignIn: base.memberSignIn } : {};
  return { ...(a ? { automation: { hash: a.hash, createdAt: a.createdAt, createdBy: a.createdBy } } : {}), ...member, ...branchPreviewsJson(branchPreviewsOf(routing)), ...buildFiltersJson(buildFiltersOf(routing)), ...preDeployJson(preDeployOf(routing)), ...diskJson(diskOf(routing), diskDeleteOf(routing)), ...(workerOf(routing) ? { worker: base.worker } : {}) };
}

export type MemberSignInAction = "on" | "off" | "sign_out_everyone";

/**
 * Sign in with V19 for the app's protected addresses. "on" and "sign_out_everyone" start a new key version, so no
 * earlier cookie works again; "off" keeps the version (so switching on later can't revive old cookies either).
 * Servers apply it at their next check-in.
 */
export async function setMemberSignIn(ctx: Ctx, appId: string, action: MemberSignInAction): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, routing: true, updatedAt: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const on = Boolean(memberSignInOf(app.routing));
  if (action === "on" && on) return { ok: true };
  if (action !== "on" && !on) return { ok: false, error: "member_sign_in_off" };
  if (action !== "off" && !memberAccessSecret()) return { ok: false, error: "member_sign_in_unavailable" };
  const last = memberSignInVersionOf(app.routing);
  const version = action === "off" ? last : last + 1;
  const base = app.routing && typeof app.routing === "object" && !Array.isArray(app.routing) ? (app.routing as Record<string, unknown>) : {};
  const routing = { ...base, memberSignIn: { on: action !== "off", version, changedAt: new Date().toISOString(), changedBy: ctx.userId } };
  const done = await prisma.hostingApp.updateMany({ where: { id: app.id, organizationId: ctx.organizationId, updatedAt: app.updatedAt }, data: { routing } });
  if (done.count !== 1) return { ok: false, error: "routing_changed" };
  const kind = action === "on" ? "hosting.member_sign_in_on" : action === "off" ? "hosting.member_sign_in_off" : "hosting.member_sign_in_reset";
  const summary = action === "on" ? `Turned on sign in with V19 for ${app.name}'s protected addresses` : action === "off" ? `Turned off sign in with V19 for ${app.name}` : `Signed everyone out of ${app.name}'s protected addresses`;
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind, subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId, summary, detailJson: { version },
  }).catch(() => undefined);
  return { ok: true };
}

/**
 * Makes (or replaces) the app's automation token: tests, uptime monitors and crawlers sign in with user
 * "automation" and the token wherever the preview password applies. Returned once; only a bcrypt hash is stored,
 * so V19 can never show it again. Replacing stops the old token on each server's next check-in.
 */
export async function createAutomationToken(ctx: Ctx, appId: string): Promise<{ ok: true; secret: string } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, routing: true, updatedAt: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const replaced = Boolean(automationAccessOf(app.routing));
  const secret = `v19pa_${randomBytes(24).toString("base64url")}`;
  const base = app.routing && typeof app.routing === "object" && !Array.isArray(app.routing) ? (app.routing as Record<string, unknown>) : {};
  const routing = { ...base, automation: { hash: await hash(secret, 10), createdAt: new Date().toISOString(), createdBy: ctx.userId } };
  // Compare-and-swap on updatedAt, so a routing save made meanwhile is never overwritten with old rules.
  const done = await prisma.hostingApp.updateMany({ where: { id: app.id, organizationId: ctx.organizationId, updatedAt: app.updatedAt }, data: { routing } });
  if (done.count !== 1) return { ok: false, error: "routing_changed" };
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.automation_token_created", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `${replaced ? "Replaced the" : "Made an"} automation token for ${app.name} (sign-in "${AUTOMATION_USER}")`,
    detailJson: { replaced },
  }).catch(() => undefined);
  return { ok: true, secret };
}

/** Removes the automation token; it stops working on each server's next check-in. */
export async function removeAutomationToken(ctx: Ctx, appId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, routing: true, updatedAt: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  if (!automationAccessOf(app.routing)) return { ok: false, error: "no_automation_token" };
  const { automation: _gone, ...rest } = app.routing as Record<string, unknown>;
  void _gone;
  const done = await prisma.hostingApp.updateMany({ where: { id: app.id, organizationId: ctx.organizationId, updatedAt: app.updatedAt }, data: { routing: rest as object } });
  if (done.count !== 1) return { ok: false, error: "routing_changed" };
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.automation_token_removed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `Removed the automation token for ${app.name}`, detailJson: {},
  }).catch(() => undefined);
  return { ok: true };
}

export async function saveRouting(ctx: Ctx, appId: string, raw: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, previewPasswordHash: true, routing: true, updatedAt: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const checked = validateRouting(raw);
  if (!checked.ok) return checked;
  const passwordHash = checked.password === undefined ? app.previewPasswordHash : checked.password === null ? null : await hash(checked.password, 10);
  const rules = checked.rules;
  if (rules.domainRedirects.length) {
    // Both ends must be this app's own custom domains, so a redirect never captures someone else's address.
    const targets = await prisma.hostingTarget.findMany({ where: { appId: app.id, organizationId: ctx.organizationId }, select: { domains: true } });
    const own = new Set(targets.flatMap((t) => t.domains));
    if (rules.domainRedirects.some((r) => !own.has(r.from) || !own.has(r.to))) return { ok: false, error: "domain_redirect_not_app_domain" };
  }
  if (rules.maintenance.environmentIds.length) {
    // Only environments this app is deployed to can be put in maintenance.
    const targets = await prisma.hostingTarget.findMany({ where: { appId: app.id, organizationId: ctx.organizationId }, select: { environmentId: true } });
    const own = new Set(targets.map((t) => t.environmentId));
    if (rules.maintenance.environmentIds.some((id) => !own.has(id))) return { ok: false, error: "maintenance_not_app_environment" };
  }
  const before = routingOf(app.routing).maintenance.environmentIds;
  const maintenance = { environmentIds: [...rules.maintenance.environmentIds], message: rules.maintenance.message, allowIps: [...rules.maintenance.allowIps] };
  // Compare-and-swap: an automation token made meanwhile is never dropped by rules read before it existed.
  const saved = await prisma.hostingApp.updateMany({ where: { id: app.id, organizationId: ctx.organizationId, updatedAt: app.updatedAt }, data: { routing: { redirects: rules.redirects.map((r) => ({ ...r })), rewrites: rules.rewrites.map((r) => ({ ...r })), domainRedirects: rules.domainRedirects.map((r) => ({ ...r })), headers: rules.headers.map((h) => ({ ...h })), protect: rules.protect, firewall: { blockIps: [...rules.firewall.blockIps], allowIps: [...rules.firewall.allowIps], rules: rules.firewall.rules.map((r) => ({ ...r, methods: [...r.methods], header: r.header ? { ...r.header } : null })), managed: { ...rules.firewall.managed }, rateLimits: rules.firewall.rateLimits.map((l) => ({ ...l, methods: [...l.methods] })) }, maintenance, urls: { ...rules.urls }, ...keepAutomation(app.routing) }, previewPasswordHash: passwordHash } });
  if (saved.count !== 1) return { ok: false, error: "routing_changed" };
  const turnedOn = maintenance.environmentIds.filter((id) => !before.includes(id));
  const turnedOff = before.filter((id) => !maintenance.environmentIds.includes(id));
  if (turnedOn.length || turnedOff.length) {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId, kind: "hosting.maintenance_changed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
      summary: `Maintenance mode for ${app.name}: ${[turnedOn.length ? `on in ${turnedOn.length} environment${turnedOn.length === 1 ? "" : "s"}` : "", turnedOff.length ? `off in ${turnedOff.length} environment${turnedOff.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ")}`,
      detailJson: { turnedOn, turnedOff, allowedIps: maintenance.allowIps.length },
    }).catch(() => undefined);
  }
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.routing_changed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `Routing for ${app.name}: ${describeRouting(rules, Boolean(passwordHash))}`,
    detailJson: { redirects: rules.redirects.length, rewrites: rules.rewrites.length, domainRedirects: rules.domainRedirects.length, headers: rules.headers.length, protect: rules.protect, blockedIps: rules.firewall.blockIps.length, allowedIps: rules.firewall.allowIps.length, firewallRules: rules.firewall.rules.length, attackProbes: rules.firewall.managed.probes, scannerBots: rules.firewall.managed.scanners, rateLimits: rules.firewall.rateLimits.length, trailingSlash: rules.urls.trailingSlash, cleanUrls: rules.urls.cleanUrls, passwordSet: Boolean(passwordHash), passwordChanged: checked.password !== undefined, maintenanceEnvironments: maintenance.environmentIds.length },
  }).catch(() => undefined);
  return { ok: true };
}

/**
 * Which branches get a preview on every push (branch names or patterns with *), and which of them answer on their
 * own custom domain. Stored beside the routing rules; an empty list switches branch previews off (pull-request
 * previews are not affected). Branches that no longer match lose their preview at once; a branch's domain moves onto
 * its running preview at once too (servers apply it at their next check-in).
 */
export async function setBranchPreviews(ctx: Ctx, appId: string, raw: unknown, rawDomains?: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, routing: true, updatedAt: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const previous = branchPreviewsOf(app.routing);
  // Leaving out the domains keeps the ones already chosen (for branches still covered).
  const checked = validateBranchPreviews(raw, rawDomains === undefined ? previous.domains.filter((d) => Array.isArray(raw) && raw.some((p) => typeof p === "string" && branchMatches([p.trim()], d.branch))) : rawDomains);
  if (!checked.ok) return checked;
  const next = checked.value;
  // A background worker has no address, so it has no branch previews either.
  if (next.branches.length && workerOf(app.routing)) return { ok: false, error: "worker_no_previews" };
  // A domain may not already belong to an environment or to another app's branch.
  for (const { domain } of next.domains) {
    const [target, holders] = await Promise.all([
      prisma.hostingTarget.findFirst({ where: { organizationId: ctx.organizationId, domains: { has: domain } }, select: { id: true } }),
      prisma.hostingRollout.findMany({ where: { organizationId: ctx.organizationId, removedAt: null, domains: { has: domain } }, select: { appId: true, kind: true, pullRequestNumber: true }, take: 20 }),
    ]);
    // This app's own branch previews may hold it (the domain moves between its branches on save).
    const other = holders.some((h) => !(h.appId === app.id && h.kind === "preview" && h.pullRequestNumber === null));
    if (target || other) return { ok: false, error: "domain_in_use" };
    const apps = await prisma.hostingApp.findMany({ where: { organizationId: ctx.organizationId, NOT: { id: app.id } }, select: { routing: true }, take: 500 });
    if (apps.some((a) => branchPreviewsOf(a.routing).domains.some((d) => d.domain === domain))) return { ok: false, error: "domain_in_use" };
  }
  const base = app.routing && typeof app.routing === "object" && !Array.isArray(app.routing) ? (app.routing as Record<string, unknown>) : {};
  const { branchPreviews: _old, ...rest } = base;
  void _old;
  const routing = { ...rest, ...branchPreviewsJson(next) };
  const done = await prisma.hostingApp.updateMany({ where: { id: app.id, organizationId: ctx.organizationId, updatedAt: app.updatedAt }, data: { routing: routing as object } });
  if (done.count !== 1) return { ok: false, error: "routing_changed" };
  // Branches that no longer match lose their preview now, not two weeks later; the rest get their domain (or lose it).
  const live = await prisma.hostingRollout.findMany({ where: { appId: app.id, organizationId: ctx.organizationId, kind: "preview", pullRequestNumber: null, removedAt: null }, select: { slot: true, branch: true, domains: true }, take: 200 }).catch(() => []);
  const drop = [...new Set(live.filter((r) => !r.branch || !branchMatches(next.branches, r.branch)).map((r) => r.slot))];
  if (drop.length) {
    const now = new Date();
    await prisma.hostingRollout.updateMany({ where: { appId: app.id, organizationId: ctx.organizationId, kind: "preview", pullRequestNumber: null, slot: { in: drop }, removedAt: null }, data: { removedAt: now, status: "removed", finishedAt: now } }).catch(() => undefined);
  }
  const keep = live.filter((r) => r.branch && !drop.includes(r.slot));
  for (const slot of new Set(keep.map((r) => r.slot))) {
    const branch = keep.find((r) => r.slot === slot)?.branch ?? "";
    const want = branchDomainOf(next, branch);
    const domains = want ? [want] : [];
    if (keep.filter((r) => r.slot === slot).every((r) => r.domains.length === domains.length && r.domains.every((d, i) => d === domains[i]))) continue;
    await prisma.hostingRollout.updateMany({ where: { appId: app.id, organizationId: ctx.organizationId, kind: "preview", pullRequestNumber: null, slot, removedAt: null }, data: { domains } }).catch(() => undefined);
  }
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.branch_previews_changed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `Branch previews for ${app.name}: ${describeBranchPreviews(next)}`,
    detailJson: { before: previous.branches, after: next.branches, domainsBefore: previous.domains, domainsAfter: next.domains, removedPreviews: drop.length },
  }).catch(() => undefined);
  return { ok: true };
}

/**
 * Build filters: watched and ignored paths for Git auto-deploy and branch previews. Empty lists switch them off.
 * Kept beside the routing rules; applies from the next push.
 */
export async function setBuildFilters(ctx: Ctx, appId: string, raw: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const checked = validateBuildFilters(raw);
  if (!checked.ok) return checked;
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, routing: true, updatedAt: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const before = buildFiltersOf(app.routing);
  const base = app.routing && typeof app.routing === "object" && !Array.isArray(app.routing) ? (app.routing as Record<string, unknown>) : {};
  const { buildFilters: _old, ...rest } = base;
  void _old;
  const routing = { ...rest, ...buildFiltersJson(checked.value) };
  const done = await prisma.hostingApp.updateMany({ where: { id: app.id, organizationId: ctx.organizationId, updatedAt: app.updatedAt }, data: { routing: routing as object } });
  if (done.count !== 1) return { ok: false, error: "routing_changed" };
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.build_filters_changed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `Build filters for ${app.name}: ${describeBuildFilters(checked.value)}`,
    detailJson: { before, after: checked.value },
  }).catch(() => undefined);
  return { ok: true };
}

/**
 * The pre-deploy command (database migrations and the like) that runs before each release takes traffic. An empty
 * command switches it off. Kept beside the routing rules; applies from the next release.
 */
export async function setPreDeploy(ctx: Ctx, appId: string, raw: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const checked = validatePreDeploy(raw);
  if (!checked.ok) return checked;
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, routing: true, updatedAt: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const before = preDeployOf(app.routing);
  const base = app.routing && typeof app.routing === "object" && !Array.isArray(app.routing) ? (app.routing as Record<string, unknown>) : {};
  const { preDeploy: _old, ...rest } = base;
  void _old;
  const routing = { ...rest, ...preDeployJson(checked.value) };
  const done = await prisma.hostingApp.updateMany({ where: { id: app.id, organizationId: ctx.organizationId, updatedAt: app.updatedAt }, data: { routing: routing as object } });
  if (done.count !== 1) return { ok: false, error: "routing_changed" };
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.pre_deploy_changed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `Pre-deploy command for ${app.name}: ${describePreDeploy(checked.value)}`,
    detailJson: { before, after: checked.value },
  }).catch(() => undefined);
  return { ok: true };
}

/**
 * The persistent disk: a folder whose files survive deploys. An empty path switches it off and keeps the files.
 * Turning it on is refused while an environment runs more than one copy or rolls out gradually. Applies from the
 * next deploy of each environment.
 */
export async function setDisk(ctx: Ctx, appId: string, raw: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, routing: true, updatedAt: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const [targets, canaries] = await Promise.all([
    prisma.hostingTarget.findMany({ where: { appId: app.id, organizationId: ctx.organizationId }, select: { instances: true, canarySteps: true } }),
    prisma.hostingRollout.count({ where: { appId: app.id, organizationId: ctx.organizationId, canaryState: "running", status: { notIn: ["failed", "removed", "superseded", "cancelled"] } } }),
  ]);
  const before = diskOf(app.routing);
  const checked = validateDisk(raw, { maxInstances: Math.max(1, ...targets.map((t) => t.instances)), gradualRollouts: targets.some((t) => t.canarySteps.length > 0), canaryRunning: canaries > 0 }, before?.backups);
  if (!checked.ok) return checked;
  const base = app.routing && typeof app.routing === "object" && !Array.isArray(app.routing) ? (app.routing as Record<string, unknown>) : {};
  const { disk: _old, diskDelete: _del, ...rest } = base;
  void _old; void _del;
  // Switching on withdraws a pending deletion; switching off keeps whatever deletion was asked for.
  const routing = { ...rest, ...diskJson(checked.value, checked.value ? null : diskDeleteOf(app.routing)) };
  const done = await prisma.hostingApp.updateMany({ where: { id: app.id, organizationId: ctx.organizationId, updatedAt: app.updatedAt }, data: { routing: routing as object } });
  if (done.count !== 1) return { ok: false, error: "routing_changed" };
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.disk_changed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `Persistent disk for ${app.name}: ${describeDisk(checked.value)}${!checked.value && before ? " (the files stay on the server)" : ""}`,
    detailJson: { before, after: checked.value },
  }).catch(() => undefined);
  return { ok: true };
}

/** Delete the files of a switched-off disk, after the app's name is typed. Every server of the app removes its volume. */
export async function deleteDiskData(ctx: Ctx, appId: string, typed: unknown, now = new Date()): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, routing: true, updatedAt: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const checked = checkDiskDelete(app.routing, app.name, typed);
  if (!checked.ok) return checked;
  const base = app.routing && typeof app.routing === "object" && !Array.isArray(app.routing) ? (app.routing as Record<string, unknown>) : {};
  const routing = { ...base, ...diskJson(null, now) };
  const done = await prisma.hostingApp.updateMany({ where: { id: app.id, organizationId: ctx.organizationId, updatedAt: app.updatedAt }, data: { routing: routing as object } });
  if (done.count !== 1) return { ok: false, error: "routing_changed" };
  await forgetDiskBackups(ctx.organizationId, app.id);
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.disk_deleted", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `Deleted the persistent disk files of ${app.name} and their backups; each server removes them once no copy uses them`,
    detailJson: { requestedAt: now.toISOString() },
  }).catch(() => undefined);
  return { ok: true };
}

/**
 * Background worker: the app runs without a web address. Turning it on is refused while an environment has a
 * custom domain, previews or branch previews are on, or an environment rolls out gradually. Applies from the next
 * deploy of each environment.
 */
export async function setWorker(ctx: Ctx, appId: string, raw: unknown, now = new Date()): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ID_RE.test(appId)) return { ok: false, error: "app_not_found" };
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true, routing: true, updatedAt: true, previewsEnabled: true } });
  if (!app) return { ok: false, error: "app_not_found" };
  const [targets, canaries] = await Promise.all([
    prisma.hostingTarget.findMany({ where: { appId: app.id, organizationId: ctx.organizationId }, select: { domains: true, canarySteps: true } }),
    prisma.hostingRollout.count({ where: { appId: app.id, organizationId: ctx.organizationId, canaryState: "running", status: { notIn: ["failed", "removed", "superseded", "cancelled"] } } }),
  ]);
  const before = workerOf(app.routing);
  const checked = validateWorker(raw, { domains: targets.reduce((n, t) => n + t.domains.length, 0), previewsEnabled: app.previewsEnabled, branchPreviews: branchPreviewsOf(app.routing).branches.length > 0, gradualRollouts: targets.some((t) => t.canarySteps.length > 0), canaryRunning: canaries > 0 });
  if (!checked.ok) return checked;
  if (checked.on === Boolean(before)) return { ok: true };
  const base = app.routing && typeof app.routing === "object" && !Array.isArray(app.routing) ? (app.routing as Record<string, unknown>) : {};
  const { worker: _old, ...rest } = base;
  void _old;
  const after: Worker | null = checked.on ? { since: now.toISOString() } : null;
  const routing = { ...rest, ...workerJson(after ? { ...after, by: ctx.userId } : null) };
  const done = await prisma.hostingApp.updateMany({ where: { id: app.id, organizationId: ctx.organizationId, updatedAt: app.updatedAt }, data: { routing: routing as object } });
  if (done.count !== 1) return { ok: false, error: "routing_changed" };
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.worker_changed", subjectKind: "hosting_app", subjectId: app.id, actorUserId: ctx.userId,
    summary: `${app.name} now runs as a ${describeWorker(after)}, from the next deploy of each environment`,
    detailJson: { before: Boolean(before), after: Boolean(after) },
  }).catch(() => undefined);
  return { ok: true };
}
