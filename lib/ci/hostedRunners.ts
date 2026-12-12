/**
 * V19-hosted runners. Pure.
 *
 * The owner's direction (2026-12-07): a customer switches test runs on with one click. They create
 * no server and set nothing up; V19 starts a machine when a commit needs testing and removes it
 * when the work is done. The customer sees what a run will cost before it runs, pays by the second
 * for the time their tests ran, never pays for a run V19's machine failed to finish, and sets a
 * monthly limit that is never passed.
 *
 * Every number here comes from our own measured runs on AWS (docs/product/hosted-runners.md).
 * The prices are a PROPOSAL until the owner approves them; nothing is offered or charged until
 * V19_HOSTED_RUNNERS=on (on top of V19_PAID_ADDONS=on). This file starts no machine and moves no
 * money: it only decides.
 */
import { subprocessorInUse } from "@/lib/trust/documentLibrary";
import { AWS_SUBPROCESSOR } from "@/lib/trust/trustCenter";
import { CI_MAX_TIMEOUT_MINUTES, formatDuration, type CiJobStatus } from "./ciKernel";

export type HostedSpeed = "standard" | "fast";

export interface HostedSpeedDef {
  speed: HostedSpeed;
  label: string;
  cpus: number;
  memoryGb: number;
  /** AWS machine V19 starts for this speed. */
  instanceType: string;
  /** What the customer pays for one hour of test time, in cents. Charged by the second. */
  centsPerHour: number;
  /** V19's own cost for one hour the machine exists: on-demand price plus disk and public address. */
  awsCentsPerHour: number;
}

/** Disk (30 GB gp3) and public IPv4 for one hour, in cents: $0.0033 + $0.005. */
const EXTRAS_CENTS_PER_HOUR = 0.83;

/**
 * Only sizes we have measured ourselves are offered. On-demand us-east-2, December 2026:
 * m6g.xlarge $0.154/h, m6g.2xlarge $0.308/h. Our own suite: about 12m 30s on 4 CPUs, 7m 41s on 8.
 */
export const HOSTED_SPEEDS: readonly HostedSpeedDef[] = [
  { speed: "standard", label: "Standard", cpus: 4, memoryGb: 16, instanceType: "m6g.xlarge", centsPerHour: 36, awsCentsPerHour: 15.4 + EXTRAS_CENTS_PER_HOUR },
  { speed: "fast", label: "Fast", cpus: 8, memoryGb: 32, instanceType: "m6g.2xlarge", centsPerHour: 72, awsCentsPerHour: 30.8 + EXTRAS_CENTS_PER_HOUR },
];

export const HOSTED_RUNNERS = {
  /** A run is never charged less than this, so a few-second run still covers starting the machine. */
  minimumChargeCents: 2,
  /** A machine with nothing to do is removed after this long. Short, because idle time is V19's cost. */
  idleSeconds: 120,
  /** No machine lives longer than this, whatever happens. */
  maxMachineMinutes: 90,
  /** Measured: a new machine takes about a minute before the first step starts. Never charged. */
  typicalBootSeconds: 70,
  /** The monthly limit a workspace starts with, and the range it can choose from. */
  defaultMonthlyLimitCents: 2_000,
  minMonthlyLimitCents: 500,
  maxMonthlyLimitCents: 500_000,
  /** How many past runs the estimate looks at. */
  estimateRuns: 10,
} as const;

/** Memory the test container may use on each speed: what the machine has, minus room for the system (measured on our own runner). */
export const HOSTED_CI_MEMORY_MB: Record<HostedSpeed, number> = { standard: 14_336, fast: 30_000 };

export const isHostedSpeed = (v: unknown): v is HostedSpeed => v === "standard" || v === "fast";
export const hostedSpeed = (speed: HostedSpeed): HostedSpeedDef => HOSTED_SPEEDS.find((s) => s.speed === speed)!;

/** Offered only when paid add-ons are on, this add-on's price was approved, and the AWS notice period is over. */
export function hostedRunnersLive(env: Record<string, string | undefined> = process.env, now: Date = new Date()): boolean {
  return env.V19_PAID_ADDONS === "on" && env.V19_HOSTED_RUNNERS === "on" && subprocessorInUse(AWS_SUBPROCESSOR, now);
}

/** "$1.20", "9¢". Whole cents only. */
export function moneyLabel(cents: number): string {
  const c = Math.max(0, Math.round(cents));
  return c < 100 ? `${c}¢` : `$${(c / 100).toFixed(2)}`;
}

/** "1.2¢ a minute": the rate as a person compares it. */
export function rateLabel(def: HostedSpeedDef): string {
  const perMinute = def.centsPerHour / 60;
  return `${Number.isInteger(perMinute) ? perMinute : perMinute.toFixed(1)}¢ a minute`;
}

