/**
 * V19 Hosting (working name "Homeport"): pure decisions, no I/O.
 *
 * A hosting server runs a small agent that PULLS what should run from V19. V19 never logs in to the
 * server and stores only SHA-256 hashes of the enrollment token and the agent's credential.
 */
import { parseStorage, type ServerStorage } from "@/lib/hosting/hostingStorage";
import { parseBuildStats, type BuildStats } from "@/lib/hosting/hostingBuildCache";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { IMAGE_REPOSITORY_RE, REPOSITORY_RE } from "@/lib/releaseops/serviceTargets";

export const ENROLLMENT_TTL_MS = 60 * 60 * 1000;
export const MAX_SERVERS_PER_WORKSPACE = 25;
export const MAX_LOG_TAIL_CHARS = 8000;
export const MAX_DOMAINS = 5;

export type ServerStatus = "pending" | "active" | "revoked";
export type RolloutStatus = "pending" | "building" | "pulling" | "starting" | "healthy" | "failed" | "superseded" | "removed" | "cancelled";
export const ROLLOUT_STATUSES: readonly RolloutStatus[] = ["pending", "building", "pulling", "starting", "healthy", "failed", "superseded", "removed", "cancelled"];
/** Statuses an agent may report. "pending", "superseded" and "removed" are V19's own. */
export type ReportedStatus = "building" | "pulling" | "starting" | "healthy" | "failed";
const REPORTABLE: readonly ReportedStatus[] = ["building", "pulling", "starting", "healthy", "failed"];
export const TERMINAL: readonly RolloutStatus[] = ["healthy", "failed", "superseded", "removed", "cancelled"];

export function newEnrollmentToken(): string { return `v19he_${randomBytes(24).toString("base64url")}`; }
export function newServerCredential(): string { return `v19hs_${randomBytes(32).toString("base64url")}`; }
export function hashToken(token: string): string { return createHash("sha256").update(token, "utf8").digest("hex"); }
export function tokenShapeOk(token: string, kind: "enrollment" | "server"): boolean {
  return (kind === "enrollment" ? /^v19he_[A-Za-z0-9_-]{32}$/ : /^v19hs_[A-Za-z0-9_-]{43}$/).test(token);
}
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8"); const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export const SERVER_NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const HEALTH_PATH_RE = /^\/[A-Za-z0-9._~\/-]{0,199}$/;

/** A slot name from the repository and environment, e.g. "web-staging". */
export function slotFor(repositoryFullName: string, environmentSlug: string): string {
  const repo = repositoryFullName.split("/")[1] ?? repositoryFullName;
  const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `${clean(repo).slice(0, 30)}-${clean(environmentSlug).slice(0, 16)}`.replace(/^-+|-+$/g, "").slice(0, 48) || "app";
}

export interface HostingTargetInput { repositoryFullName: string; imageRepository: string; port: number; healthPath: string; domains: string[] }
export type HostingTargetError = "repository_invalid" | "image_repository_invalid" | "port_invalid" | "health_path_invalid" | "domain_invalid" | "too_many_domains";

export function validateHostingTarget(raw: Record<string, unknown>): { ok: true; value: HostingTargetInput } | { ok: false; error: HostingTargetError } {
  const repositoryFullName = typeof raw.repositoryFullName === "string" ? raw.repositoryFullName.trim().toLowerCase() : "";
  if (!REPOSITORY_RE.test(repositoryFullName)) return { ok: false, error: "repository_invalid" };
  const imageRepository = typeof raw.imageRepository === "string" ? raw.imageRepository.trim().toLowerCase() : "";
  if (!IMAGE_REPOSITORY_RE.test(imageRepository) || imageRepository.length > 255) return { ok: false, error: "image_repository_invalid" };
  const port = typeof raw.port === "number" ? raw.port : Number(raw.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: "port_invalid" };
  const healthPath = typeof raw.healthPath === "string" && raw.healthPath.trim() ? raw.healthPath.trim() : "/";
  if (!HEALTH_PATH_RE.test(healthPath) || healthPath.includes("..")) return { ok: false, error: "health_path_invalid" };
  const list = Array.isArray(raw.domains) ? raw.domains : typeof raw.domains === "string" ? raw.domains.split(/[\s,]+/) : [];
  const domains = [...new Set(list.map((d) => String(d).trim().toLowerCase()).filter(Boolean))];
  if (domains.length > MAX_DOMAINS) return { ok: false, error: "too_many_domains" };
  if (domains.some((d) => !DOMAIN_RE.test(d))) return { ok: false, error: "domain_invalid" };
  return { ok: true, value: { repositoryFullName, imageRepository, port, healthPath, domains } };
}

