/**
 * Windows deploy steps for the V19 Runner, the pure side.
 *
 * A `.v19/deploy.json` with `"os": "windows"` runs on a Windows server's V19 Runner (deploy/runner-windows), as
 * PowerShell, natively (no container). Besides plain `run` steps it accepts typed steps that V19 checks before
 * anything runs, instead of hoping a hand-written script is right:
 *
 *   iis_app_pool     create or update an IIS application pool (no stored passwords: built-in or gMSA identities)
 *   iis_site         publish a folder of the commit as a new release, switch the site to it, check it, and switch
 *                    back by itself when the check fails
 *   windows_service  publish a folder as a new release, point the service at it, start it, and go back to the
 *                    release before when it doesn't reach Running
 *   http_check       wait until an address answers with the expected status
 *
 * A typed step becomes one short PowerShell line calling the runner's own step library (V19Deploy.psm1) with its
 * settings as base64 JSON: a value is never pasted into script text, so a site name can't become code.
 *
 * No runtime imports: everything here is a decision.
 */

export type RunnerPlatform = "linux" | "windows";
export const WINDOWS_STEP_KINDS = ["iis_app_pool", "iis_site", "windows_service", "http_check"] as const;
export type WindowsStepKind = (typeof WINDOWS_STEP_KINDS)[number];

/** Which runner a server is, from the facts its agent reports. Anything not saying Windows is a Linux runner. */
export function serverPlatform(facts: unknown): RunnerPlatform {
  const os = facts && typeof facts === "object" ? (facts as { os?: unknown }).os : undefined;
  return typeof os === "string" && /^\s*(microsoft\s+)?windows\b/i.test(os) ? "windows" : "linux";
}

