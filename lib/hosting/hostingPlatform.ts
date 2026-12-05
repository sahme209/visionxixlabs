/**
 * V19 Hosting platform: pure decisions for apps, builds, previews, logs and metrics. No I/O.
 */
import { REPOSITORY_RE, IMAGE_REPOSITORY_RE } from "@/lib/releaseops/serviceTargets";
import { redactLogTail } from "@/lib/hosting/hostingKernel";
import { commandOk, normalizeRoot, rootDirectoryOk } from "@/lib/hosting/zeroConfig";
export { durationLabel, sparklinePath } from "@/lib/hosting/hostingDisplay";

export const APP_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,29}$/;
export const MAX_APPS_PER_WORKSPACE = 50;
export const MAX_SECRET_NAMES = 50;
export const LOG_LINES_PER_BATCH = 400;
export const LOG_LINE_CHARS = 2000;
export const MAX_LOG_CHUNKS_PER_ROLLOUT = 5000;
export const LOG_WATCH_MS = 2 * 60 * 1000;
export const METRIC_RETENTION_MS = 48 * 3600 * 1000;
const DOCKERFILE_RE = /^(?!\/)(?!.*\.\.)[A-Za-z0-9._\/-]{1,200}$/;
const HEALTH_PATH_RE = /^\/[A-Za-z0-9._~\/-]{0,199}$/;
const SECRET_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/;

/** "auto": V19 detects the framework and writes the Dockerfile. "dockerfile": the repository's own. "image": a built image. */
export type BuildMode = "auto" | "dockerfile" | "image";
export interface AppInput {
  name: string; slug: string; repositoryFullName: string; buildMode: BuildMode; dockerfilePath: string; imageRepository: string;
  port: number; healthPath: string; previewsEnabled: boolean; secretNames: string[];
  rootDirectory: string; installCommand: string | null; buildCommand: string | null; startCommand: string | null;
}
export type AppInputError = "app_name_invalid" | "app_slug_invalid" | "repository_invalid" | "build_mode_invalid" | "dockerfile_path_invalid" | "image_repository_invalid" | "port_invalid" | "health_path_invalid" | "secret_names_invalid" | "root_directory_invalid" | "build_command_invalid";

/** Builds that happen on the server (everything except a ready-made image). */
export function buildsOnServer(mode: string): boolean {
  return mode === "auto" || mode === "dockerfile";
}

/** A short slug from a repository name: "acme/Web-App" -> "web-app". */
export function slugFromRepository(repositoryFullName: string): string {
  const name = repositoryFullName.split("/")[1] ?? repositoryFullName;
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30).replace(/-+$/, "") || "app";
}

export function validateApp(raw: Record<string, unknown>): { ok: true; value: AppInput } | { ok: false; error: AppInputError } {
  const repositoryFullName = typeof raw.repositoryFullName === "string" ? raw.repositoryFullName.trim().toLowerCase() : "";
  if (!REPOSITORY_RE.test(repositoryFullName)) return { ok: false, error: "repository_invalid" };
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : (repositoryFullName.split("/")[1] ?? repositoryFullName);
  if (name.length > 60 || /[\u0000-\u001f<>]/.test(name)) return { ok: false, error: "app_name_invalid" };
  const slug = typeof raw.slug === "string" && raw.slug.trim() ? raw.slug.trim().toLowerCase() : slugFromRepository(repositoryFullName);
  if (!APP_SLUG_RE.test(slug)) return { ok: false, error: "app_slug_invalid" };
  const buildMode = raw.buildMode === undefined ? "dockerfile" : raw.buildMode;
  if (buildMode !== "auto" && buildMode !== "dockerfile" && buildMode !== "image") return { ok: false, error: "build_mode_invalid" };
  const dockerfilePath = typeof raw.dockerfilePath === "string" && raw.dockerfilePath.trim() ? raw.dockerfilePath.trim() : "Dockerfile";
  if (!DOCKERFILE_RE.test(dockerfilePath)) return { ok: false, error: "dockerfile_path_invalid" };
  const imageRepository = typeof raw.imageRepository === "string" ? raw.imageRepository.trim().toLowerCase() : "";
  if (buildMode === "image" && (!IMAGE_REPOSITORY_RE.test(imageRepository) || imageRepository.length > 255)) return { ok: false, error: "image_repository_invalid" };
  const port = raw.port === undefined ? 3000 : typeof raw.port === "number" ? raw.port : Number(raw.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: "port_invalid" };
  const healthPath = typeof raw.healthPath === "string" && raw.healthPath.trim() ? raw.healthPath.trim() : "/";
  if (!HEALTH_PATH_RE.test(healthPath) || healthPath.includes("..")) return { ok: false, error: "health_path_invalid" };
  const list = raw.secretNames === undefined ? [] : Array.isArray(raw.secretNames) ? raw.secretNames : typeof raw.secretNames === "string" ? raw.secretNames.split(/[\s,]+/) : null;
  if (!list) return { ok: false, error: "secret_names_invalid" };
  const secretNames = [...new Set(list.map((n) => String(n).trim().toLowerCase()).filter(Boolean))];
  if (secretNames.length > MAX_SECRET_NAMES || secretNames.some((n) => !SECRET_NAME_RE.test(n))) return { ok: false, error: "secret_names_invalid" };
  const rootDirectory = typeof raw.rootDirectory === "string" ? normalizeRoot(raw.rootDirectory) : "";
  if (!rootDirectoryOk(rootDirectory)) return { ok: false, error: "root_directory_invalid" };
  const command = (v: unknown): string | null | false => {
    if (v === undefined || v === null) return null;
    if (typeof v !== "string") return false;
    const t = v.trim();
    return !t ? null : commandOk(t) ? t : false;
  };
  const installCommand = command(raw.installCommand), buildCommand = command(raw.buildCommand), startCommand = command(raw.startCommand);
  if (installCommand === false || buildCommand === false || startCommand === false) return { ok: false, error: "build_command_invalid" };
  const auto = buildMode === "auto";
  return { ok: true, value: { name, slug, repositoryFullName, buildMode, dockerfilePath, imageRepository: buildMode === "image" ? imageRepository : "", port, healthPath, previewsEnabled: raw.previewsEnabled !== false, secretNames,
    rootDirectory: auto ? rootDirectory : "", installCommand: auto ? installCommand : null, buildCommand: auto ? buildCommand : null, startCommand: auto ? startCommand : null } };
}