/** What a run of this many seconds costs: by the second, rounded up to a whole cent, never under the minimum. */
export function chargeForSeconds(def: HostedSpeedDef, seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return HOSTED_RUNNERS.minimumChargeCents;
  return Math.max(HOSTED_RUNNERS.minimumChargeCents, Math.ceil((Math.ceil(seconds) * def.centsPerHour) / 3600));
}

export type ChargeReason =
  | "tests_finished"        // passed or failed: the tests gave an answer
  | "time_limit"            // the repository's own time limit stopped a step
  | "stopped_early"         // a person cancelled it, or a newer commit replaced it: charged for the time used
  | "v19_machine_failed"    // the machine stopped reporting: V19's fault, free
  | "never_started"         // nothing ran
  | "not_finished";         // still waiting or running

export interface RunCharge { cents: number; seconds: number; reason: ChargeReason; sentence: string }

/**
 * What one finished run costs. The rule a customer can repeat from memory: you pay for the seconds
 * your tests ran, and nothing when V19's machine let you down.
 */
export function chargeForRun(def: HostedSpeedDef, job: { status: CiJobStatus | string; reason: string | null; durationMs: number | null; claimedAt: Date | string | null }): RunCharge {
  const free = (reason: ChargeReason, sentence: string): RunCharge => ({ cents: 0, seconds: 0, reason, sentence });
  if (job.status === "queued" || job.status === "running") return free("not_finished", "Charged when the run ends.");
  if (!job.claimedAt) return free("never_started", "Not charged: the run never started.");
  if (job.status === "timed_out" && job.reason === "runner_stopped_reporting") return free("v19_machine_failed", "Not charged: V19's machine stopped before the run finished.");
  const seconds = Math.max(0, Math.ceil((job.durationMs ?? 0) / 1000));
  if (seconds === 0) return free("never_started", "Not charged: no step ran.");
  const cents = chargeForSeconds(def, seconds);
  const time = formatDuration(seconds * 1000);
  if (job.status === "succeeded" || job.status === "failed") return { cents, seconds, reason: "tests_finished", sentence: `${moneyLabel(cents)} for ${time} of tests.` };
  if (job.status === "timed_out") return { cents, seconds, reason: "time_limit", sentence: `${moneyLabel(cents)} for ${time}: a step reached the repository's time limit.` };
  return { cents, seconds, reason: "stopped_early", sentence: `${moneyLabel(cents)} for the ${time} it ran before it was stopped.` };
}

/** The most a run of this pipeline can cost: every step running to its time limit. */
export function mostARunCanCost(def: HostedSpeedDef, pipeline: { steps: ReadonlyArray<{ timeoutMinutes: number }> }): number {
  const minutes = Math.min(CI_MAX_TIMEOUT_MINUTES * Math.max(1, pipeline.steps.length), pipeline.steps.reduce((sum, s) => sum + (Number.isFinite(s.timeoutMinutes) && s.timeoutMinutes > 0 ? s.timeoutMinutes : CI_MAX_TIMEOUT_MINUTES), 0));
  return chargeForSeconds(def, Math.max(1, minutes) * 60);
}

export interface RunEstimate {
  /** Null when this repository has no finished run at this speed yet: V19 then shows the rate and the most it can cost, never a guess. */
  usualCents: number | null;
  usualSeconds: number | null;
  mostCents: number;
  basedOnRuns: number;
  sentence: string;
}

