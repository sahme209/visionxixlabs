import "server-only";
import { hasDesktopCapability, type DesktopWorkspaceRole } from "@/lib/desktop/desktopAuthorization";
import { loadSignalConnection } from "@/lib/integrations/signals/signalConnection";
import { JenkinsReadClient, type JenkinsJob } from "@/lib/integrations/jenkins/jenkinsReadClient";
import { CircleCiReadClient } from "@/lib/integrations/circleci/circleCiReadClient";
import { BuildkiteReadClient } from "@/lib/integrations/buildkite/buildkiteReadClient";
import { AzurePipelinesReadClient } from "@/lib/integrations/azurepipelines/azurePipelinesReadClient";
import type { CloudObservationContext } from "./cloudObservation";

/**
 * Agent tool read_ci_jobs: jobs or pipelines and their newest result from every connected CI system (Jenkins,
 * CircleCI, Buildkite, Azure Pipelines), read-only. A provider that is not connected or fails is listed as
 * unavailable and never hides the others.
 * Authority is rechecked before and after the reads. Never starts, retries, aborts or configures anything.
 */
type Result = { ok: true; result: Record<string, unknown> } | { ok: false; error: string };
const roles: readonly DesktopWorkspaceRole[] = ["owner", "admin", "operator", "security_reviewer", "finance_viewer", "read_only"];
const MAX = 20;
export const CI_PROVIDERS = ["jenkins", "circleci", "buildkite", "azure_pipelines"] as const;
type Conn = { settings: Record<string, string>; secret: Record<string, string> };
export const CI_JOB_READERS: Record<(typeof CI_PROVIDERS)[number], (c: Conn) => Promise<JenkinsJob[]>> = {
  jenkins: (c) => new JenkinsReadClient(c.settings.baseUrl, c.settings.user, c.secret.token).listJobs(),
  circleci: (c) => new CircleCiReadClient(c.secret.token, c.settings.project, c.settings.branch).listJobs(),
  buildkite: (c) => new BuildkiteReadClient(c.secret.token, c.settings.org, c.settings.branch ?? null).listJobs(),
  azure_pipelines: (c) => new AzurePipelinesReadClient(c.settings.org, c.settings.project, c.secret.token).listJobs(),
};

async function assertAuthority(context: CloudObservationContext) {
  const { principal, repo } = context;
  const [device, member] = await Promise.all([
    repo.desktopSessionRecord.findUnique({ where: { id: principal.sessionId } }),
    repo.orgMembership.findUnique({ where: { userId_organizationId: { userId: principal.userId, organizationId: principal.organizationId } } }),
  ]);
  if (!device || device.id !== principal.sessionId || device.userId !== principal.userId || device.organizationId !== principal.organizationId || device.revokedAt || device.expiresAt <= new Date()
    || !member?.acceptedAt || !roles.includes(member.role) || !hasDesktopCapability(member.role, "workspace:read")) throw new Error("authority_unavailable");
}

export async function executeCiJobsTool(organizationId: string, args: Record<string, unknown>, context?: CloudObservationContext): Promise<Result> {
  if (!context || context.principal.organizationId !== organizationId) return { ok: false, error: "paired_ci_observation_required" };
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).length > 0) return { ok: false, error: "invalid_ci_jobs_args" };
  try {
    await assertAuthority(context);
    const reads = await Promise.all(CI_PROVIDERS.map(async (provider) => {
      const connection = await loadSignalConnection(organizationId, provider).catch(() => null);
      if (!connection) return { provider, connected: false as const, jobs: [] as JenkinsJob[] };
      const jobs = await CI_JOB_READERS[provider](connection).catch(() => null);
      return jobs === null ? { provider, connected: true as const, failed: true, jobs: [] as JenkinsJob[] } : { provider, connected: true as const, jobs };
    }));
    if (!reads.some((r) => r.connected)) return { ok: false, error: "ci_not_connected" };
    await assertAuthority(context);
    const jobs = reads.flatMap((r) => r.jobs.map((j) => ({ provider: r.provider, ...j })));
    const failing = jobs.filter((j) => j.lastBuild?.result === "FAILURE" || j.lastBuild?.result === "UNSTABLE");
    return { ok: true, result: { kind: "ci_jobs_observation", providers: reads.filter((r) => r.connected && !("failed" in r)).map((r) => r.provider), unavailable: reads.filter((r) => "failed" in r).map((r) => r.provider), authority: "observation_only", observedAt: new Date().toISOString(), coverage: { maximumEntries: MAX }, failingCount: failing.length, jobs: [...failing, ...jobs.filter((j) => !failing.includes(j))].slice(0, MAX), truncated: jobs.length > MAX } };
  } catch {
    return { ok: false, error: "ci_jobs_observation_unavailable" };
  }
}
