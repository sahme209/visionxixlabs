/**
 * V19-run hosting servers ("managed servers"). Pure.
 *
 * The owner decided (2026-12-05) that V19 rents a machine only when a customer pays for it: no
 * standby machines, nothing idle on V19's bill. A customer buys 30 days of a server by card; V19
 * starts an AWS machine with the V19 Hosting agent on it, and the server then shows up in Hosting
 * like any server the customer added themselves. When the paid time runs out the machine keeps
 * running for a short grace period, then stops; a stopped machine is deleted after the hold period
 * unless the customer pays again. Every step is shown to the customer before it happens.
 *
 * Prices are a PROPOSAL until the owner approves them; nothing is offered or sold until
 * V19_MANAGED_SERVERS=on (on top of V19_PAID_ADDONS=on).
 */
import { subprocessorInUse, subprocessorNoticeWait } from "@/lib/trust/documentLibrary";
import { AWS_SUBPROCESSOR } from "@/lib/trust/trustCenter";


export type ManagedServerSize = "small" | "medium" | "large";

export interface ManagedServerSizeDef {
  size: ManagedServerSize;
  sku: string;
  label: string;
  /** What the customer pays for one period. */
  priceCents: number;
  /** AWS instance type V19 starts. */
  instanceType: string;
  vcpus: number;
  memoryGb: number;
  diskGb: number;
  /** V19's own AWS cost for one period at on-demand prices (instance + disk + public IPv4), us-east-1. */
  awsCostCents: number;
}

export const MANAGED_SERVER = {
  /** Days one payment covers. */
  periodDays: 30,
  /** The machine keeps running this long after the paid time ends, so a late payment loses nothing. */
  graceDays: 3,
  /** A stopped machine (and its disk) is kept this long after the paid time ends, then deleted. */
  holdDays: 14,
  /** At most this many V19-run servers per workspace. */
  maxPerWorkspace: 5,
  /** Remind the customer this many days before the paid time ends. */
  reminderDays: 7,
} as const;

// t3a on-demand us-east-1: small $0.0188/h, medium $0.0376/h, large $0.0752/h; gp3 $0.08/GB-month;
// public IPv4 $0.005/h. 30 days = 720 hours.
const cost = (hourly: number, diskGb: number) => Math.round((hourly * 720 + diskGb * 0.08 + 0.005 * 720) * 100);

export const MANAGED_SERVER_SIZES: readonly ManagedServerSizeDef[] = [
  { size: "small", sku: "managed_server_small", label: "Small", priceCents: 2_900, instanceType: "t3a.small", vcpus: 2, memoryGb: 2, diskGb: 30, awsCostCents: cost(0.0188, 30) },
  { size: "medium", sku: "managed_server_medium", label: "Medium", priceCents: 5_900, instanceType: "t3a.medium", vcpus: 2, memoryGb: 4, diskGb: 40, awsCostCents: cost(0.0376, 40) },
  { size: "large", sku: "managed_server_large", label: "Large", priceCents: 11_900, instanceType: "t3a.large", vcpus: 2, memoryGb: 8, diskGb: 60, awsCostCents: cost(0.0752, 60) },
];

export const isManagedServerSize = (v: unknown): v is ManagedServerSize => typeof v === "string" && MANAGED_SERVER_SIZES.some((s) => s.size === v);
export const managedServerSize = (size: ManagedServerSize): ManagedServerSizeDef => MANAGED_SERVER_SIZES.find((s) => s.size === size)!;
export const managedServerSizeForSku = (sku: string): ManagedServerSizeDef | null => MANAGED_SERVER_SIZES.find((s) => s.sku === sku) ?? null;

/** The button text: size, price and period, nothing hidden. */
export const managedServerButton = (s: ManagedServerSizeDef) => `Start ${s.label.toLowerCase()} server, $${s.priceCents / 100} for 30 days`;

/** V19-run servers are offered only when paid add-ons are on AND this add-on's price was approved. */
export function managedServersLive(env: Record<string, string | undefined> = process.env, now: Date = new Date()): boolean {
  return env.V19_PAID_ADDONS === "on" && env.V19_MANAGED_SERVERS === "on" && subprocessorInUse(AWS_SUBPROCESSOR, now);
}

/** Renewing a server a workspace already has: its data is already on AWS, so the notice period doesn't hold it. */
export function managedServersRenewable(env: Record<string, string | undefined> = process.env): boolean {
  return env.V19_PAID_ADDONS === "on" && env.V19_MANAGED_SERVERS === "on";
}

/** Why a new server can't be started yet, when only the subprocessor notice holds it back. */
export function managedServersWaitReason(env: Record<string, string | undefined> = process.env, now: Date = new Date()): string | null {
  return managedServersRenewable(env) && !managedServersLive(env, now) ? subprocessorNoticeWait(AWS_SUBPROCESSOR, "V19-run servers") : null;
}

const DAY = 86_400_000;

export interface PeriodPurchase { id: string; status: string; appliedAt: Date | null; refundedAmountCents: number; createdAt: Date }

/**
 * When the paid time ends. Each paid purchase adds one period, starting where the previous one
 * ended or when it was paid, whichever is later. Refunded purchases add nothing.
 * Null when nothing has been paid.
 */
export function paidUntil(purchases: readonly PeriodPurchase[]): Date | null {
  const paid = purchases
    .filter((p) => p.status === "paid" && p.appliedAt && p.refundedAmountCents === 0)
    .sort((a, b) => a.appliedAt!.getTime() - b.appliedAt!.getTime());
  let end: number | null = null;
  for (const p of paid) {
    const start = Math.max(end ?? 0, p.appliedAt!.getTime());
    end = start + MANAGED_SERVER.periodDays * DAY;
  }
  return end === null ? null : new Date(end);
}