/** Server facts the agent reports. Anything else is dropped. */
export interface ServerFacts { architecture?: string; os?: string; dockerVersion?: string; agentVersion?: string; publicIp?: string; memoryMb?: number; diskFreeMb?: number; uptimeSeconds?: number; storage?: ServerStorage }
export function cleanFacts(raw: unknown): ServerFacts {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const text = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : undefined);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e12 ? Math.round(v) : undefined);
  const facts: ServerFacts = {
    architecture: text(r.architecture, /^[a-z0-9_]{1,16}$/),
    os: text(r.os, /^[A-Za-z0-9 ._()\/-]{1,80}$/),
    dockerVersion: text(r.dockerVersion, /^[0-9A-Za-z.+-]{1,32}$/),
    agentVersion: text(r.agentVersion, /^[0-9A-Za-z.+-]{1,32}$/),
    publicIp: text(r.publicIp, /^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]{2,39}$/i),
    memoryMb: num(r.memoryMb), diskFreeMb: num(r.diskFreeMb), uptimeSeconds: num(r.uptimeSeconds),
    storage: parseStorage(r.storage) ?? undefined,
  };
  return Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== undefined)) as ServerFacts;
}

/** Remove secret-looking values and keep the last lines, so logs never carry credentials into V19. */
/** One runtime log line with secret-looking values removed: the log-tail rules plus JSON-style "password": "…" pairs. */
export function redactRuntimeLine(text: string): string {
  const json = String(text).replace(/("[^"\n]{0,80}(secret|token|password|passwd|api[_-]?key|private[_-]?key|credential|authorization|cookie)[^"\n]{0,80}")\s*:\s*"(?:[^"\\\n]|\\.)*"/gi, '$1:"[removed]"');
  return redactLogTail(json.replace(/\n/g, " ")).slice(0, 500);
}

export function redactLogTail(text: string): string {
  const lines = String(text).replace(/\r/g, "").split("\n").slice(-200).map((line) => line
    .replace(/\b(authorization)\b[\s:=]+((bearer|basic|token)\s+)?\S+/gi, "$1 [removed]")
    .replace(/\b(bearer)\s+\S+/gi, "$1 [removed]")
    .replace(/\b([A-Za-z0-9_]*(secret|token|password|passwd|api[_-]?key|private[_-]?key|credential)[A-Za-z0-9_]*)\s*[:=]\s*\S+/gi, "$1=[removed]")
    .replace(/\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis):\/\/[^\s]+/gi, "$1://[removed]")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|v19h[es]_[A-Za-z0-9_-]{20,}|sk_(live|test)_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})/g, "[removed]")
    .slice(0, 500));
  const joined = lines.join("\n");
  return joined.length > MAX_LOG_TAIL_CHARS ? joined.slice(joined.length - MAX_LOG_TAIL_CHARS) : joined;
}

