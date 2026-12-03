/**
 * Automatic activation nudges (pure; no I/O).
 *
 * A workspace that stalls before its first deployment gets one friendly email per stalled step:
 *  - "no_repository": the workspace is 3 to 21 days old and has no repository connected.
 *  - "no_deployment": its first repository was connected 4 to 30 days ago and nothing has been deployed.
 * Each kind is sent at most once per workspace, to its owners, and recorded as an AuditLog row
 * (`activation_nudge_sent`, metadata { organizationId, kind, recipients }). A run sends at most
 * ACTIVATION_NUDGE_LIMIT emails so a backlog is worked off over a few days, never in one burst.
 */
export const ACTIVATION_NUDGE_ACTION = "activation_nudge_sent";
export const ACTIVATION_NUDGE_LIMIT = 50;
export type ActivationNudgeKind = "no_repository" | "no_deployment";

const DAY = 86_400_000;
/** The window, in whole days since the step started, in which each reminder is sent. */
export const ACTIVATION_WINDOW: Record<ActivationNudgeKind, { from: number; to: number }> = {
  no_repository: { from: 3, to: 21 },
  no_deployment: { from: 4, to: 30 },
};

export interface WorkspaceProgress { organizationId: string; createdAt: Date; firstRepoAt: Date | null; firstDeployAt: Date | null }
export interface PlannedActivationNudge { organizationId: string; kind: ActivationNudgeKind; subject: string; body: string }

/** The step a workspace is stalled on and the date that step started; null once it has deployed. */
export function stalledStep(w: WorkspaceProgress): { kind: ActivationNudgeKind; since: Date } | null {
  if (w.firstDeployAt) return null;
  if (!w.firstRepoAt) return { kind: "no_repository", since: w.createdAt };
  return { kind: "no_deployment", since: w.firstRepoAt };
}

/** Where a stalled workspace sits relative to its reminder window, in whole days since the step started. */
export function reminderTiming(kind: ActivationNudgeKind, since: Date, now: Date): "too_early" | "due" | "past" {
  const days = Math.floor((now.getTime() - since.getTime()) / DAY);
  const w = ACTIVATION_WINDOW[kind];
  return days < w.from ? "too_early" : days > w.to ? "past" : "due";
}

export const nudgeKey = (organizationId: string, kind: ActivationNudgeKind) => `${organizationId}:${kind}`;

const MESSAGES: Record<ActivationNudgeKind, { subject: string; body: string }> = {
  no_repository: {
    subject: "Connect a repository to your V19 workspace",
    body: "Your V19 workspace is set up, but no repository is connected yet. Connecting one takes a couple of minutes: sign in at https://visionxixlabs.com/control and follow the setup steps to connect GitHub, GitLab or Azure DevOps.\n\nOnce a repository is connected, V19 can check and run your first governed deployment.\n\nIf something stopped you, reply to this email and say where.",
  },
  no_deployment: {
    subject: "Run your first deployment with V19",
    body: "You connected a repository to V19 but haven't run a deployment yet. The setup steps at https://visionxixlabs.com/control walk you through your first governed deployment, including who approves it before it goes out.\n\nIf you hit a problem, reply to this email and say what happened.",
  },
};

export function planActivationNudges(rows: readonly WorkspaceProgress[], alreadySent: ReadonlySet<string>, now: Date, limit = ACTIVATION_NUDGE_LIMIT): PlannedActivationNudge[] {
  const out: PlannedActivationNudge[] = [];
  // Oldest stalls first, so the people closest to the end of their window are reached first.
  const due = rows
    .map((w) => ({ w, s: stalledStep(w) }))
    .filter((x): x is { w: WorkspaceProgress; s: { kind: ActivationNudgeKind; since: Date } } => x.s !== null)
    .filter(({ w, s }) => !alreadySent.has(nudgeKey(w.organizationId, s.kind)) && reminderTiming(s.kind, s.since, now) === "due")
    .sort((a, b) => a.s.since.getTime() - b.s.since.getTime() || a.w.organizationId.localeCompare(b.w.organizationId));
  for (const { w, s } of due) {
    if (out.length >= limit) break;
    out.push({ organizationId: w.organizationId, kind: s.kind, ...MESSAGES[s.kind] });
  }
  return out;
}