/** The sentence when a deploy's process and its target server don't match, or null when they do. */
export function runnerPlatformMismatch(processOs: RunnerPlatform, server: RunnerPlatform, serverName?: string): string | null {
  if (processOs === server) return null;
  const who = serverName ? `The V19 Runner server ${serverName}` : "This environment's V19 Runner server";
  return processOs === "windows"
    ? `.v19/deploy.json says "os": "windows", but ${who} is a Linux runner. Point the environment at a Windows server's runner. Nothing was deployed.`
    : `${who} is a Windows runner, but .v19/deploy.json has no "os": "windows". Add it (steps run as PowerShell), or point the environment at a Linux runner. Nothing was deployed.`;
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;
const SERVICE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const HOST_RE = /^(?=.{1,253}$)(\*\.)?[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const THUMBPRINT_RE = /^[0-9A-Fa-f]{40}$/;
const GMSA_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,62}\\[A-Za-z0-9][A-Za-z0-9._-]{0,62}\$$/;
const BUILT_IN_IDENTITIES = ["ApplicationPoolIdentity", "NetworkService", "LocalService"] as const;
const SERVICE_ACCOUNTS = ["LocalService", "NetworkService", "LocalSystem"] as const;

/** A folder or file inside the commit: relative, forward or back slashes, no `..`, no drive, no leading slash. */
export function repoRelativePath(value: unknown, { file = false } = {}): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!v || v.length > 200 || v.startsWith("/") || /^[A-Za-z]:/.test(v) || /[\u0000-\u001f<>:"|?*]/.test(v)) return null;
  const parts = v.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return v === "." && !file ? "." : null;
  return parts.join("\\");
}

type Fail = { ok: false; error: string };
type Spec<T> = { ok: true; spec: T } | Fail;
const bad = (error: string): Fail => ({ ok: false, error });
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const int = (v: unknown, min: number, max: number, fallback: number): number | null => (v === undefined ? fallback : typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null);
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T | null => (v === undefined ? fallback : allowed.includes(v as T) ? (v as T) : null);
const known = (input: Record<string, unknown>, keys: string[]): string | null => Object.keys(input).find((k) => !keys.includes(k)) ?? null;

export interface AppPoolSpec { name: string; runtime: "v4.0" | "none"; pipeline: "integrated" | "classic"; identity: string; startMode: "OnDemand" | "AlwaysRunning"; idleTimeoutMinutes: number; recycle: boolean }
export function appPoolSpec(input: Record<string, unknown>): Spec<AppPoolSpec> {
  const extra = known(input, ["name", "runtime", "pipeline", "identity", "startMode", "idleTimeoutMinutes", "recycle"]);
  if (extra) return bad(`unknown_setting_${extra}`);
  if (typeof input.name !== "string" || !NAME_RE.test(input.name)) return bad("invalid_name");
  const runtime = pick(input.runtime, ["v4.0", "none"] as const, "v4.0");
  if (!runtime) return bad("invalid_runtime");
  const pipeline = pick(input.pipeline, ["integrated", "classic"] as const, "integrated");
  if (!pipeline) return bad("invalid_pipeline");
  const identity = input.identity === undefined ? "ApplicationPoolIdentity" : input.identity;
  if (typeof identity !== "string" || !((BUILT_IN_IDENTITIES as readonly string[]).includes(identity) || GMSA_RE.test(identity))) return bad("invalid_identity");
  const startMode = pick(input.startMode, ["OnDemand", "AlwaysRunning"] as const, "OnDemand");
  if (!startMode) return bad("invalid_start_mode");
  const idleTimeoutMinutes = int(input.idleTimeoutMinutes, 0, 43200, 20);
  if (idleTimeoutMinutes === null) return bad("invalid_idle_timeout");
  if (input.recycle !== undefined && typeof input.recycle !== "boolean") return bad("invalid_recycle");
  return { ok: true, spec: { name: input.name, runtime, pipeline, identity, startMode, idleTimeoutMinutes, recycle: input.recycle !== false } };
}

export interface SiteCheck { path: string; status: number; timeoutSeconds: number; contains: string | null }
export interface SiteBinding { protocol: "http" | "https"; port: number; host: string | null; certificateThumbprint: string | null }
export interface SiteSpec { site: string; source: string; appPool: string | null; bindings: SiteBinding[]; keepReleases: number; check: SiteCheck | null }

function siteCheck(raw: unknown): SiteCheck | null | "invalid" {
  if (raw === undefined) return null;
  const c = obj(raw);
  if (!c || known(c, ["path", "status", "timeoutSeconds", "contains"])) return "invalid";
  const path = c.path === undefined ? "/" : c.path;
  if (typeof path !== "string" || !/^\/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]{0,199}$/.test(path)) return "invalid";
  const status = int(c.status, 100, 599, 200);
  const timeoutSeconds = int(c.timeoutSeconds, 5, 600, 60);
  if (status === null || timeoutSeconds === null) return "invalid";
  if (c.contains !== undefined && (typeof c.contains !== "string" || !c.contains || c.contains.length > 200 || /[\r\n]/.test(c.contains))) return "invalid";
  return { path, status, timeoutSeconds, contains: typeof c.contains === "string" ? c.contains : null };
}

