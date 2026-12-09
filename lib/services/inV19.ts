/**
 * "In V19" — which V19 services one repository already uses, in one line per service.
 *
 * Pure: no I/O. The server reads the facts (lib/services/inV19Server.ts); this file decides what each line
 * says. Rules:
 *  - A fact that could not be read is "not known", never "off" and never zero.
 *  - A service the repository does not use says so plainly with the free first step beside it. It never
 *    names a price and never says the repository is at risk because of it: the repository works without it.
 *  - Change tickets are not a service you "set up" per repository, so they only show when some are open.
 */

export const IN_V19_SERVICES = ["hosting", "runner", "watch", "secrets", "tickets"] as const;
export type InV19Service = (typeof IN_V19_SERVICES)[number];
export type InV19State = "on" | "off" | "unknown";

export interface InV19Facts {
  repository: string;
  /** V19 Hosting apps built from this repository. */
  hostingApps?: Array<{ id: string; name: string }>;
  /** V19 Runner jobs for this repository in the window, newest first is not required. */
  runnerJobs?: Array<{ status: string; finishedAt: Date | null; createdAt: Date }>;
  /** V19 Watch services that check this repository's deploys. */
  watchServices?: Array<{ id: string; name: string }>;
  /** Distinct V19 Secrets names read by this repository's workloads (tests, hosting apps) in the window. */
  secretNames?: string[];
  /** V19 change tickets naming this repository that are still waiting or approved. */
  openTickets?: number;
}

export interface InV19Item {
  service: InV19Service;
  label: string;
  state: InV19State;
  line: string;
  href: string;
  /** The free first step when the service is off; null when on or not known. */
  action: string | null;
}

export interface InV19Strip {
  repository: string;
  items: InV19Item[];
  /** Setup services (tickets excluded) that are on, and how many were readable. */
  using: number;
  known: number;
  summary: string;
}

const LABEL: Record<InV19Service, string> = { hosting: "Hosting", runner: "Runner", watch: "Watch", secrets: "Secrets", tickets: "Change tickets" };
const SETUP: InV19Service[] = ["hosting", "runner", "watch", "secrets"];

function ago(at: Date, now: Date): string {
  const min = Math.max(0, Math.round((now.getTime() - at.getTime()) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const repoParam = (repo: string) => encodeURIComponent(repo);

function unknown(service: InV19Service): InV19Item {
  return { service, label: LABEL[service], state: "unknown", line: "Not known right now", href: "", action: null };
}

export function hostingItem(f: InV19Facts): InV19Item {
  const apps = f.hostingApps;
  if (apps === undefined) return unknown("hosting");
  if (apps.length === 0) return { service: "hosting", label: LABEL.hosting, state: "off", line: "Not hosted on V19", href: `/control/hosting/new?repo=${repoParam(f.repository)}`, action: "Host it" };
  const href = apps.length === 1 ? `/control/hosting/apps/${encodeURIComponent(apps[0].id)}` : "/control/hosting";
  return { service: "hosting", label: LABEL.hosting, state: "on", line: apps.length === 1 ? `Runs as ${apps[0].name}` : `Runs as ${plural(apps.length, "app")}`, href, action: null };
}

const FINISHED: Record<string, string> = { succeeded: "passed", failed: "failed", timed_out: "timed out", cancelled: "was cancelled" };

export function runnerItem(f: InV19Facts, now: Date): InV19Item {
  const jobs = f.runnerJobs;
  if (jobs === undefined) return unknown("runner");
  if (jobs.length === 0) return { service: "runner", label: LABEL.runner, state: "off", line: "Tests run elsewhere", href: "/control/runners", action: "Run tests on V19" };
  const newest = [...jobs].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const word = FINISHED[newest.status];
  const line = word ? `Latest tests ${word} ${ago(newest.finishedAt ?? newest.createdAt, now)}`
    : newest.status === "running" ? "Tests running now" : "Tests waiting for a runner";
  return { service: "runner", label: LABEL.runner, state: "on", line, href: "/control/runners", action: null };
}

export function watchItem(f: InV19Facts): InV19Item {
  const s = f.watchServices;
  if (s === undefined) return unknown("watch");
  if (s.length === 0) return { service: "watch", label: LABEL.watch, state: "off", line: "Deploys are not watched", href: "/control/watch", action: "Watch it" };
  return { service: "watch", label: LABEL.watch, state: "on", line: s.length === 1 ? `Watched as ${s[0].name}` : `Watched by ${plural(s.length, "check")}`, href: "/control/watch", action: null };
}

export function secretsItem(f: InV19Facts): InV19Item {
  const n = f.secretNames;
  if (n === undefined) return unknown("secrets");
  const count = new Set(n).size;
  if (count === 0) return { service: "secrets", label: LABEL.secrets, state: "off", line: "Reads no V19 secrets", href: "/control/secrets", action: "Keep a secret in V19" };
  return { service: "secrets", label: LABEL.secrets, state: "on", line: `Reads ${plural(count, "secret")}`, href: "/control/secrets", action: null };
}

export function ticketsItem(f: InV19Facts): InV19Item | null {
  if (f.openTickets === undefined) return null;
  if (f.openTickets <= 0) return null;
  return { service: "tickets", label: LABEL.tickets, state: "on", line: `${plural(f.openTickets, "change ticket")} open`, href: "/control/tickets", action: null };
}

export function inV19Strip(f: InV19Facts, now: Date): InV19Strip {
  const items: InV19Item[] = [hostingItem(f), runnerItem(f, now), watchItem(f), secretsItem(f)];
  const t = ticketsItem(f);
  if (t) items.push(t);
  const setup = items.filter((i) => SETUP.includes(i.service));
  const using = setup.filter((i) => i.state === "on").length;
  const known = setup.filter((i) => i.state !== "unknown").length;
  const summary = known === 0 ? "Not known right now"
    : known < SETUP.length ? `Uses ${using} of the ${known} V19 services we could read`
    : using === 0 ? "Uses no V19 services yet" : `Uses ${using} of ${SETUP.length} V19 services`;
  return { repository: f.repository, items, using, known, summary };
}

/** Repositories using the most first, then by name, so the busiest repositories lead. */
export function orderStrips(strips: InV19Strip[]): InV19Strip[] {
  return [...strips].sort((a, b) => b.using - a.using || a.repository.localeCompare(b.repository));
}
