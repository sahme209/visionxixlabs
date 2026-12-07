/**
 * The public "Start free" journey on /start: what a new customer does, in order, from a social
 * post to their first governed deploy. The set-up step reuses the in-product first-deploy step
 * times, so the page and the checklist inside the app quote the same numbers.
 * Pure. Times are rough estimates for a person who already has a GitHub repository with a
 * workflow; they are never presented as a guarantee.
 */
import { FIRST_DEPLOY_STEP_MINUTES } from "@/lib/onboarding/firstDeploySteps";

export interface StartJourneyStep { id: "install" | "account" | "setup" | "approve"; title: string; detail: string; minutes: number | null; href: string; action: string }

const setupMinutes = Object.values(FIRST_DEPLOY_STEP_MINUTES).reduce((sum, m) => sum + m, 0);

export const START_JOURNEY: readonly StartJourneyStep[] = [
  { id: "install", title: "Install V19", detail: "Signed installers for macOS, Windows (also in the Microsoft Store) and Linux. Your IT team can roll it out with MDM, winget or a silent MSI.", minutes: 2, href: "/download", action: "Download V19" },
  { id: "account", title: "Create your account in the app", detail: "Choose Create account. It opens your browser to sign up with your work email, Google or GitHub, then brings you straight back, already signed in. Creating the account from the app ties your first sign-in to your own device.", minutes: 1, href: "/docs/getting-started", action: "Read the getting started guide" },
  { id: "setup", title: "Get set up", detail: "Home shows four steps with a progress bar and one button for the next one: connect GitHub, create Staging and Production, deploy once, and add an approver. Each shows how long it takes.", minutes: setupMinutes, href: "/demo/first-deploy", action: "Try it with sample data first" },
  { id: "approve", title: "Your first production approval", detail: "A teammate approves the exact release in the desktop app. Nobody approves their own production change, and each decision is recorded in the audit log with a receipt. Working alone? You approve your own deploys after a fresh sign-in, marked as self-approved.", minutes: null, href: "/docs/governance-approvals#rules", action: "How approvals work" },
];

/** Minutes from download to the first deploy (the approval waits on a teammate, so it is not counted). */
export const START_MINUTES_TO_FIRST_DEPLOY = START_JOURNEY.reduce((sum, s) => sum + (s.minutes ?? 0), 0);