export function siteSpec(input: Record<string, unknown>): Spec<SiteSpec> {
  const extra = known(input, ["site", "source", "appPool", "bindings", "keepReleases", "check"]);
  if (extra) return bad(`unknown_setting_${extra}`);
  if (typeof input.site !== "string" || !NAME_RE.test(input.site)) return bad("invalid_site");
  const source = repoRelativePath(input.source);
  if (!source) return bad("invalid_source");
  if (input.appPool !== undefined && (typeof input.appPool !== "string" || !NAME_RE.test(input.appPool))) return bad("invalid_app_pool");
  if (!Array.isArray(input.bindings) || input.bindings.length < 1 || input.bindings.length > 10) return bad("invalid_bindings");
  const bindings: SiteBinding[] = [];
  for (const raw of input.bindings) {
    const b = obj(raw);
    if (!b || known(b, ["protocol", "port", "host", "certificateThumbprint"])) return bad("invalid_bindings");
    const protocol = pick(b.protocol, ["http", "https"] as const, "http");
    const port = int(b.port, 1, 65535, protocol === "https" ? 443 : 80);
    if (!protocol || port === null) return bad("invalid_bindings");
    if (b.host !== undefined && (typeof b.host !== "string" || !HOST_RE.test(b.host))) return bad("invalid_bindings");
    const thumb = b.certificateThumbprint;
    if (protocol === "https" ? typeof thumb !== "string" || !THUMBPRINT_RE.test(thumb) : thumb !== undefined) return bad(protocol === "https" ? "https_needs_certificate_thumbprint" : "invalid_bindings");
    const binding: SiteBinding = { protocol, port, host: typeof b.host === "string" ? b.host.toLowerCase() : null, certificateThumbprint: typeof thumb === "string" ? thumb.toUpperCase() : null };
    if (bindings.some((x) => x.port === binding.port && x.host === binding.host)) return bad("duplicate_binding");
    bindings.push(binding);
  }
  const keepReleases = int(input.keepReleases, 1, 10, 3);
  if (keepReleases === null) return bad("invalid_keep_releases");
  const check = siteCheck(input.check);
  if (check === "invalid") return bad("invalid_check");
  return { ok: true, spec: { site: input.site, source, appPool: typeof input.appPool === "string" ? input.appPool : null, bindings, keepReleases, check } };
}

export interface ServiceSpec { name: string; displayName: string; source: string; executable: string; arguments: string; startup: "automatic" | "delayed" | "manual"; account: string; stopTimeoutSeconds: number; startTimeoutSeconds: number; keepReleases: number }
export function serviceSpec(input: Record<string, unknown>): Spec<ServiceSpec> {
  const extra = known(input, ["name", "displayName", "source", "executable", "arguments", "startup", "account", "stopTimeoutSeconds", "startTimeoutSeconds", "keepReleases"]);
  if (extra) return bad(`unknown_setting_${extra}`);
  if (typeof input.name !== "string" || !SERVICE_RE.test(input.name)) return bad("invalid_name");
  const displayName = input.displayName === undefined ? input.name : input.displayName;
  if (typeof displayName !== "string" || !NAME_RE.test(displayName)) return bad("invalid_display_name");
  const source = repoRelativePath(input.source);
  if (!source) return bad("invalid_source");
  const executable = repoRelativePath(input.executable, { file: true });
  if (!executable || !/\.exe$/i.test(executable)) return bad("invalid_executable");
  const args = input.arguments === undefined ? "" : input.arguments;
  if (typeof args !== "string" || args.length > 500 || /[\u0000-\u001f]/.test(args)) return bad("invalid_arguments");
  const startup = pick(input.startup, ["automatic", "delayed", "manual"] as const, "automatic");
  if (!startup) return bad("invalid_startup");
  const account = input.account === undefined ? "LocalService" : input.account;
  if (typeof account !== "string" || !((SERVICE_ACCOUNTS as readonly string[]).includes(account) || GMSA_RE.test(account))) return bad("invalid_account");
  const stopTimeoutSeconds = int(input.stopTimeoutSeconds, 5, 600, 60);
  const startTimeoutSeconds = int(input.startTimeoutSeconds, 5, 600, 60);
  const keepReleases = int(input.keepReleases, 1, 10, 3);
  if (stopTimeoutSeconds === null || startTimeoutSeconds === null || keepReleases === null) return bad("invalid_timeout");
  return { ok: true, spec: { name: input.name, displayName, source, executable, arguments: args, startup, account, stopTimeoutSeconds, startTimeoutSeconds, keepReleases } };
}