const median = (values: number[]) => { const s = [...values].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

/**
 * The price shown before a run starts. "Usually" is the median of this repository's own recent
 * finished runs at the same speed; with no such runs there is no usual price, only the rate and the ceiling.
 */
export function estimateRun(def: HostedSpeedDef, pipeline: { steps: ReadonlyArray<{ timeoutMinutes: number }> }, pastRunSeconds: readonly number[]): RunEstimate {
  const mostCents = mostARunCanCost(def, pipeline);
  const past = pastRunSeconds.filter((s) => Number.isFinite(s) && s > 0).slice(0, HOSTED_RUNNERS.estimateRuns);
  if (past.length === 0) {
    return { usualCents: null, usualSeconds: null, mostCents, basedOnRuns: 0, sentence: `${rateLabel(def)} while your tests run. This run can cost at most ${moneyLabel(mostCents)}.` };
  }
  const usualSeconds = median(past);
  const usualCents = Math.min(mostCents, chargeForSeconds(def, usualSeconds));
  return {
    usualCents, usualSeconds, mostCents, basedOnRuns: past.length,
    sentence: `About ${moneyLabel(usualCents)}: your last ${past.length === 1 ? "run" : `${past.length} runs`} here took about ${formatDuration(usualSeconds * 1000)}. At most ${moneyLabel(mostCents)}.`,
  };
}

/** A monthly limit a workspace may choose. */
export function validMonthlyLimit(cents: unknown): cents is number {
  return typeof cents === "number" && Number.isSafeInteger(cents) && cents >= HOSTED_RUNNERS.minMonthlyLimitCents && cents <= HOSTED_RUNNERS.maxMonthlyLimitCents;
}

export type AdmitRefusal = "hosted_runners_off" | "monthly_limit_reached" | "balance_too_low" | "billing_not_connected" | "workspace_budget_reached" | "invoice_overdue";
export type AdmitResult = { ok: true; holdCents: number } | { ok: false; refusal: AdmitRefusal; sentence: string; fix: string };

/**
 * Whether a run may start. The hold is the most the run can cost, so the monthly limit and the
 * prepaid balance are never passed, even when several runs go at once. Held money a run doesn't
 * use is released the moment it ends.
 */
export function admitRun(input: { enabled: boolean; monthlyLimitCents: number; spentThisMonthCents: number; heldCents: number; balanceCents: number | null | "checked_by_hold"; mostCents: number }): AdmitResult {
  if (!input.enabled) return { ok: false, refusal: "hosted_runners_off", sentence: "V19-hosted runners are off for this workspace.", fix: "Switch them on in Runners." };
  const committed = Math.max(0, input.spentThisMonthCents) + Math.max(0, input.heldCents);
  if (committed + input.mostCents > input.monthlyLimitCents) {
    return {
      ok: false, refusal: "monthly_limit_reached",
      sentence: `This month's limit is ${moneyLabel(input.monthlyLimitCents)} and ${moneyLabel(committed)} is used or held. This run could cost up to ${moneyLabel(input.mostCents)}.`,
      fix: "Raise the monthly limit, or wait for next month.",
    };
  }
  // Never run on a balance V19 can't read: nothing starts that might not be paid for.
  if (input.balanceCents === null) return { ok: false, refusal: "billing_not_connected", sentence: "V19 can't read this workspace's balance right now, so the run waits.", fix: "Try again in a few minutes." };
  // The balance itself is checked when the hold is taken from it (holdRefusal says why it wasn't).
  if (input.balanceCents === "checked_by_hold") return { ok: true, holdCents: input.mostCents };
  if (Math.max(0, input.balanceCents) - Math.max(0, input.heldCents) < input.mostCents) {
    return { ok: false, refusal: "balance_too_low", sentence: `This run could cost up to ${moneyLabel(input.mostCents)} and the workspace balance doesn't cover it.`, fix: "Add credit." };
  }
  return { ok: true, holdCents: input.mostCents };
}

/** Why the workspace's balance refused a run's hold, in the words a person acts on. */
export type HoldError = "ai_credit_pool_exhausted" | "ai_workspace_budget_exceeded" | "ai_credit_invoice_overdue" | "ai_credit_reservation_unavailable" | "idempotency_key_conflict";
export function holdRefusal(error: HoldError, mostCents: number): { ok: false; refusal: AdmitRefusal; sentence: string; fix: string } {
  if (error === "ai_credit_pool_exhausted") return { ok: false, refusal: "balance_too_low", sentence: `This run could cost up to ${moneyLabel(mostCents)} and the workspace balance doesn't cover it.`, fix: "Add credit, or run it on your own server for free." };
  if (error === "ai_workspace_budget_exceeded") return { ok: false, refusal: "workspace_budget_reached", sentence: "The workspace's monthly spending limit is reached.", fix: "An owner can raise it in Usage & billing." };
  if (error === "ai_credit_invoice_overdue") return { ok: false, refusal: "invoice_overdue", sentence: "An invoice for credit is past due, so nothing new is charged to the balance.", fix: "Pay the invoice in Usage & billing." };
  return { ok: false, refusal: "billing_not_connected", sentence: "V19 can't read this workspace's balance right now, so the run waits.", fix: "Try again in a few minutes." };
}

/** V19's own machine cost for a run's seconds, in whole cents (recorded beside the charge, never shown as the price). */
export function awsCostCents(def: HostedSpeedDef, seconds: number): number {
  return Math.max(0, Math.ceil((Math.max(0, seconds) * def.awsCentsPerHour) / 3600));
}

/** How much of the monthly limit is used, for the bar on the page. Tone turns red only when runs are being refused. */
export function limitMeter(spentCents: number, heldCents: number, limitCents: number): { usedPercent: number; heldPercent: number; leftCents: number; tone: "blue" | "red"; label: string } {
  const spent = Math.max(0, spentCents), held = Math.max(0, heldCents), limit = Math.max(1, limitCents);
  const usedPercent = Math.min(100, Math.round((spent / limit) * 100));
  const heldPercent = Math.min(100 - usedPercent, Math.round((held / limit) * 100));
  const leftCents = Math.max(0, limit - spent - held);
  return { usedPercent, heldPercent, leftCents, tone: leftCents === 0 ? "red" : "blue", label: `${moneyLabel(spent)} of ${moneyLabel(limit)} used this month` };
}

export type MachineStep = "start" | "keep" | "remove";

/**
 * What V19 does with one workspace's machine right now. One machine belongs to one workspace and
 * is never shared with another. It starts only when a run is admitted and waiting, and goes as soon
 * as it has had nothing to do for idleSeconds.
 */
export function machineStep(input: { machineExists: boolean; machineAgeSeconds: number; waitingRuns: number; runningRuns: number; idleSeconds: number }): MachineStep {
  if (!input.machineExists) return input.waitingRuns > 0 ? "start" : "keep";
  if (input.runningRuns > 0) return "keep"; // never pull a machine from under a run; the run's own time limits end it
  if (input.machineAgeSeconds >= HOSTED_RUNNERS.maxMachineMinutes * 60) return "remove";
  if (input.waitingRuns > 0) return "keep";
  return input.idleSeconds >= HOSTED_RUNNERS.idleSeconds ? "remove" : "keep";
}

/**
 * V19's own position on one machine's life: what the runs on it brought in against what the
 * machine cost for every second it existed (boot and idle included). Used by the price tests and
 * the owner's back office, never shown to a customer.
 */
export function machineMargin(def: HostedSpeedDef, chargedCents: number, machineAliveSeconds: number): { costCents: number; marginCents: number } {
  const costCents = (Math.max(0, machineAliveSeconds) * def.awsCentsPerHour) / 3600;
  return { costCents: Math.round(costCents * 100) / 100, marginCents: Math.round((chargedCents - costCents) * 100) / 100 };
}

/**
 * The boot script of a hosted machine: the same install command a customer runs on their own
 * server, with --runner-only (no web server, no open ports). The one-time token is the only secret
 * in it and works once, for one hour. Whatever happens, the machine switches itself off after
 * maxMachineMinutes; V19 starts it with "terminate on shutdown", so a lost machine cannot keep
 * costing money.
 */
export function hostedBootScript(installCommand: string): string {
  if (!/^curl -fsSL https:\/\/[^\s]+ \| sudo bash -s -- --token v19he_[A-Za-z0-9_-]{32} --agent-sha256 [0-9a-f]{64}( --url https:\/\/[A-Za-z0-9.:-]+)?$/.test(installCommand)) throw new Error("install_command_unexpected");
  return [
    "#!/bin/bash",
    `shutdown -h +${HOSTED_RUNNERS.maxMachineMinutes}`,
    "set -euo pipefail",
    "# V19-hosted runner: installs the agent for test jobs only, with a one-time token; nothing else runs here.",
    `${installCommand.replace(" | sudo bash ", " | bash ")} --runner-only || shutdown -h now`,
    "",
  ].join("\n");
}

/** AWS idempotency: one launch per workspace and generation, so a retried cron never starts two machines. */
export const hostedLaunchToken = (organizationId: string, generation: number) => `v19hr-${organizationId}-${generation}`.slice(0, 64);

/**
 * What a run is actually charged when it ends. Never more than its hold, and never more than the
 * monthly limit has left: a run the machine took before V19 admitted it (it can happen in the minute
 * between a push and the next check) is charged only from what is left, and V19 carries the rest.
 */
export function settledCents(charge: RunCharge, holdCents: number | null, limitLeftCents: number): number {
  const cap = Math.max(0, limitLeftCents) + Math.max(0, holdCents ?? 0);
  return Math.max(0, Math.min(charge.cents, holdCents ?? charge.cents, cap));
}

/** The name of the server row a workspace's hosted machine enrolls as. One per workspace. */
export const HOSTED_SERVER_NAME = "v19-hosted-runner";

/**
 * The button on a run that waits for a runner: the price in the customer's unit, on the button.
 * "About" only when this repository has finished runs at this speed; otherwise the ceiling, never a guess.
 */
export function startOfferLabel(estimate: Pick<RunEstimate, "usualCents" | "mostCents">): string {
  return estimate.usualCents !== null
    ? `Start on V19's machine, about ${moneyLabel(estimate.usualCents)}`
    : `Start on V19's machine, at most ${moneyLabel(estimate.mostCents)}`;
}
