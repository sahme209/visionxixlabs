import "server-only";
/**
 * Reads what one change touches (lib/reach/reach.ts) from V19's own records: the deploy or merge approval
 * (or Agent gateway request), the environment and its labels, V19 Hosting targets and rollouts, V19 Secrets,
 * V19 Flags, V19 Runner jobs, V19 Watch triggers and incidents filed on releases. The one outside read is
 * GitHub's compare between the live commit and the commit under review (file names, plus the diff text of
 * migration files for the Undo check, lib/undoCheck/undoKernel.ts); when that
 * cannot be read the code lane says why instead of guessing. Each part fails on its own: a lane that
 * could not be read is left empty with a note, never invented.
 *
 * A governed change V19 applies itself (a V19 Secrets or V19 Flags change, or any change sent to
 * /api/v1/changes) asks its approval through a deploy approval named `change:<kind>:<key>`. Its reach is
 * the secret or flag itself, the apps that receive that secret here, and the earlier governed changes to
 * the same target in this environment; there is no commit and no diff.
 */
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { previewImpact } from "@/lib/impact/impactKernel";
import { checkUndo, type UndoInputFile } from "@/lib/undoCheck/undoKernel";
import { readKubeReview } from "@/lib/kubeReview/kubeReviewRead";
import { readRenders } from "@/lib/kubeReview/kubeRenderStore";
import type { KubeReviewReport } from "@/lib/kubeReview/kubeReviewKernel";
import { readWorkflowReview } from "@/lib/workflowReview/workflowReviewRead";
import { readDockerfileReview } from "@/lib/imageReview/imageReviewRead";
import { readTerraformReview } from "@/lib/tfReview/tfReviewRead";
import { judgeTfPlans } from "@/lib/tfPlan/tfPlanKernel";
import { readTfPlans } from "@/lib/tfPlan/tfPlanStore";
import { readDepReview } from "@/lib/depReview/depReviewRead";
import { forgejoChangedFiles } from "./reachForgejo";
import { summarizeCommits, type ReachCommits } from "./commitList";
import type { ReviewFileReader } from "./reviewFiles";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { flagChangeSentence, secretChangeSentence, type ReachData, type ReachSubjectKind } from "./reach";

export type ReachSubjectRef = { kind: "approval"; id: string } | { kind: "gateway"; id: string } | { kind: "release_run"; id: string };

const LABEL_KEYS = new Set(["tenant", "customer", "region", "ring"]);
const HISTORY = 10;
const GITHUB_TIMEOUT_MS = 6_000;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const safe = <T>(p: Promise<T>, fallback: T): Promise<T> => p.catch(() => fallback);

/** Canonical JSON (sorted keys) so the same reach always hashes the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}

export function reachDigest(data: Omit<ReachData, "digest" | "readAt">): string {
  return createHash("sha256").update(canonical(data)).digest("hex");
}

/** "github:acme/web" and "acme/web" name the same repository; V19 Code ("forgejo:") is kept apart. */
function plainRepository(repository: string): string | null {
  if (repository.startsWith("forgejo:") || repository.startsWith("change:")) return null;
  return repository.replace(/^github:/, "");
}