export interface HttpCheckSpec { url: string; status: number; timeoutSeconds: number; contains: string | null }
export function httpCheckSpec(input: Record<string, unknown>): Spec<HttpCheckSpec> {
  const extra = known(input, ["url", "status", "timeoutSeconds", "contains"]);
  if (extra) return bad(`unknown_setting_${extra}`);
  let url: URL | null = null;
  try { url = typeof input.url === "string" && input.url.length <= 500 ? new URL(input.url) : null; } catch { url = null; }
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) return bad("invalid_url");
  const status = int(input.status, 100, 599, 200);
  const timeoutSeconds = int(input.timeoutSeconds, 5, 600, 60);
  if (status === null || timeoutSeconds === null) return bad("invalid_check");
  if (input.contains !== undefined && (typeof input.contains !== "string" || !input.contains || input.contains.length > 200 || /[\r\n]/.test(input.contains))) return bad("invalid_check");
  return { ok: true, spec: { url: url.toString(), status, timeoutSeconds, contains: typeof input.contains === "string" ? input.contains : null } };
}

const FUNCTION: Record<WindowsStepKind, string> = { iis_app_pool: "Invoke-V19AppPool", iis_site: "Invoke-V19IisSite", windows_service: "Invoke-V19Service", http_check: "Invoke-V19HttpCheck" };

/** Base64 of UTF-8 JSON: only [A-Za-z0-9+/=], so it is safe inside single quotes in PowerShell. */
function base64Json(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/** The PowerShell a typed step runs: one call into the runner's step library with checked settings. */
export function windowsStepRun(kind: unknown, settings: unknown): { ok: true; run: string; kind: WindowsStepKind } | Fail {
  if (!WINDOWS_STEP_KINDS.includes(kind as WindowsStepKind)) return bad("unknown_kind");
  const input = obj(settings);
  if (!input) return bad("missing_with");
  const k = kind as WindowsStepKind;
  const checked = k === "iis_app_pool" ? appPoolSpec(input) : k === "iis_site" ? siteSpec(input) : k === "windows_service" ? serviceSpec(input) : httpCheckSpec(input);
  if (!checked.ok) return checked;
  return { ok: true, kind: k, run: `${FUNCTION[k]} -Spec '${base64Json(checked.spec)}'` };
}

/**
 * Turn a Windows deploy process into the plain pipeline shape: each typed step gets its generated `run`. A plain
 * step keeps its own `run` (PowerShell). The container settings (`image`, `packages`) mean nothing on Windows and
 * are refused rather than ignored. Returns the input for `parsePipeline`, or why it's refused.
 */
export function expandWindowsProcess(input: Record<string, unknown>): { ok: true; raw: Record<string, unknown> } | Fail {
  if (input.image !== undefined) return bad("windows_has_no_image");
  if (input.packages !== undefined) return bad("windows_has_no_packages");
  if (!Array.isArray(input.steps)) return { ok: true, raw: input };
  const steps: unknown[] = [];
  for (const item of input.steps as unknown[]) {
    const step = obj(item);
    if (!step || step.kind === undefined) { steps.push(item); continue; }
    if (step.run !== undefined) return bad("step_has_kind_and_run");
    const made = windowsStepRun(step.kind, step.with);
    if (!made.ok) return bad(`step_${typeof step.kind === "string" && WINDOWS_STEP_KINDS.includes(step.kind as WindowsStepKind) ? step.kind : "kind"}_${made.error}`);
    const { kind: _kind, with: _with, ...rest } = step;
    steps.push({ ...rest, run: made.run });
  }
  return { ok: true, raw: { ...input, steps } };
}

/** Linux processes keep their own shape: a typed step there is a mistake, said plainly. */
export function linuxProcessHasKinds(input: Record<string, unknown>): boolean {
  return Array.isArray(input.steps) && (input.steps as unknown[]).some((s) => obj(s)?.kind !== undefined || obj(s)?.with !== undefined);
}

/** The mismatch sentence for the first server of a (rolling) target whose platform differs from the process, or null. */
export function rolloutPlatformMismatch(processOs: RunnerPlatform, servers: ReadonlyArray<{ name: string; platform: RunnerPlatform }>): string | null {
  for (const server of servers) {
    const mismatch = runnerPlatformMismatch(processOs, server.platform, server.name);
    if (mismatch) return mismatch;
  }
  return null;
}
