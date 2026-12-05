/**
 * Phase 459 — repository inventory responder.
 *
 * Returns the org's Repository rows (Phase 441 model) with their
 * latest activity summary attached: recent tag count, recent PR
 * activity, latest workflow status.
 */

import { isMissingTable } from "./releaseListResponder";
import { classifyLiveProtection, type RepositorySignals, type SignalIssue } from "./githubRepositorySignals";

/* ──────────────────────────────────────────────────────────────────
   Row + repo contract.
   ────────────────────────────────────────────────────────────── */

export interface RepositoryRow {
  id: string;
  organizationId: string;
  provider: "github" | "gitlab" | "azuredevops" | "forgejo" | "other";
  remoteOwner: string;
  remoteName: string;
  remoteUrl: string;
  defaultBranch: string;
  protectedBranches: string[];
  codeownersPresent: boolean;
  prTemplatePresent: boolean;
  repoFlavor: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RepositoryListRepo {
  repository: {
    findMany(args: {
      where: { organizationId: string };
      orderBy: { remoteName: "asc" };
    }): Promise<RepositoryRow[]>;
  };
  pullRequestRecord: {
    count(args: { where: { organizationId: string; repositoryId: string; state?: "open" } }): Promise<number>;
  };
  releaseTagRecord: {
    count(args: { where: { organizationId: string; repositoryId: string } }): Promise<number>;
  };
  workflowRunRecord: {
    findFirst(args: {
      where: { organizationId: string; repositoryId: string };
      orderBy: [
        { startedAt: { sort: "desc"; nulls: "last" } },
        { lastSyncedAt: "desc" },
        { id: "asc" },
      ];
    }): Promise<{ status: string; conclusion: string | null; workflowName: string; startedAt: Date | null; commitSha?: string | null; lastSyncedAt?: Date } | null>;
  };
}

/* ──────────────────────────────────────────────────────────────────
   Output.
   ────────────────────────────────────────────────────────────── */

export interface RepositoryListRow {
  id: string;
  provider: RepositoryRow["provider"];
  displayName: string;
  remoteUrl: string;
  defaultBranch: string;
  protectionStrength: "strong" | "weak" | "none";
  flavorBadge: string | null;
  openPrCount: number;
  recentTagCount: number;
  lastWorkflow: {
    name: string;
    state: "queued" | "in_progress" | "completed";
    conclusion: string | null;
    /** ISO timestamp of startedAt, null when never observed. */
    startedAtIso: string | null;
    commitSha: string | null;
    syncedAtIso: string | null;
  } | null;
  /**
   * Where each fact came from. "live" = read from the provider just now,
   * "recorded" = the last synced row, "unavailable" = could not be read; the
   * matching number above is then only a recorded fallback and must not be
   * shown as a real zero. Older desktop builds ignore this field.
   */
  signals: {
    workflow: RepositorySignalState;
    pullRequests: RepositorySignalState;
    protection: RepositorySignalState;
  };
  /** Total workflow runs GitHub reports, when read live. */
  totalWorkflowRuns: number | null;
  /** True when GitHub returned a full page of open pull requests (100+). */
  openPrCountCapped: boolean;
}

export type RepositorySignalState =
  | { status: "live" | "recorded" }
  | { status: "unavailable"; reason: string; fix: string };

function stateOf(signal: { status: "live" } | { status: "unavailable"; issue: SignalIssue } | undefined): RepositorySignalState {
  if (!signal) return { status: "recorded" };
  return signal.status === "live" ? { status: "live" } : { status: "unavailable", reason: signal.issue.reason, fix: signal.issue.fix };
}

export type ListBody =
  | { ok: true; data: { generatedAt: string; repositories: RepositoryListRow[]; summary: { total: number; byProvider: Record<string, number>; weakProtection: number } } }
  | { ok: false; error: string; hint?: string; correlationId?: string };

export interface ResponderResult { status: number; body: ListBody }

/* ──────────────────────────────────────────────────────────────────
   Public surface.
   ────────────────────────────────────────────────────────────── */

export async function buildRepositoryListResponse(
  repo: RepositoryListRepo,
  organizationId: string,
  opts: { now?: Date; correlationId?: string; live?: (row: RepositoryRow) => Promise<RepositorySignals | null> } = {},
): Promise<ResponderResult> {
  try {
    const now = opts.now ?? new Date();
    const rows = await repo.repository.findMany({
      where: { organizationId },
      orderBy: { remoteName: "asc" },
    });
    const enriched: RepositoryListRow[] = await Promise.all(rows.map(async (r) => {
      const [openPrCount, recentTagCount, lastRun, live] = await Promise.all([
        repo.pullRequestRecord.count({ where: { organizationId, repositoryId: r.id, state: "open" } }),
        repo.releaseTagRecord.count({ where: { organizationId, repositoryId: r.id } }),
        repo.workflowRunRecord.findFirst({
          where: { organizationId, repositoryId: r.id },
          orderBy: [
            { startedAt: { sort: "desc", nulls: "last" } },
            { lastSyncedAt: "desc" },
            { id: "asc" },
          ],
        }),
        opts.live ? opts.live(r).catch(() => null) : Promise.resolve(null),
      ]);
      const liveWorkflow = live?.workflow.status === "live" ? live.workflow.value : null;
      const livePrs = live?.pullRequests.status === "live" ? live.pullRequests.value : null;
      const liveProtection = live?.protection.status === "live" ? live.protection.value : null;
      const recordedWorkflow = lastRun
        ? {
            name: lastRun.workflowName,
            state: lastRun.status as "queued" | "in_progress" | "completed",
            conclusion: lastRun.conclusion,
            startedAtIso: lastRun.startedAt ? lastRun.startedAt.toISOString() : null,
            commitSha: lastRun.commitSha && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(lastRun.commitSha) ? lastRun.commitSha : null,
            syncedAtIso: lastRun.lastSyncedAt?.toISOString() ?? null,
          }
        : null;
      return {
        id: r.id,
        provider: r.provider,
        displayName: `${r.remoteOwner}/${r.remoteName}`,
        remoteUrl: r.remoteUrl,
        defaultBranch: r.defaultBranch,
        protectionStrength: liveProtection ? classifyLiveProtection(liveProtection) : classifyProtection(r),
        flavorBadge: r.repoFlavor,
        openPrCount: livePrs ? livePrs.open : openPrCount,
        recentTagCount,
        lastWorkflow: liveWorkflow
          ? liveWorkflow.latest && { ...liveWorkflow.latest, syncedAtIso: now.toISOString() }
          : recordedWorkflow,
        signals: {
          workflow: stateOf(live?.workflow),
          pullRequests: stateOf(live?.pullRequests),
          protection: stateOf(live?.protection),
        },
        totalWorkflowRuns: liveWorkflow ? liveWorkflow.totalRuns : null,
        openPrCountCapped: livePrs?.capped ?? false,
      };
    }));
    const byProvider: Record<string, number> = {};
    let weakProtection = 0;
    for (const r of enriched) {
      byProvider[r.provider] = (byProvider[r.provider] ?? 0) + 1;
      if (r.protectionStrength !== "strong") weakProtection += 1;
    }
    return {
      status: 200,
      body: {
        ok: true,
        data: {
          generatedAt: now.toISOString(),
          repositories: enriched,
          summary: { total: enriched.length, byProvider, weakProtection },
        },
      },
    };
  } catch (err) {
    if (isMissingTable(err)) {
      return {
        status: 503,
        body: { ok: false, error: "migration_pending", hint: "Phase A migration not applied yet." },
      };
    }
    return {
      status: 500,
      body: { ok: false, error: "internal_error", ...(opts.correlationId ? { correlationId: opts.correlationId } : {}) },
    };
  }
}

export function classifyProtection(r: RepositoryRow): "strong" | "weak" | "none" {
  if (r.protectedBranches.length === 0) return "none";
  if (r.codeownersPresent && r.prTemplatePresent) return "strong";
  return "weak";
}
