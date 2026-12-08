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
 */


export const REPO_CONFIG_FILE = "v19.json";
/** Longest install, build or start command, here and in the app's Settings. */
export const MAX_COMMAND_CHARS = 500;
export const MAX_REPO_CONFIG_BYTES = 16 * 1024;

export type CommandKey = "installCommand" | "buildCommand" | "startCommand";
export const COMMAND_KEYS: readonly CommandKey[] = ["installCommand", "buildCommand", "startCommand"];
/** A command from the file: a string, or null for "use the detected one". Absent keys leave Settings in charge. */
export type RepoConfig = Partial<Record<CommandKey, string | null>>;

/** Keys people bring from other platforms, with where that setting lives in V19. */
const ELSEWHERE: Record<string, string> = {
  redirects: "Set redirects in the app's Settings → Redirects and headers",
  rewrites: "Set redirects in the app's Settings → Redirects and headers",
  headers: "Set response headers in the app's Settings → Redirects and headers",
  env: "Set variables in the app's Environment tab; credentials go in V19 Secrets",
  build: "Set variables in the app's Environment tab; credentials go in V19 Secrets",
  crons: "Set scheduled jobs in the app's Jobs tab",
  rootDirectory: "Set the root directory in the app's Settings; v19.json lives inside it",
  outputDirectory: "V19 finds the output folder; set a start command to serve something else",
  framework: "V19 detects the framework; set the commands instead",
  devCommand: "V19 does not run a development server",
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
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (key === "$schema") continue;
    if ((COMMAND_KEYS as readonly string[]).includes(key)) {
      if (v === null) { config[key as CommandKey] = null; continue; }
      if (typeof v !== "string" || !commandOk(v)) return { ok: false, problem: `${key} must be a command of 1 to ${MAX_COMMAND_CHARS} characters on one line, or null for the detected one.` };
      config[key as CommandKey] = v.trim();
      continue;
    }
    const where = ELSEWHERE[key];
    const safeKey = key.replace(/[^\w.-]/g, "?").slice(0, 40);
    return { ok: false, problem: where ? `can't set "${safeKey}". ${where}.` : `has a setting V19 doesn't know: "${safeKey}". It can set installCommand, buildCommand and startCommand.` };
  }
  return { ok: true, config };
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

/** "build and start commands from v19.json", for the build log's summary line. */
export function fromFileLabel(keys: readonly CommandKey[]): string | null {
  if (!keys.length) return null;
  const words = keys.map((k) => k.replace("Command", ""));
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
  return `${list} command${keys.length === 1 ? "" : "s"} from ${REPO_CONFIG_FILE}`;
}