/** `healthPath`: the path v19.json in the commit set, reported when the release starts (Automatic builds only). */
export interface RolloutReport { rolloutId: string; status: ReportedStatus; reason?: string; logTail?: string; builtImageId?: string; buildStats?: BuildStats; healthPath?: string }
export const IMAGE_ID_RE = /^sha256:[0-9a-f]{64}$/;
export function parseAgentReport(raw: unknown): { ok: true; facts: ServerFacts | null; rollouts: RolloutReport[] } | { ok: false; error: "invalid_report" } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "invalid_report" };
  const r = raw as Record<string, unknown>;
  const list = r.rollouts === undefined ? [] : r.rollouts;
  if (!Array.isArray(list) || list.length > 50) return { ok: false, error: "invalid_report" };
  const rollouts: RolloutReport[] = [];
  for (const item of list) {
    const x = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    if (typeof x.rolloutId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(x.rolloutId)) return { ok: false, error: "invalid_report" };
    if (!REPORTABLE.includes(x.status as ReportedStatus)) return { ok: false, error: "invalid_report" };
    rollouts.push({
      rolloutId: x.rolloutId,
      status: x.status as ReportedStatus,
      ...(typeof x.reason === "string" ? { reason: x.reason.replace(/[^\x20-\x7E]/g, " ").slice(0, 300) } : {}),
      ...(typeof x.logTail === "string" ? { logTail: redactLogTail(x.logTail) } : {}),
      ...(typeof x.builtImageId === "string" && IMAGE_ID_RE.test(x.builtImageId) ? { builtImageId: x.builtImageId } : {}),
      ...(() => { const stats = parseBuildStats(x.buildStats); return stats ? { buildStats: stats } : {}; })(),
      ...(typeof x.healthPath === "string" && x.healthPath.length <= 200 && /^\/[A-Za-z0-9._~\/-]*$/.test(x.healthPath) ? { healthPath: x.healthPath } : {}),
    });
  }
  return { ok: true, facts: r.facts === undefined ? null : cleanFacts(r.facts), rollouts };
}

/** Rollouts only move forward; a finished rollout never changes again. */
export function canMove(from: RolloutStatus, to: RolloutStatus): boolean {
  if (TERMINAL.includes(from)) return false;
  const order: Record<RolloutStatus, number> = { pending: 0, building: 1, pulling: 2, starting: 3, healthy: 4, failed: 4, superseded: 4, removed: 4, cancelled: 4 };
  return order[to] > order[from] || (to === from && !TERMINAL.includes(to));
}

/** A server V19 has not heard from for this long is treated as gone for rollouts in flight. */
export const ROLLOUT_SERVER_QUIET_MS = 30 * 60_000;
/** A rollout in flight with no change for this long, on a quiet server, is closed as failed. */
export const ROLLOUT_STALL_MS = 60 * 60_000;
export const ROLLOUT_IN_FLIGHT: readonly RolloutStatus[] = ["pending", "building", "pulling", "starting"];
export const ROLLOUT_STALLED_REASON = "V19 stopped hearing from the hosting server before this deploy finished, so it was closed as failed. Deploy again once the server is back.";

/**
 * True when a rollout should be closed as failed: still in flight, unchanged for an hour, on a
 * server that has been silent for half an hour (or never reported). A server that is still
 * reporting keeps its rollouts, however long a build takes.
 */
export function isStalledRollout(rollout: { status: string; updatedAt: Date }, serverLastSeenAt: Date | null, now: Date): boolean {
  if (!ROLLOUT_IN_FLIGHT.includes(rollout.status as RolloutStatus)) return false;
  if (now.getTime() - rollout.updatedAt.getTime() < ROLLOUT_STALL_MS) return false;
  return serverLastSeenAt === null || now.getTime() - serverLastSeenAt.getTime() >= ROLLOUT_SERVER_QUIET_MS;
}

/** How a finished rollout completes its deployment record. */
export function executionOutcome(status: RolloutStatus): { status: "queued" | "in_progress" | "completed"; conclusion: "success" | "failure" | "cancelled" | null } {
  if (status === "healthy") return { status: "completed", conclusion: "success" };
  if (status === "failed") return { status: "completed", conclusion: "failure" };
  if (status === "superseded" || status === "removed" || status === "cancelled") return { status: "completed", conclusion: "cancelled" };
  if (status === "pending") return { status: "queued", conclusion: null };
  return { status: "in_progress", conclusion: null };
}

