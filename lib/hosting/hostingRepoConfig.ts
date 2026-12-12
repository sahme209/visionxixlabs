/**
 * V19 Hosting build settings in the repository (pure): an optional `v19.json` in the app's root directory, read at
 * every Automatic build, like `vercel.json`. Pure; safe in the browser. Used by zeroConfig.ts.
 *
 * Rules:
 * - It can set `installCommand`, `buildCommand` and `startCommand` (and `$schema`, ignored). A command set in the file
 *   wins over the app's Settings for that commit, so the commands travel with the code and review like code. `null`
 *   means "the detected command", even when Settings names one.
 * - Anything else is refused by name, so a typo never builds silently with the wrong command: the build fails with
 *   one sentence saying what is wrong. Redirects, headers, variables and secrets stay in the app's Settings, where
 *   approvals and audit apply; a file on a branch never changes production's routing.
 * - Commands follow the same rule as Settings (500 characters, no control characters).
 * - Only Automatic builds read it. A Dockerfile build or a CI image is unaffected.
 * - It can also set how a release of this commit goes live, like Render's blueprint: `preDeployCommand` (null runs
 *   none for this commit, even when Settings names one), `preDeployTimeoutMinutes` (1 to 30, with a command) and
 *   `healthCheckPath`. These travel inside the built image as one label (`v19.deploy`), so a rollback to this build
 *   runs this commit's command and checks this commit's path. The server still decides that only releases run a
 *   pre-deploy command: previews never do, whatever the file says.
 * - The persistent disk, scaling, jobs and domains stay in Settings: they change what the server keeps, and
 *   deleting a disk can't be undone, so they are reviewed and audited there rather than taken from a branch.
 */


export const REPO_CONFIG_FILE = "v19.json";
/** Longest install, build or start command, here and in the app's Settings. */
export const MAX_COMMAND_CHARS = 500;
export const MAX_REPO_CONFIG_BYTES = 16 * 1024;

export type CommandKey = "installCommand" | "buildCommand" | "startCommand";
export const COMMAND_KEYS: readonly CommandKey[] = ["installCommand", "buildCommand", "startCommand"];
/** Deploy settings the file can set for its commit (see the header). */
export type DeployKey = "preDeployCommand" | "healthCheckPath";
export type FileKey = CommandKey | DeployKey;
export const MAX_PRE_DEPLOY_CHARS = 1000;
export const MAX_PRE_DEPLOY_TIMEOUT_MINUTES = 30;
export const DEFAULT_PRE_DEPLOY_TIMEOUT_MINUTES = 10;
export const MAX_HEALTH_PATH_CHARS = 200;
/** The same path rule the server applies to every rollout. */
export const HEALTH_PATH_RE = /^\/[A-Za-z0-9._~\/-]*$/;
/** The image label carrying the file's deploy settings (base64 of JSON). */
export const DEPLOY_LABEL = "v19.deploy";

/** What the file says about deploying: absent keys leave Settings in charge; `preDeploy: null` runs none. */
export interface DeployConfig { preDeploy?: { command: string; timeoutMinutes: number } | null; healthCheckPath?: string }
/** A command from the file: a string, or null for "use the detected one". Absent keys leave Settings in charge. */
export type RepoConfig = Partial<Record<CommandKey, string | null>> & { deploy?: DeployConfig };

/** Keys people bring from other platforms, with where that setting lives in V19. */
const ELSEWHERE: Record<string, string> = {
  redirects: "Set redirects in the app's Settings → Redirects and headers",
  rewrites: "Set rewrites in the app's Settings → Routing and protection",
  headers: "Set response headers in the app's Settings → Redirects and headers",
  env: "Set variables in the app's Environment tab; credentials go in V19 Secrets",
  build: "Set variables in the app's Environment tab; credentials go in V19 Secrets",
  crons: "Set scheduled jobs in the app's Jobs tab",
  rootDirectory: "Set the root directory in the app's Settings; v19.json lives inside it",
  outputDirectory: "V19 finds the output folder; set a start command to serve something else",
  framework: "V19 detects the framework; set the commands instead",
  devCommand: "V19 does not run a development server",
  disk: "Set the persistent disk in the app's Settings; deleting one can't be undone, so it stays a reviewed setting",
  disks: "Set the persistent disk in the app's Settings; deleting one can't be undone, so it stays a reviewed setting",
  instances: "Set copies, CPU and memory in the app's Scaling tab",
  scaling: "Set copies, CPU and memory in the app's Scaling tab",
  domains: "Add domains in the app's Domains tab",
  healthPath: "Use healthCheckPath",
  preDeploy: "Use preDeployCommand",
  releaseCommand: "Use preDeployCommand",
};