/** The environment variable a V19 secret becomes inside the app: "db-password" -> "DB_PASSWORD". */
export function secretEnvKey(name: string): string {
  const key = name.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
  return /^[0-9]/.test(key) ? `_${key}` : key;
}

/** The container slot for an app in an environment, e.g. "web-staging". */
export function appSlot(appSlug: string, environmentSlug: string): string {
  const env = environmentSlug.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 16);
  return `${appSlug}-${env}`.replace(/-+$/, "").slice(0, 48);
}

/** The container slot for a pull-request preview, e.g. "web-pr-42". */
export function previewSlot(appSlug: string, pullRequestNumber: number): string {
  return `${appSlug}-pr-${pullRequestNumber}`.slice(0, 48);
}

/** Local tag a server gives an image it built: "v19-build/web-staging:3f2a9c1b7d0e". */
export function buildImageTag(slot: string, commitSha: string): string {
  return `v19-build/${slot}:${commitSha.slice(0, 12)}`;
}

/**
 * A working HTTPS address before any DNS is set up: <slot>.<ip-with-dashes>.sslip.io resolves to the server's
 * public IPv4 address (sslip.io is a public wildcard DNS service), so Caddy can get a certificate for it.
 */
export function defaultHost(slot: string, publicIp: string | undefined, baseDomain = "sslip.io"): string | null {
  if (!publicIp || !/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(publicIp)) return null;
  if (publicIp.split(".").some((p) => Number(p) > 255)) return null;
  return `${slot}.${publicIp.replace(/\./g, "-")}.${baseDomain}`;
}

export type LogStream = "build" | "deploy" | "app";
export interface LogBatch { rolloutId: string; stream: LogStream; lines: string[] }

/** Log lines an agent reported. Bounded, control characters stripped, secret-looking values removed. */
export function parseLogBatches(raw: unknown): LogBatch[] {
  if (!Array.isArray(raw)) return [];
  const out: LogBatch[] = [];
  let total = 0;
  for (const item of raw.slice(0, 20)) {
    const x = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    if (typeof x.rolloutId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(x.rolloutId)) continue;
    if (x.stream !== "build" && x.stream !== "deploy" && x.stream !== "app") continue;
    if (!Array.isArray(x.lines)) continue;
    const lines = x.lines.slice(0, LOG_LINES_PER_BATCH - total).filter((l): l is string => typeof l === "string")
      .map((l) => l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, LOG_LINE_CHARS))
      .map((l) => redactLogTail(l));
    total += lines.length;
    if (lines.length) out.push({ rolloutId: x.rolloutId, stream: x.stream, lines });
    if (total >= LOG_LINES_PER_BATCH) break;
  }
  return out;
}