export type ManagedServerPhase =
  | "awaiting_payment" // nothing paid yet
  | "running"          // paid time left
  | "grace"            // paid time ended, still running for a few days
  | "stopped"          // machine stopped, disk kept until the hold ends
  | "deleted"          // machine and disk deleted (or cancelled before any payment)
  | "cancelled";       // the customer cancelled; it runs to the end of the paid time, then stops

export interface ManagedServerFacts {
  paidUntil: Date | null;
  cancelledAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
}

/** Abandoned checkouts are dropped after a day. */
const UNPAID_EXPIRY_MS = DAY;

/** The phase the customer sees. */
export function managedServerPhase(f: ManagedServerFacts, now: Date): ManagedServerPhase {
  if (f.deletedAt) return "deleted";
  if (!f.paidUntil) return now.getTime() - f.createdAt.getTime() > UNPAID_EXPIRY_MS || f.cancelledAt ? "deleted" : "awaiting_payment";
  const end = f.paidUntil.getTime(), t = now.getTime();
  if (t < end) return f.cancelledAt ? "cancelled" : "running";
  // A cancelled server stops when its paid time ends: no grace, the customer asked for it to end.
  if (!f.cancelledAt && t < end + MANAGED_SERVER.graceDays * DAY) return "grace";
  if (t < end + MANAGED_SERVER.holdDays * DAY) return "stopped";
  return "deleted";
}

export type MachineState = "none" | "pending" | "running" | "stopping" | "stopped" | "terminated";

export type MachineAction = "launch" | "start" | "stop" | "terminate" | "none";

/** What the reconciler does with the AWS machine, given the phase and the machine's last known state. */
export function machineAction(phase: ManagedServerPhase, machine: MachineState): MachineAction {
  const wantsRunning = phase === "running" || phase === "grace" || phase === "cancelled";
  if (wantsRunning) {
    if (machine === "none" || machine === "terminated") return "launch";
    if (machine === "stopped") return "start";
    return "none";
  }
  if (phase === "stopped") return machine === "running" || machine === "pending" ? "stop" : "none";
  if (phase === "deleted") return machine === "none" || machine === "terminated" ? "none" : "terminate";
  return "none"; // awaiting_payment: nothing to do
}

export const MANAGED_PHASE_LABEL: Record<ManagedServerPhase, string> = {
  awaiting_payment: "Waiting for payment",
  running: "Running",
  grace: "Paid time ended, still running",
  stopped: "Stopped, renew to keep it",
  deleted: "Deleted",
  cancelled: "Cancelled, runs until paid time ends",
};

/** The dates shown next to a server, so nothing about stopping or deleting is a surprise. */
export function managedServerDates(f: ManagedServerFacts): { paidUntil: Date | null; stopsAt: Date | null; deletedAfter: Date | null } {
  if (!f.paidUntil) return { paidUntil: null, stopsAt: null, deletedAfter: null };
  const end = f.paidUntil.getTime();
  return {
    paidUntil: f.paidUntil,
    stopsAt: new Date(f.cancelledAt ? end : end + MANAGED_SERVER.graceDays * DAY),
    deletedAfter: new Date(end + MANAGED_SERVER.holdDays * DAY),
  };
}

/** True when the reminder email is due: within reminderDays of the end, and not cancelled. */
export function renewalReminderDue(f: ManagedServerFacts, lastReminderFor: Date | null, now: Date): boolean {
  if (!f.paidUntil || f.cancelledAt || f.deletedAt) return false;
  if (lastReminderFor && lastReminderFor.getTime() === f.paidUntil.getTime()) return false;
  const left = f.paidUntil.getTime() - now.getTime();
  return left > 0 && left <= MANAGED_SERVER.reminderDays * DAY;
}

const SERVER_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const validManagedServerName = (name: unknown): name is string => typeof name === "string" && SERVER_NAME_RE.test(name);

/**
 * The boot script for the machine: installs the V19 Hosting agent with a one-time enrollment
 * token, exactly like the command a customer runs on their own server. The token is the only
 * secret in it and works once, for one hour.
 */
export function bootScript(installCommand: string): string {
  if (!/^curl -fsSL https:\/\/[^\s]+ \| sudo bash -s -- --token v19he_[A-Za-z0-9_-]{32} --agent-sha256 [0-9a-f]{64}( --url https:\/\/[A-Za-z0-9.:-]+)?$/.test(installCommand)) throw new Error("install_command_unexpected");
  return ["#!/bin/bash", "set -euo pipefail", "# V19 Hosting: installs the agent with a one-time token; nothing else runs here.", installCommand.replace(" | sudo bash ", " | bash "), ""].join("\n");
}

/** AWS idempotency: one launch per server and generation, so a retried cron never starts two machines. */
export const launchClientToken = (serverId: string, generation: number) => `v19ms-${serverId}-${generation}`.slice(0, 64);

/**
 * The workspace's own reason for a V19-run server, in its facts, said first in the offer (purchase
 * memo rule 1: the work first). Hosted apps with no server to run on are the gap; null when there are
 * none, and the offer keeps its general words.
 */
export function serverGap(waitingApps: readonly string[], ownServers: number): string | null {
  if (waitingApps.length === 0) return null;
  const shown = waitingApps.slice(0, 3);
  const rest = waitingApps.length - shown.length;
  const names = rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0];
  const what = waitingApps.length === 1 ? `Your app ${names} has no server to run on yet.` : `Your apps ${names} have no server to run on yet.`;
  const how = ownServers > 0 ? `${waitingApps.length === 1 ? "Add it" : "Add them"} to one of your servers for free, or let V19 start one.` : "Add any server you rent for free, or let V19 start one with no cloud account of your own.";
  return `${what} ${how}`;
}