export type RepoConfigResult = { ok: true; config: RepoConfig } | { ok: false; problem: string };

function commandOk(cmd: string): boolean {
  return cmd.trim().length > 0 && cmd.length <= MAX_COMMAND_CHARS && !/[\u0000-\u001f\u007f]/.test(cmd);
}

/** Reads v19.json. The problem is one sentence for the build log, starting lower case after "v19.json: ". */
export function parseRepoConfig(text: string): RepoConfigResult {
  if (new TextEncoder().encode(text).length > MAX_REPO_CONFIG_BYTES) return { ok: false, problem: `is larger than ${MAX_REPO_CONFIG_BYTES / 1024} KB.` };
  let value: unknown;
  try { value = JSON.parse(text); } catch (e) {
    return { ok: false, problem: `is not valid JSON (${String((e as Error).message).replace(/[\r\n]+/g, " ").slice(0, 120)}).` };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, problem: "must be one JSON object, like {\"buildCommand\": \"npm run build\"}." };
  const config: RepoConfig = {};
  const deploy: DeployConfig = {};
  const obj = value as Record<string, unknown>;
  for (const [key, v] of Object.entries(obj)) {
    if (key === "$schema") continue;
    if (key === "preDeployCommand") {
      if (v === null) { deploy.preDeploy = null; continue; }
      if (typeof v !== "string" || !v.trim() || v.length > MAX_PRE_DEPLOY_CHARS || PRE_DEPLOY_CONTROL.test(v)) return { ok: false, problem: `preDeployCommand must be a command of 1 to ${MAX_PRE_DEPLOY_CHARS} characters, or null to run none for this commit.` };
      const t = obj.preDeployTimeoutMinutes;
      deploy.preDeploy = { command: v.trim(), timeoutMinutes: t === undefined ? DEFAULT_PRE_DEPLOY_TIMEOUT_MINUTES : (t as number) };
      continue;
    }
    if (key === "preDeployTimeoutMinutes") {
      if (typeof obj.preDeployCommand !== "string") return { ok: false, problem: "preDeployTimeoutMinutes needs a preDeployCommand next to it." };
      if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > MAX_PRE_DEPLOY_TIMEOUT_MINUTES) return { ok: false, problem: `preDeployTimeoutMinutes must be a whole number of minutes from 1 to ${MAX_PRE_DEPLOY_TIMEOUT_MINUTES}.` };
      continue;
    }
    if (key === "healthCheckPath") {
      if (typeof v !== "string" || v.length > MAX_HEALTH_PATH_CHARS || !HEALTH_PATH_RE.test(v)) return { ok: false, problem: `healthCheckPath must be a path starting with / (letters, digits, . _ ~ / -), like "/healthz".` };
      deploy.healthCheckPath = v;
      continue;
    }
    if ((COMMAND_KEYS as readonly string[]).includes(key)) {
      if (v === null) { config[key as CommandKey] = null; continue; }
      if (typeof v !== "string" || !commandOk(v)) return { ok: false, problem: `${key} must be a command of 1 to ${MAX_COMMAND_CHARS} characters on one line, or null for the detected one.` };
      config[key as CommandKey] = v.trim();
      continue;
    }
    const where = ELSEWHERE[key];
    const safeKey = key.replace(/[^\w.-]/g, "?").slice(0, 40);
    return { ok: false, problem: where ? `can't set "${safeKey}". ${where}.` : `has a setting V19 doesn't know: "${safeKey}". It can set installCommand, buildCommand, startCommand, preDeployCommand, preDeployTimeoutMinutes and healthCheckPath.` };
  }
  if (Object.keys(deploy).length) config.deploy = deploy;
  return { ok: true, config };
}