export interface MetricsSample { cpuPercent: number; memoryUsedMb: number; memoryTotalMb: number; diskUsedMb: number; diskTotalMb: number; apps: Array<{ slot: string; cpuPercent: number; memoryMb: number }> }
export function parseMetrics(raw: unknown): MetricsSample | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
  const cpu = num(r.cpuPercent, 100_000), mu = num(r.memoryUsedMb, 1e8), mt = num(r.memoryTotalMb, 1e8), du = num(r.diskUsedMb, 1e10), dt = num(r.diskTotalMb, 1e10);
  if (cpu === null || mu === null || mt === null || du === null || dt === null) return null;
  const apps = (Array.isArray(r.apps) ? r.apps : []).slice(0, 100).flatMap((a) => {
    const x = (a && typeof a === "object" ? a : {}) as Record<string, unknown>;
    const c = num(x.cpuPercent, 100_000), m = num(x.memoryMb, 1e8);
    return typeof x.slot === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(x.slot) && c !== null && m !== null ? [{ slot: x.slot, cpuPercent: Math.round(c * 10) / 10, memoryMb: Math.round(m) }] : [];
  });
  return { cpuPercent: Math.round(cpu * 10) / 10, memoryUsedMb: Math.round(mu), memoryTotalMb: Math.round(mt), diskUsedMb: Math.round(du), diskTotalMb: Math.round(dt), apps };
}

export interface RouteStatus { domain: string; ok: boolean; issuer?: string; validTo?: string; error?: string }
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export function parseRouteStatus(raw: unknown): RouteStatus[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.slice(0, 200).flatMap((item) => {
    const x = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    if (typeof x.domain !== "string" || !DOMAIN_RE.test(x.domain) || typeof x.ok !== "boolean") return [];
    const text = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[^\x20-\x7E]/g, " ").slice(0, n) : undefined);
    const route: RouteStatus = { domain: x.domain, ok: x.ok };
    const issuer = text(x.issuer, 120), validTo = text(x.validTo, 40), error = text(x.error, 200);
    if (issuer) route.issuer = issuer;
    if (validTo) route.validTo = validTo;
    if (error) route.error = error;
    return [route];
  });
}

/** What a GitHub pull_request delivery means for previews. Forks never build on your server. */
export type PreviewDecision =
  | { action: "deploy"; installationId: string; repositoryFullName: string; number: number; title: string; branch: string; commitSha: string }
  | { action: "remove"; installationId: string; repositoryFullName: string; number: number }
  | { action: "ignore"; reason: string };
interface PullRequestPayload {
  action?: unknown; installation?: { id?: unknown }; repository?: { full_name?: unknown };
  pull_request?: { number?: unknown; title?: unknown; head?: { sha?: unknown; ref?: unknown; repo?: { full_name?: unknown } | null } };
}
export function previewDecision(payload: unknown): PreviewDecision {
  const p = (payload && typeof payload === "object" ? payload : {}) as PullRequestPayload;
  const action = typeof p.action === "string" ? p.action : "";
  const pr = p.pull_request && typeof p.pull_request === "object" ? p.pull_request : null;
  const installationId = typeof p.installation?.id === "number" && Number.isSafeInteger(p.installation.id) ? String(p.installation.id) : "";
  const repositoryFullName = typeof p.repository?.full_name === "string" ? p.repository.full_name.toLowerCase() : "";
  const number = typeof pr?.number === "number" && Number.isSafeInteger(pr.number) && pr.number > 0 ? pr.number : 0;
  if (!pr || !installationId || !REPOSITORY_RE.test(repositoryFullName) || !number) return { action: "ignore", reason: "not_a_pull_request" };
  if (action === "closed") return { action: "remove", installationId, repositoryFullName, number };
  if (!["opened", "synchronize", "reopened", "ready_for_review"].includes(action)) return { action: "ignore", reason: "action_not_handled" };
  const headRepo = typeof pr.head?.repo?.full_name === "string" ? pr.head.repo.full_name.toLowerCase() : "";
  if (headRepo !== repositoryFullName) return { action: "ignore", reason: "fork" };
  const commitSha = typeof pr.head?.sha === "string" && /^[0-9a-f]{40}$/.test(pr.head.sha) ? pr.head.sha : "";
  const branch = typeof pr.head?.ref === "string" ? pr.head.ref.slice(0, 200) : "";
  if (!commitSha || !branch) return { action: "ignore", reason: "head_missing" };
  const title = typeof pr.title === "string" ? pr.title.replace(/[\u0000-\u001f]/g, " ").slice(0, 200) : "";
  return { action: "deploy", installationId, repositoryFullName, number, title, branch, commitSha };
}

