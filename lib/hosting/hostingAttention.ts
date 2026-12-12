/**
 * "Needs you" for V19 Hosting: from the Hosting overview, the few things a person should act on, most urgent first,
 * each with the one action that moves it forward. Pure: no I/O, no clock (the caller passes `now`).
 *
 * Levels, in order:
 *   now   something is broken for users or about to be: a firing alert, a server with apps on it that stopped
 *         checking in, a failed production deploy, a full disk
 *   you   waiting on a person: a gradual rollout moved by hand, a server whose install command hasn't been run
 *   soon  worth a look: a failed deploy outside production, a high error rate with no alert rule, a filling disk
 *
 * A timed gradual rollout is not listed: it moves on its own and rolls back on its own.
 */
import { biggestUses, parseStorage, storageTotals } from "@/lib/hosting/hostingStorage";

function diskUsesLine(raw: unknown): string {
  const st = parseStorage(raw);
  const uses = st ? biggestUses(storageTotals(st)) : [];
  return uses.length ? `Biggest uses: ${uses.join(", ")}. ` : "";
}

export type AttentionLevel = "now" | "you" | "soon";

export type AttentionAction =
  | { kind: "link"; label: string; href: string }
  | { kind: "canary"; label: string; appId: string; rolloutId: string; step: "advance" | "promote"; percent: number };

export interface AttentionItem {
  key: string;
  level: AttentionLevel;
  title: string;
  detail: string;
  /** When it started, for "since" wording and ordering (oldest first within a level). */
  since: string | null;
  action: AttentionAction;
}

export interface AttentionServer {
  id: string; name: string; health: string; lastSeenAt: string | Date | null; enrollmentOpen?: boolean;
  load: { diskUsedMb: number; diskTotalMb: number } | null;
  /** The server's facts, whose `storage` (agent 0.26.0+) names what uses the disk. */
  facts?: { storage?: unknown } | null;
}
export interface AttentionEnv {
  targetId: string; environmentName: string; tier: string; serverName: string; serverHealth?: string;
  running: { commitSha: string; at: string | Date } | null;
  last: { id?: string; status: string; commitSha: string; at: string | Date; why?: string | null } | null;
  canary?: { rolloutId?: string; commitSha: string; percent: number; steps?: number[]; step?: number; byHand?: boolean } | null;
  /** Custom domains that need a DNS change from a person (only the app page looks DNS up). */
  domainsNeedingDns?: Array<{ domain: string; headline: string }>;
}
export interface AttentionApp {
  id: string; name: string; environments: AttentionEnv[];
  traffic?: { requests: number; errorRate: number | null } | null;
  firing?: Array<{ id: string; kind: string; summary: string; startedAt: string | Date; environmentName: string }>;
}

const LEVEL_ORDER: AttentionLevel[] = ["now", "you", "soon"];
// Environment tiers as V19 names them, production first.
const TIER_ORDER = ["prod", "preprod", "stage", "uat", "qa", "test", "dev"];
/** Error rate over 24 hours worth a "soon" note when no alert covers it. */
export const ERROR_RATE_NOTE = 0.05;
export const ERROR_RATE_MIN_REQUESTS = 50;
export const DISK_SOON = 0.9;
export const DISK_NOW = 0.97;

const FIRING_TITLE: Record<string, string> = { down: "is down", error_rate: "is returning errors", slow: "is responding slowly" };
const short = (sha: string) => sha.slice(0, 7);
const iso = (v: string | Date | null | undefined) => (v ? new Date(v).toISOString() : null);
const appHref = (appId: string, tab: string, rolloutId?: string) => `/control/hosting/apps/${appId}?tab=${tab}${rolloutId ? `&rollout=${encodeURIComponent(rolloutId)}` : ""}`;