type ChangedFile = UndoInputFile & { previousPath: string | null };
async function changedFiles(organizationId: string, repository: string, base: string, head: string): Promise<{ files: ChangedFile[]; commits: ReachCommits | null; token: string; owner: string; repo: string } | { note: string }> {
  const ref = parseRepositoryFullName(repository);
  if (!ref) return { note: "Not a GitHub repository V19 can compare." };
  const token = await resolveTenantScopedToken(organizationId, ref).catch(() => ({ ok: false as const }));
  if (!token.ok) return { note: "GitHub isn't connected for this repository, so the changed files could not be listed." };
  try {
    const res = await fetch(`https://api.github.com/repos/${ref.owner}/${ref.repo}/compare/${base}...${head}?per_page=300`, {
      headers: { Authorization: `Bearer ${token.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-reach/1.0" },
      cache: "no-store", signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    if (!res.ok) return { note: res.status === 404 ? "GitHub could not compare the live commit with this one." : "GitHub did not answer the compare request." };
    const body = await res.json() as { files?: Array<{ filename?: unknown; status?: unknown; patch?: unknown; previous_filename?: unknown }>; total_commits?: unknown; commits?: Array<{ sha?: unknown; commit?: { message?: unknown; author?: { name?: unknown; date?: unknown } }; author?: { login?: unknown } | null }> };
    const files = (body.files ?? []).flatMap((f) => typeof f.filename === "string" && f.filename ? [{ path: f.filename, status: typeof f.status === "string" ? f.status : null, patch: typeof f.patch === "string" ? f.patch : null, previousPath: typeof f.previous_filename === "string" ? f.previous_filename : null }] : []);
    const listed = (body.commits ?? []).flatMap((c) => typeof c.sha === "string" && typeof c.commit?.message === "string" ? [{ sha: c.sha, message: c.commit.message, author: typeof c.author?.login === "string" ? c.author.login : typeof c.commit.author?.name === "string" ? c.commit.author.name : null, at: typeof c.commit.author?.date === "string" ? c.commit.author.date : null }] : []);
    const commits = listed.length ? summarizeCommits(listed, typeof body.total_commits === "number" ? body.total_commits : listed.length) : null;
    return { files, commits, token: token.token, owner: ref.owner, repo: ref.repo };
  } catch {
    return { note: "GitHub did not answer in time." };
  }
}

async function lastDeployedCommit(organizationId: string, environmentId: string, repository: string, before?: Date): Promise<string | null> {
  try {
    const row = await prisma.deploymentExecution.findFirst({
      where: { organizationId, environmentId, repositoryFullName: { in: [repository, `github:${repository}`, `forgejo:${repository}`] }, status: "completed", conclusion: "success", sourceCommitSha: { not: null }, ...(before ? { createdAt: { lt: before } } : {}) },
      orderBy: { createdAt: "desc" }, select: { sourceCommitSha: true },
    });
    return row?.sourceCommitSha && /^[0-9a-f]{40}$/i.test(row.sourceCommitSha) ? row.sourceCommitSha.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** `code: false` skips the GitHub compare (the approval row's one-line summary does not need it). */
export async function readReach(organizationId: string, ref: ReachSubjectRef, now = new Date(), opts: { code?: boolean } = {}): Promise<ReachData | null> {
  let subject: ReachData["subject"]; let environmentId: string | null; let repository: string | null;
  let gatewayTarget: string | null = null;
  /** For a paused release run: compare with what ran before the run, not with what its own parts deployed. */
  let baseBefore: Date | null = null;
  // A governed change: which change, and the secret or flag it sets.
  let governed: { id: string; target: string; environmentId: string } | null = null;
  let secretChange: { name: string; changing: string } | null = null;
  let flagChange: { flagId: string; changing: string; enabled: boolean; percent: number; updatedAt: string } | null = null;
  if (ref.kind === "approval") {
    const row = await prisma.deployApprovalRequest.findFirst({ where: { id: ref.id, organizationId }, select: { id: true, kind: true, environmentId: true, repositoryFullName: true, commitSha: true, createdAt: true } });
    if (!row) return null;
    const kind: ReachSubjectKind = row.kind === "merge" ? "merge" : row.kind === "bypass" ? "bypass" : "deploy";
    subject = { kind, id: row.id, repository: row.repositoryFullName, commit: row.commitSha, requestedAt: row.createdAt.toISOString() };
    environmentId = row.environmentId; repository = plainRepository(row.repositoryFullName);
    if (row.repositoryFullName.startsWith("change:")) {
      const change = await safe(prisma.governedChange.findFirst({ where: { organizationId, approvalRequestId: row.id }, select: { id: true, kind: true, target: true, summary: true, environmentId: true } }), null);
      governed = change ? { id: change.id, target: change.target, environmentId: change.environmentId } : null;
      let changeKind: ReachSubjectKind = "change"; let target = change?.target ?? null; let summary = change?.summary.slice(0, 400) ?? null;
      if (change?.kind === "secret") {
        const req = await safe(prisma.secretChangeRequest.findFirst({ where: { organizationId, OR: [{ approvalRequestId: row.id }, { changeId: change.id }] }, select: { name: true, environmentId: true, action: true, rollbackToVersion: true } }), null);
        if (req) {
          const current = await safe(prisma.releaseSecret.findFirst({ where: { organizationId, name: req.name, environmentId: req.environmentId }, select: { version: true } }), null);
          const changing = secretChangeSentence({ action: req.action, rollbackToVersion: req.rollbackToVersion, currentVersion: current?.version ?? null });
          secretChange = { name: req.name, changing }; changeKind = "secret_change"; target = req.name; summary = `${req.name}: ${changing}`;
        }
      } else if (change?.kind === "feature_flag") {
        const flip = await safe(prisma.v19FlagFlip.findFirst({ where: { organizationId, OR: [{ approvalRequestId: row.id }, { changeId: change.id }] }, select: { flagId: true, environmentId: true, enabled: true, steps: true, stepMinutes: true } }), null);
        const flag = flip ? await safe(prisma.v19Flag.findFirst({ where: { organizationId, id: flip.flagId }, select: { key: true } }), null) : null;
        if (flip && flag) {
          const state = await safe(prisma.v19FlagState.findFirst({ where: { organizationId, flagId: flip.flagId, environmentId: flip.environmentId }, select: { enabled: true, rolloutPercent: true, updatedAt: true } }), null);
          const changing = flagChangeSentence({ enabled: flip.enabled, steps: flip.steps, stepMinutes: flip.stepMinutes, currentlyOn: state?.enabled ?? false, currentPercent: state?.rolloutPercent ?? 0 });
          flagChange = { flagId: flip.flagId, changing, enabled: state?.enabled ?? false, percent: state?.rolloutPercent ?? 0, updatedAt: (state?.updatedAt ?? row.createdAt).toISOString() };
          changeKind = "flag_change"; target = flag.key; summary = `${flag.key}: ${changing}`;
        }
      }
      subject = { kind: changeKind, id: row.id, repository: null, commit: null, target, summary, requestedAt: row.createdAt.toISOString() };
    }
  } else if (ref.kind === "release_run") {
    // A release paused for a person (a manual intervention): the release's commit, in the run's environment,
    // compared with what ran there before the run started (its own earlier parts may already have deployed it).
    const run = await prisma.deployReleaseRun.findFirst({ where: { id: ref.id, organizationId }, select: { id: true, releaseId: true, environmentId: true, createdAt: true } });
    if (!run) return null;
    const release = await prisma.deployRelease.findFirst({ where: { id: run.releaseId, organizationId }, select: { version: true, commitSha: true, repositoryFullName: true } });
    if (!release) return null;
    subject = { kind: "release_pause", id: run.id, repository: release.repositoryFullName, commit: release.commitSha, summary: `Release ${release.version}`, requestedAt: run.createdAt.toISOString() };
    environmentId = run.environmentId; repository = plainRepository(release.repositoryFullName);
    baseBefore = run.createdAt;
  } else {
    const row = await prisma.agentGatewayRequest.findFirst({ where: { id: ref.id, organizationId }, select: { id: true, environmentId: true, target: true, summary: true, createdAt: true } });
    if (!row) return null;
    gatewayTarget = row.target;
    subject = { kind: "agent_request", id: row.id, repository: null, commit: null, summary: row.summary.slice(0, 400), requestedAt: row.createdAt.toISOString() };
    environmentId = row.environmentId; repository = null;
  }

  const environment = environmentId ? await safe(prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true, name: true, slug: true, tier: true, tags: true } }), null) : null;
  const customers = (environment?.tags ?? []).map((t) => { const i = t.indexOf(":"); return i > 0 ? { key: t.slice(0, i).toLowerCase(), value: t.slice(i + 1) } : null; })
    .filter((t): t is { key: string; value: string } => Boolean(t && LABEL_KEYS.has(t.key) && t.value));

  // Hosting targets: the repository's own in this environment; for an agent request, the one its target names, else all of them.
  const targets = environment ? await safe(prisma.hostingTarget.findMany({ where: { organizationId, environmentId: environment.id }, select: { id: true, repositoryFullName: true, serverId: true, appId: true, domains: true, instances: true, canarySteps: true }, take: 40 }), []) : [];
  const named = gatewayTarget ? targets.filter((t) => t.repositoryFullName === gatewayTarget) : [];
  // V19 Code deploys record the repository as "owner/name", the same way GitHub ones do.
  const forgejoName = !repository && subject.repository?.startsWith("forgejo:") ? subject.repository.slice("forgejo:".length) : null;
  let mine = repository ? targets.filter((t) => t.repositoryFullName === repository) : forgejoName ? targets.filter((t) => t.repositoryFullName.toLowerCase() === forgejoName.toLowerCase()) : named.length ? named : gatewayTarget !== null ? targets.slice(0, 8) : secretChange ? targets : [];
  if (!repository && named.length === 1) repository = named[0].repositoryFullName;
  let apps = await safe(prisma.hostingApp.findMany({ where: { organizationId, id: { in: mine.map((t) => t.appId).filter((x): x is string => Boolean(x)) } }, select: { id: true, name: true, secretNames: true } }), []);
  // A secret change reaches the apps that receive that secret here, and only those.
  if (secretChange) {
    const name = secretChange.name;
    apps = apps.filter((a) => a.secretNames.includes(name));
    mine = mine.filter((t) => apps.some((a) => a.id === t.appId));
  }
  const [servers, rollouts] = await Promise.all([
    safe(prisma.hostingServer.findMany({ where: { organizationId, id: { in: [...new Set(mine.map((t) => t.serverId))] } }, select: { id: true, name: true, status: true, lastSeenAt: true } }), []),
    safe(prisma.hostingRollout.findMany({ where: { organizationId, targetId: { in: mine.map((t) => t.id) }, kind: "release" }, orderBy: { createdAt: "desc" }, take: 40, select: { id: true, targetId: true, executionId: true, commitSha: true, status: true, canaryState: true, canaryEndedAt: true, triggeredByUserId: true, reason: true, createdAt: true, finishedAt: true } }), []),
  ]);
  const live = new Map<string, (typeof rollouts)[number]>();
  for (const r of rollouts) if (r.status === "healthy" && r.canaryState !== "rolled_back" && !live.has(r.targetId ?? "")) live.set(r.targetId ?? "", r);
  const appRows: ReachData["apps"] = mine.map((t) => {
    const app = apps.find((a) => a.id === t.appId); const l = live.get(t.id);
    return { id: t.id, name: app?.name ?? t.repositoryFullName.split("/").pop() ?? t.repositoryFullName, domains: t.domains.slice(0, 6), instances: t.instances, liveCommit: l?.commitSha ?? null, liveSince: iso(l?.finishedAt ?? l?.createdAt), server: servers.find((s) => s.id === t.serverId)?.name ?? null, gradual: t.canarySteps.length > 0 };
  });

  // Secrets the apps receive here: an environment's own value wins over the shared one.
  const secretNames = secretChange ? [secretChange.name] : flagChange || governed ? [] : [...new Set(apps.flatMap((a) => a.secretNames))].slice(0, 40);
  const [secretRows, uses] = secretNames.length && environment ? await Promise.all([
    safe(prisma.releaseSecret.findMany({ where: { organizationId, name: { in: secretNames }, environmentId: { in: [environment.id, ""] } }, select: { name: true, environmentId: true, version: true, rotatedAt: true, createdAt: true, rotateEveryDays: true } }), []),
    safe(prisma.secretUse.findMany({ where: { organizationId, name: { in: secretNames }, environmentId: { in: [environment.id, ""] } }, orderBy: { createdAt: "desc" }, take: 200, select: { name: true, consumerLabel: true, createdAt: true } }), []),
  ]) : [[], []];
  const secrets: ReachData["secrets"] = secretNames.flatMap((name) => {
    const own = secretRows.find((s) => s.name === name && s.environmentId === environment?.id); const shared = secretRows.find((s) => s.name === name && s.environmentId === "");
    const s = own ?? shared;
    const use = uses.find((u) => u.name === name);
    const changing = secretChange?.name === name ? { changing: secretChange.changing } : {};
    if (!s) return secretChange?.name === name ? [{ name, version: 0, shared: false, rotatedAt: null, rotateEveryDays: null, lastUsedAt: iso(use?.createdAt), lastUsedBy: use?.consumerLabel ?? null, ...changing }] : [];
    return [{ name, version: s.version, shared: !own, rotatedAt: iso(s.rotatedAt ?? s.createdAt), rotateEveryDays: s.rotateEveryDays, lastUsedAt: iso(use?.createdAt), lastUsedBy: use?.consumerLabel ?? null, ...changing }];
  });

  const flagStates = environment && !governed ? await safe(prisma.v19FlagState.findMany({ where: { organizationId, environmentId: environment.id, enabled: true }, orderBy: { updatedAt: "desc" }, take: 30, select: { flagId: true, enabled: true, rolloutPercent: true, updatedAt: true } }), []) : [];
  const flagDefs = flagStates.length ? await safe(prisma.v19Flag.findMany({ where: { organizationId, id: { in: flagStates.map((f) => f.flagId) }, archivedAt: null }, select: { id: true, key: true, name: true } }), []) : [];
  let flags: ReachData["flags"] = flagStates.flatMap((f) => { const d = flagDefs.find((x) => x.id === f.flagId); return d ? [{ key: d.key, name: d.name, enabled: f.enabled, rolloutPercent: f.rolloutPercent, updatedAt: f.updatedAt.toISOString() }] : []; });

  // A flag change reaches that flag only: its state now and what the change does to it.
  if (flagChange) {
    const def = await safe(prisma.v19Flag.findFirst({ where: { organizationId, id: flagChange.flagId }, select: { key: true, name: true } }), null);
    flags = def ? [{ key: def.key, name: def.name, enabled: flagChange.enabled, rolloutPercent: flagChange.percent, updatedAt: flagChange.updatedAt, changing: flagChange.changing }] : [];
  }

  const runners: ReachData["runners"] = servers.map((s) => ({ kind: "server" as const, name: s.name, state: s.status, at: iso(s.lastSeenAt), detail: null }));
  if (repository && subject.commit) {
    const name = repository.split("/").pop() ?? "";
    const job = await safe(prisma.ciJob.findFirst({ where: { organizationId, commitSha: subject.commit, name }, orderBy: { createdAt: "desc" }, select: { status: true, finishedAt: true, createdAt: true, durationMs: true } }), null);
    if (job) runners.push({ kind: "tests", name: "V19 Runner tests", state: job.status, at: iso(job.finishedAt ?? job.createdAt), detail: job.durationMs ? `Took ${Math.round(job.durationMs / 1000)} s` : null });
  }

  // Code: file names between what runs now and what is asked for.
  let code: ReachData["code"] = { state: "not_applicable", base: null, files: 0, areas: [], rollback: null, note: governed || subject.repository?.startsWith("change:") ? "Not a code change: V19 applies it itself once approved." : null };
  if (subject.commit && opts.code !== false) {
    // What runs here now: the V19 Hosting app's live commit, else the last pipeline deploy V19 recorded as successful
    // (Kubernetes, ECS and other targets deployed through a workflow have no V19 Hosting app).
    // A V19 Code (Forgejo) repository is compared on V19 Code itself, with the same reviews.
    const forgejo = forgejoName;
    const compareName = repository ?? forgejo;
    const base = (baseBefore ? null : appRows.find((a) => a.liveCommit)?.liveCommit) ?? (compareName && environment ? await lastDeployedCommit(organizationId, environment.id, compareName, baseBefore ?? undefined) : null);
    if (!compareName) code = { state: "unavailable", base: null, files: 0, areas: [], rollback: null, note: "Not a repository V19 can compare." };
    else if (!base) code = { state: "unavailable", base: null, files: 0, areas: [], rollback: null, note: "Nothing from this repository runs here yet, so there is no live commit to compare with." };
    else if (base === subject.commit) code = { state: "read", base, files: 0, areas: [], rollback: "likely_clean", note: null };
    else {
      const read: { files: Array<UndoInputFile & { previousPath: string | null }>; commits: ReachCommits | null; token: string; owner: string; repo: string; readFile?: ReviewFileReader } | { note: string } = forgejo
        ? await forgejoChangedFiles(organizationId, forgejo, base, subject.commit).then((r) => "files" in r ? { ...r, token: "", owner: "", repo: "" } : r)
        : await changedFiles(organizationId, compareName, base, subject.commit);
      if ("files" in read) {
        const p = previewImpact(read.files.map((f) => f.path));
        const undo = checkUndo({ files: read.files, base });
        // Kubernetes, dependency and workflow change reviews run side by side; each fails on its own.
        const reviewInput = { token: read.token, owner: read.owner, repo: read.repo, base, head: subject.commit, files: read.files, tags: environment?.tags ?? [], ...(read.readFile ? { readFile: read.readFile } : {}) };
        const renders = { base: await readRenders(organizationId, compareName, base), head: await readRenders(organizationId, compareName, subject.commit) };
        // A review that throws is named in the picture, so its missing node is never read as "nothing found".
        const reviewsFailed: string[] = [];
        const guarded = <T,>(name: string, run: Promise<T | null>): Promise<T | null> => run.catch(() => { reviewsFailed.push(name); return null; });
        const [kube, deps, workflows, dockerfiles, terraform] = await Promise.all([guarded("Kubernetes review", readKubeReview({ ...reviewInput, renders })), guarded("dependency review", readDepReview(reviewInput)), guarded("workflow review", readWorkflowReview(reviewInput)), guarded("Dockerfile review", readDockerfileReview(reviewInput)), guarded("Terraform review", readTerraformReview(reviewInput))]);
        code = { state: "read", base, files: p.files, areas: p.areas, rollback: p.rollback, note: null, ...(read.commits ? { commits: read.commits } : {}), ...(undo ? { undo } : {}), ...(kube ? { kube } : {}), ...(deps ? { deps } : {}), ...(workflows ? { workflows } : {}), ...(dockerfiles ? { dockerfiles } : {}), ...(terraform ? { terraform } : {}), ...(reviewsFailed.length ? { reviewsFailed } : {}) };
      }
      else code = { state: "unavailable", base, files: 0, areas: [], rollback: null, note: read.note };
    }
  }

  // History: the last rollouts of this repository here, with what happened after each one.
  let history: ReachData["history"] = [];
  if (governed) {
    // The last governed changes to the same target here, with how each one ended.
    const past = await safe(prisma.governedChange.findMany({ where: { organizationId, environmentId: governed.environmentId, target: governed.target, id: { not: governed.id }, status: { in: ["applied", "failed", "rolled_back", "halted"] } }, orderBy: { createdAt: "desc" }, take: HISTORY, select: { id: true, status: true, summary: true, requestedBy: true, appliedAt: true, outcomeAt: true, createdAt: true } }), []);
    const people = await safe(prisma.user.findMany({ where: { id: { in: [...new Set(past.map((p) => p.requestedBy))] } }, select: { id: true, name: true } }), []);
    history = past.map((p) => ({ id: p.id, commit: null, at: (p.outcomeAt ?? p.appliedAt ?? p.createdAt).toISOString(), by: people.find((u) => u.id === p.requestedBy)?.name ?? "A workspace member", outcome: p.status === "applied" ? "clean" : p.status === "rolled_back" ? "rolled_back" : p.status === "halted" ? "health_failed" : "failed", incidents: [], rolledBackAt: null, healthFailure: p.status === "halted" ? "V19 halted it and put the previous state back" : null, note: p.summary.slice(0, 160) }));
  } else if (gatewayTarget !== null && environment) {
    const past = await safe(prisma.agentGatewayRequest.findMany({ where: { organizationId, environmentId: environment.id, target: gatewayTarget, status: "approved", id: { not: subject.id } }, orderBy: { createdAt: "desc" }, take: HISTORY, select: { id: true, decidedAt: true, createdAt: true, outcome: true, outcomeDetail: true, outcomeAt: true } }), []);
    history = past.map((p) => ({ id: p.id, commit: null, at: (p.outcomeAt ?? p.decidedAt ?? p.createdAt).toISOString(), by: null, outcome: p.outcome === "succeeded" ? "clean" : p.outcome === "failed" ? "failed" : "unknown", incidents: [], rolledBackAt: null, healthFailure: null, note: p.outcome ? `The agent reported ${p.outcome}${p.outcomeDetail ? `: ${p.outcomeDetail.slice(0, 160)}` : ""}. That is its own report.` : "The agent did not report a result." }));
  } else if (environment && rollouts.length) {
    const recent = rollouts.slice(0, HISTORY);
    const commits = [...new Set(recent.map((r) => r.commitSha))];
    const [releases, triggers] = await Promise.all([
      safe(prisma.release.findMany({ where: { organizationId, targetEnvironmentId: environment.id, commitSha: { in: commits } }, select: { id: true, commitSha: true, status: true } }), []),
      safe(prisma.watchTrigger.findMany({ where: { organizationId, executionId: { in: recent.map((r) => r.executionId).filter((x): x is string => Boolean(x)) } }, select: { executionId: true, reasons: true, outcome: true } }), []),
    ]);
    const incidents = releases.length ? await safe(prisma.deploymentIncident.findMany({ where: { organizationId, releaseId: { in: releases.map((r) => r.id) } }, orderBy: { reportedAt: "asc" }, select: { releaseId: true, title: true, severity: true, status: true, reportedAt: true, resolvedAt: true } }), []) : [];
    const people = await safe(prisma.user.findMany({ where: { id: { in: [...new Set(recent.map((r) => r.triggeredByUserId).filter((x): x is string => Boolean(x)))] } }, select: { id: true, name: true } }), []);
    history = recent.map((r) => {
      const rels = releases.filter((x) => x.commitSha === r.commitSha);
      const inc = incidents.filter((i) => rels.some((x) => x.id === i.releaseId)).map((i) => ({ title: i.title.slice(0, 160), severity: i.severity, reportedAt: i.reportedAt.toISOString(), resolvedAt: iso(i.resolvedAt), status: i.status }));
      const trig = triggers.find((t) => t.executionId === r.executionId);
      const reasons = Array.isArray(trig?.reasons) ? (trig!.reasons as unknown[]).filter((x): x is string => typeof x === "string") : [];
      const rolledBack = r.canaryState === "rolled_back" || rels.some((x) => x.status === "rolled_back");
      const outcome: ReachData["history"][number]["outcome"] = inc.length ? "incident" : rolledBack ? "rolled_back" : trig ? "health_failed" : r.status === "failed" ? "failed" : r.status === "healthy" || r.status === "superseded" ? "clean" : ["pending", "building", "pulling", "starting"].includes(r.status) ? "running" : "unknown";
      return { id: r.id, commit: r.commitSha, at: (r.finishedAt ?? r.createdAt).toISOString(), by: r.triggeredByUserId ? people.find((p) => p.id === r.triggeredByUserId)?.name ?? "A workspace member" : "V19, by itself", outcome, incidents: inc, rolledBackAt: rolledBack ? iso(r.canaryEndedAt) : null, healthFailure: trig ? (reasons[0] ?? trig.outcome).slice(0, 160) : null, note: r.status === "failed" && r.reason ? r.reason.slice(0, 160) : null };
    });
  }

  // Terraform plan: what Terraform itself says it will do for this commit, from the plans CI sent. Read even when the diff
  // could not be, because a first deploy has no live commit to compare with but its plan still says what it creates.
  if (repository && subject.commit && opts.code !== false) {
    const tfPlan = judgeTfPlans({ records: await readTfPlans(organizationId, repository, subject.commit), environment: environment ? { slug: environment.slug, name: environment.name } : null, tags: environment?.tags ?? [], now: new Date() });
    if (tfPlan) code = { ...code, tfPlan };
  }
  const body: Omit<ReachData, "digest" | "readAt"> = { subject, environment: environment ? { id: environment.id, name: environment.name, tier: String(environment.tier) } : null, apps: appRows, customers, secrets, flags, runners, code, history };
  return { ...body, digest: reachDigest(body), readAt: now.toISOString() };
}

/**
 * Kubernetes change review for one commit outside an approval (a Kubernetes gate asking from the cluster).
 * The base is `base` when given (the revision the gate last let through), else the last successful deploy
 * of the repository V19 recorded in the environment. Says why when it cannot read, never guesses.
 */
export async function reviewKubernetesChange(organizationId: string, input: { repository: string; head: string; base: string | null; environmentId: string | null; tags: string[] }): Promise<{ report: KubeReviewReport; base: string } | { note: string }> {
  const repository = plainRepository(input.repository);
  if (!repository) return { note: "Not a GitHub repository V19 can compare." };
  const base = input.base ?? (input.environmentId ? await lastDeployedCommit(organizationId, input.environmentId, repository) : null);
  if (!base) return { note: "Nothing V19 let through for this workload yet, so there is no earlier commit to compare with." };
  if (base.toLowerCase().startsWith(input.head.toLowerCase()) || input.head.toLowerCase().startsWith(base.toLowerCase())) return { note: "The cluster already runs this commit." };
  const read = await changedFiles(organizationId, repository, base, input.head);
  if (!("files" in read)) return { note: read.note };
  const renders = { base: await readRenders(organizationId, repository, base), head: await readRenders(organizationId, repository, input.head) };
  const report = await readKubeReview({ token: read.token, owner: read.owner, repo: read.repo, base, head: input.head, files: read.files, tags: input.tags, renders });
  if (!report) return { note: "No Kubernetes manifests changed between the two commits." };
  return { report, base };
}