// Printable text, tabs and line breaks, like the pre-deploy command in Settings.
const PRE_DEPLOY_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Which deploy settings the file set, in a fixed order, for the build log's summary line. */
export function deployKeys(deploy: DeployConfig | undefined): DeployKey[] {
  if (!deploy) return [];
  return [...("preDeploy" in deploy ? ["preDeployCommand" as const] : []), ...(deploy.healthCheckPath ? ["healthCheckPath" as const] : [])];
}

function base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** The label value for the built image: base64 of the deploy settings as JSON (only letters, digits, + / =). */
export function deployLabelValue(deploy: DeployConfig): string {
  return base64(JSON.stringify({ v: 1, ...("preDeploy" in deploy ? { preDeploy: deploy.preDeploy } : {}), ...(deploy.healthCheckPath ? { healthCheckPath: deploy.healthCheckPath } : {}) }));
}

/**
 * Reads the label back (the server agent does the same). Anything malformed is ignored as a whole, so a damaged
 * label never half-applies; Settings stay in charge.
 */
export function deployFromLabel(value: unknown): DeployConfig | null {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/=]{1,4000}$/.test(value)) return null;
  let o: unknown;
  try {
    const bin = atob(value);
    o = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch { return null; }
  if (!o || typeof o !== "object" || Array.isArray(o) || (o as { v?: unknown }).v !== 1) return null;
  const r = o as Record<string, unknown>;
  const out: DeployConfig = {};
  if ("preDeploy" in r) {
    const p = r.preDeploy;
    if (p === null) out.preDeploy = null;
    else {
      const q = p && typeof p === "object" ? (p as Record<string, unknown>) : null;
      const cmd = q?.command, mins = q?.timeoutMinutes;
      if (typeof cmd !== "string" || !cmd.trim() || cmd.length > MAX_PRE_DEPLOY_CHARS || PRE_DEPLOY_CONTROL.test(cmd)) return null;
      if (typeof mins !== "number" || !Number.isInteger(mins) || mins < 1 || mins > MAX_PRE_DEPLOY_TIMEOUT_MINUTES) return null;
      out.preDeploy = { command: cmd, timeoutMinutes: mins };
    }
  }
  if ("healthCheckPath" in r) {
    const h = r.healthCheckPath;
    if (typeof h !== "string" || h.length > MAX_HEALTH_PATH_CHARS || !HEALTH_PATH_RE.test(h)) return null;
    out.healthCheckPath = h;
  }
  return out;
}

export interface CommandSettings { installCommand: string | null; buildCommand: string | null; startCommand: string | null }

/** The commands for this build: the file's where it sets one, Settings otherwise. Also which came from the file. */
export function applyRepoConfig<T extends CommandSettings>(settings: T, config: RepoConfig): { settings: T; fromFile: CommandKey[] } {
  const next = { ...settings };
  const fromFile: CommandKey[] = [];
  for (const key of COMMAND_KEYS) {
    if (!(key in config)) continue;
    next[key] = (config[key] ?? null) as T[CommandKey];
    fromFile.push(key);
  }
  return { settings: next, fromFile };
}

function listed(words: string[]): string {
  return words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** "build and start commands from v19.json", for the build log's summary line. */
export function fromFileLabel(keys: readonly FileKey[]): string | null {
  if (!keys.length) return null;
  const commands = keys.filter((k): k is CommandKey => (COMMAND_KEYS as readonly string[]).includes(k));
  const parts: string[] = [];
  if (commands.length) parts.push(`${listed(commands.map((k) => k.replace("Command", "")))} command${commands.length === 1 ? "" : "s"}`);
  if (keys.includes("preDeployCommand")) parts.push("pre-deploy command");
  if (keys.includes("healthCheckPath")) parts.push("health check path");
  return `${listed(parts)} from ${REPO_CONFIG_FILE}`;
}