function ago(since: string | Date | null, now: Date): string {
  if (!since) return "";
  const s = Math.max(0, Math.round((now.getTime() - new Date(since).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/** `serverHref` says where a server's action opens (the overview scrolls to its card; an app page opens its Server tab). */
export function attentionItems(input: { servers: AttentionServer[]; apps: AttentionApp[] }, now: Date, opts: { serverHref?: (serverId: string) => string } = {}): AttentionItem[] {
  const serverHref = opts.serverHref ?? ((id: string) => `#server-${id}`);
  const items: Array<AttentionItem & { tier: string }> = [];
  const placedOn = (serverName: string) => input.apps.flatMap((a) => a.environments.filter((e) => e.serverName === serverName).map((e) => `${a.name} ${e.environmentName}`));

  for (const s of input.servers) {
    if (s.health === "revoked") continue;
    const placed = placedOn(s.name);
    if (s.health === "offline") {
      items.push({ key: `server-offline:${s.id}`, level: placed.length ? "now" : "soon", tier: "prod", since: iso(s.lastSeenAt),
        title: `${s.name} stopped checking in`,
        detail: placed.length ? `${placed.slice(0, 3).join(", ")}${placed.length > 3 ? ` and ${placed.length - 3} more` : ""} run there. Last heard from ${ago(s.lastSeenAt, now)}.` : `Nothing is placed on it. Last heard from ${ago(s.lastSeenAt, now)}.`,
        action: { kind: "link", label: "See the server", href: serverHref(s.id) } });
    } else if (s.health === "waiting_for_agent") {
      items.push({ key: `server-waiting:${s.id}`, level: "you", tier: "dev", since: null,
        title: `${s.name} is waiting for its install command`,
        detail: s.enrollmentOpen ? "Run the command once on the server; it connects within a minute." : "The install command expired. Get a new one and run it on the server.",
        action: { kind: "link", label: s.enrollmentOpen ? "See the command" : "Get a new command", href: serverHref(s.id) } });
    }
    if (s.load && s.load.diskTotalMb > 0) {
      const used = s.load.diskUsedMb / s.load.diskTotalMb;
      if (used >= DISK_SOON) items.push({ key: `disk:${s.id}`, level: used >= DISK_NOW ? "now" : "soon", tier: "prod", since: null,
        title: `${s.name}'s disk is ${Math.round(used * 100)}% full`,
        detail: `${diskUsesLine(s.facts?.storage)}New builds and database backups need space. Old images are cleaned on each deploy; remove unused apps or add disk.`,
        action: { kind: "link", label: "See the server", href: serverHref(s.id) } });
    }
  }

  for (const app of input.apps) {
    const firingKinds = new Set<string>();
    for (const f of app.firing ?? []) {
      firingKinds.add(f.kind);
      items.push({ key: `alert:${f.id}`, level: "now", tier: app.environments.find((e) => e.environmentName === f.environmentName)?.tier ?? "prod", since: iso(f.startedAt),
        title: `${app.name} ${f.environmentName} ${FIRING_TITLE[f.kind] ?? "has an open alert"}`,
        detail: `${f.summary} Since ${ago(f.startedAt, now)}.`,
        action: { kind: "link", label: "See what's happening", href: appHref(app.id, "observability") } });
    }
    for (const env of app.environments) {
      if (env.last?.status === "failed") {
        const prod = env.tier === "prod";
        items.push({ key: `failed:${env.targetId}`, level: prod ? "now" : "soon", tier: env.tier, since: iso(env.last.at),
          title: `Deploy of ${short(env.last.commitSha)} to ${app.name} ${env.environmentName} failed`,
          detail: (env.last.why ? `${env.last.why}. ` : "") + (env.running ? `${env.environmentName} still serves ${short(env.running.commitSha)}, so users see no change.` : `Nothing is serving ${env.environmentName} yet.`),
          action: { kind: "link", label: "See why", href: appHref(app.id, "deployments", env.last.id) } });
      }
      const dns = env.domainsNeedingDns ?? [];
      if (dns.length) {
        items.push({ key: `dns:${env.targetId}`, level: "you", tier: env.tier, since: null,
          title: dns.length === 1 ? `${dns[0].domain} needs a DNS change` : `${dns.length} domains on ${app.name} ${env.environmentName} need a DNS change`,
          detail: dns.length === 1 ? `${dns[0].headline}. Visitors can't reach ${app.name} ${env.environmentName} there until it's done.` : `${dns.map((d) => d.domain).slice(0, 3).join(", ")}${dns.length > 3 ? ` and ${dns.length - 3} more` : ""}. The exact records are on the Domains tab.`,
          action: { kind: "link", label: dns.length === 1 ? "See the record to change" : "See the records", href: appHref(app.id, "domains") } });
      }
      const c = env.canary;
      if (c?.byHand && c.rolloutId && c.steps?.length) {
        const nextIndex = (c.step ?? 0) + 1;
        const last = nextIndex >= c.steps.length;
        items.push({ key: `canary:${c.rolloutId}`, level: "you", tier: env.tier, since: null,
          title: `${short(c.commitSha)} is on ${c.percent}% of ${app.name} ${env.environmentName}, waiting for you`,
          detail: (last ? "This is the last step. Send it all traffic when the numbers look right, or roll it back on the Deployments tab." : `Move it to ${c.steps[nextIndex]}% when the numbers look right, or roll it back on the Deployments tab.`)
            + (env.serverHealth === "offline" ? ` ${env.serverName} is offline, so a step takes effect when it checks in again.` : ""),
          action: { kind: "canary", label: last ? "Send all traffic" : `Next step: ${c.steps[nextIndex]}%`, appId: app.id, rolloutId: c.rolloutId, step: last ? "promote" : "advance", percent: last ? 100 : c.steps[nextIndex] } });
      }
    }
    const t = app.traffic;
    if (t && t.errorRate !== null && t.requests >= ERROR_RATE_MIN_REQUESTS && t.errorRate >= ERROR_RATE_NOTE && !firingKinds.has("error_rate")) {
      items.push({ key: `errors:${app.id}`, level: "soon", tier: "prod", since: null,
        title: `${app.name} returned server errors on ${Math.round(t.errorRate * 1000) / 10}% of requests today`,
        detail: `${t.requests} requests in 24 hours. Logs show which paths fail; an alert rule can tell you next time.`,
        action: { kind: "link", label: "See which paths", href: appHref(app.id, "observability") } });
    }
  }

  return items
    .sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level)
      || tierRank(a.tier) - tierRank(b.tier)
      || (a.since && b.since ? a.since.localeCompare(b.since) : a.since ? -1 : b.since ? 1 : 0)
      || a.key.localeCompare(b.key))
    .map((item) => ({ key: item.key, level: item.level, title: item.title, detail: item.detail, since: item.since, action: item.action }));
}

function tierRank(tier: string): number {
  const i = TIER_ORDER.indexOf(tier);
  return i < 0 ? TIER_ORDER.length : i;
}

/** One plain sentence for the top of Hosting. */
export function attentionHeadline(items: AttentionItem[]): string | null {
  if (!items.length) return null;
  const now = items.filter((i) => i.level === "now").length;
  const you = items.filter((i) => i.level === "you").length;
  if (now) return `${now} thing${now === 1 ? " needs" : "s need"} you now${you ? `, ${you} waiting on you` : ""}`;
  if (you) return `${you} thing${you === 1 ? " is" : "s are"} waiting on you`;
  return `${items.length} thing${items.length === 1 ? "" : "s"} worth a look`;
}