export interface RolloutRow { id: string; slot: string; image: string; commitSha: string; port: number; healthPath: string; domains: string[]; config: unknown; status: string; createdAt: Date; buildMode?: string; dockerfilePath?: string | null; builtImageId?: string | null; kind?: string; logsWatchedUntil?: Date | null; canaryState?: string | null }
/**
 * `canary`: a healthy release still serving only a share of traffic beside `current` (gradual rollout).
 * `retiredCanaries`: canaries a newer deploy replaced before they were promoted. `orphanCanary`: a canary
 * with no live version beside it (it already serves everything), to be recorded as promoted.
 */
export interface SlotState { slot: string; current: RolloutRow | null; canary: RolloutRow | null; next: RolloutRow | null; superseded: string[]; retiredCanaries: string[]; orphanCanary: string | null }

/** A release serving a share of traffic beside the live version. */
export const isLiveCanary = (r: { status: string; canaryState?: string | null }) => r.status === "healthy" && r.canaryState === "running";

/**
 * What a server should run, per slot: the newest healthy rollout (current) and the newest rollout still
 * waiting to be applied, if it is newer than current (next). Older waiting rollouts are superseded:
 * only the latest deploy of a slot ever runs. A healthy release in a gradual rollout runs beside current
 * as the canary until it is promoted (then it is current) or rolled back; a newer deploy replaces it.
 */
export function desiredState(rows: RolloutRow[]): SlotState[] {
  const bySlot = new Map<string, RolloutRow[]>();
  for (const r of rows) bySlot.set(r.slot, [...(bySlot.get(r.slot) ?? []), r]);
  const out: SlotState[] = [];
  for (const [slot, list] of [...bySlot.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const sorted = [...list].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
    const stable = sorted.find((r) => r.status === "healthy" && !isLiveCanary(r)) ?? null;
    const canaries = sorted.filter((r) => isLiveCanary(r) && (!stable || r.createdAt.getTime() > stable.createdAt.getTime()));
    // Without a live version beside it, the newest canary already serves everything: it is current.
    const orphan = !stable && canaries[0] ? canaries[0] : null;
    const current = stable ?? orphan;
    const after = (r: RolloutRow, than: RolloutRow | null) => !than || r.createdAt.getTime() > than.createdAt.getTime();
    const open = sorted.filter((r) => !TERMINAL.includes(r.status as RolloutStatus) && after(r, current));
    const next = open[0] ?? null;
    const candidate = orphan ? null : canaries[0] ?? null;
    // A newer deploy replaces a running canary: traffic goes back to the live version while it rolls out.
    const canary = candidate && (!next || next.createdAt.getTime() < candidate.createdAt.getTime()) ? candidate : null;
    const retiredCanaries = sorted.filter((r) => isLiveCanary(r) && r !== canary && r !== orphan).map((r) => r.id);
    const superseded = sorted.filter((r) => !TERMINAL.includes(r.status as RolloutStatus) && r !== next).map((r) => r.id);
    out.push({ slot, current, canary, next, superseded, retiredCanaries, orphanCanary: orphan?.id ?? null });
  }
  return out;
}

/** The plain configuration a rollout carries, as [[key, value]] pairs with safe keys only. */
export function configPairs(raw: unknown): Array<[string, string]> {
  if (!Array.isArray(raw)) return [];
  const out: Array<[string, string]> = [];
  for (const pair of raw.slice(0, 500)) {
    if (Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(pair[0])) out.push([pair[0], pair[1].slice(0, 5000)]);
  }
  return out;
}

/** Whether a domain already points at the server (from DNS answers V19 read). */
export function domainPointsAt(addresses: string[], publicIp: string | undefined): "points_here" | "points_elsewhere" | "not_set" | "unknown_server_ip" {
  if (!publicIp) return "unknown_server_ip";
  if (addresses.length === 0) return "not_set";
  return addresses.includes(publicIp) ? "points_here" : "points_elsewhere";
}

/** "online" when the agent checked in within 2 minutes. */
export function serverHealth(status: string, lastSeenAt: Date | null, now: Date): "waiting_for_agent" | "online" | "offline" | "revoked" {
  if (status === "revoked") return "revoked";
  if (!lastSeenAt) return "waiting_for_agent";
  return now.getTime() - lastSeenAt.getTime() <= 2 * 60 * 1000 ? "online" : "offline";
}
