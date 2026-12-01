/**
 * Automatic onboarding nudge. Pure; no I/O.
 *
 * One friendly email to someone who signed up 2 to 14 days ago and still has no workspace,
 * pointing to the next step. Sent once per person and recorded as an AuditLog row
 * (`onboarding_nudge_sent`, metadata { userId, kind: "no_workspace" }).
 */
export const ONBOARDING_NUDGE_ACTION = "onboarding_nudge_sent";
const DAY = 86_400_000;

export interface SignupRow { userId: string; createdAt: Date; hasWorkspace: boolean }
export interface PlannedNudge { userId: string; kind: "no_workspace"; subject: string; body: string }

export function planOnboardingNudges(rows: readonly SignupRow[], alreadyNudged: ReadonlySet<string>, now: Date): PlannedNudge[] {
  return rows
    .filter((r) => !r.hasWorkspace && !alreadyNudged.has(r.userId))
    .filter((r) => { const age = now.getTime() - r.createdAt.getTime(); return age >= 2 * DAY && age <= 14 * DAY; })
    .map((r) => ({
      userId: r.userId,
      kind: "no_workspace" as const,
      subject: "Your next step in V19",
      body: "You created a V19 account but haven't set up a workspace yet. It takes a few minutes: sign in at https://visionxixlabs.com/control and follow the setup steps to connect a repository and run your first governed deployment.\n\nIf you got stuck anywhere, just reply to this email and tell me where.",
    }));
}
