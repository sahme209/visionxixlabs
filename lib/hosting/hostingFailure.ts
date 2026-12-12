/**
 * V19 Hosting: why a deploy failed, in plain words (pure, no I/O).
 *
 * A failed deploy has a short reason from the server ("build failed (a step exited with code 1): ...", "the app exited
 * (code 1)", "health path did not answer within 120 seconds") and the end of its build and app output. This file reads
 * both and names the most likely cause, quotes the one line that shows it, and points at the single next step
 * (a setting to change, a variable to add, or deploying again). It only names a cause when a line says so; otherwise it
 * says what is known ("the build command failed") and quotes the last line that looks like an error. It never guesses
 * at a fix it can't point to.
 */

export type FailureStage = "build" | "download" | "pre_deploy" | "start" | "health";

export type FailureCause =
  | "missing_script" | "module_not_found" | "lockfile_out_of_sync" | "out_of_memory" | "compile_error" | "dockerfile_not_found"
  | "file_not_in_repo" | "registry_unreachable" | "build_failed" | "repo_config_invalid"
  | "pre_deploy_failed" | "pre_deploy_timeout"
  | "image_not_found" | "image_access_denied" | "image_gone"
  | "missing_variable" | "start_command_wrong" | "app_crashed"
  | "listens_on_other_port" | "listens_on_localhost" | "no_answer" | "health_path_missing" | "health_path_error"
  | "unknown";

/** Where the fix is: the app's build settings, its port or health path, the environment's variables, its memory, or simply another try. */
export type FailureFix =
  | { action: "settings"; field: "build" | "dockerfile" | "image" | "port" | "health" | "root" | "pre_deploy"; label: string }
  | { action: "variables"; label: string; variable?: string }
  | { action: "scaling"; label: string }
  | { action: "deploy_again"; label: string };

export interface FailureExplanation {
  cause: FailureCause;
  stage: FailureStage;
  /** One sentence, no jargon: "package.json has no \"build\" script". */
  title: string;
  /** What to do about it, one or two sentences. */
  detail: string;
  /** The output line that shows it, as printed (trimmed, at most 240 characters), when there is one. */
  evidence: string | null;
  fix: FailureFix | null;
}

export interface FailureInput {
  reason: string | null;
  /** The end of the app's own output (health failures) as the server reported it. */
  logTail?: string | null;
  /** The newest build and app output lines, oldest first. */
  lines?: readonly string[];
  port: number;
  healthPath: string;
  /** "image" builds nothing on the server. */
  buildMode: string;
}

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
const clean = (s: string) => s.replace(ANSI, "").replace(/\r/g, "").trim();
const clip = (s: string) => (s.length > 240 ? `${s.slice(0, 237)}…` : s);
const ERRORISH = /\b(error|failed|fatal|panic|exception|cannot|could not|not found|denied|killed)\b/i;
/** Lines that are Docker's or npm's own bookkeeping, never the cause. */
const NOISE = /^(---> |Step \d+\/\d+ :|Removing intermediate container|ERROR: The command '|npm (ERR!|error) (A complete log|Log files|code |errno |path |command |signal |workspace |location |\s*$))|^npm (ERR!|error)\s*$/;

function lastMatch(lines: readonly string[], re: RegExp): { line: string; m: RegExpExecArray } | null {
  for (let i = lines.length - 1; i >= 0; i--) { const m = re.exec(lines[i]); if (m) return { line: lines[i], m }; }
  return null;
}

/** Words that look like variable names in log lines but never are one. */
const NOT_VARIABLES = new Set(["ERROR", "ERR", "WARN", "WARNING", "INFO", "DEBUG", "FATAL", "TRACE", "HTTP", "HTTPS", "URL", "API", "JSON", "SQL", "TLS", "SSL", "UTF", "NODE", "PORT"]);
function lastVariable(lines: readonly string[], re: RegExp): { line: string; m: RegExpExecArray } | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = re.exec(lines[i]);
    const name = m ? (m[1] ?? m[2] ?? m[3] ?? m[4]) : null;
    if (m && name && !NOT_VARIABLES.has(name)) return { line: lines[i], m };
  }
  return null;
}

function lastErrorLine(lines: readonly string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) if (ERRORISH.test(lines[i]) && !NOISE.test(lines[i])) return lines[i];
  return null;
}

function stageOf(reason: string): FailureStage {
  if (/^build failed|^build finished without/i.test(reason)) return "build";
  if (/^pull failed|no longer on the server/i.test(reason)) return "download";
  if (/^pre-deploy command/i.test(reason)) return "pre_deploy";
  if (/^(create|start) failed/i.test(reason)) return "start";
  return "health";
}

/** The port an app says it listens on, from lines like "listening on port 3000", "http://localhost:5173", "0.0.0.0:8000". */
export function announcedPort(lines: readonly string[]): { port: number; localOnly: boolean; line: string } | null {
  const re = /(?:listen\w*|running|started|serving|ready|bound|available|local:|network:)[^\n]*?(?:(?:https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::\]|::|\*)?:(\d{2,5})\b|\bport\s*:?\s*(\d{2,5})\b)/i;
  const hit = lastMatch(lines, re);
  if (!hit) return null;
  const port = Number(hit.m[2] ?? hit.m[3]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { port, // "Local: http://localhost:3000" (Next.js, Vite) is only a hint for the reader; "listening on 127.0.0.1" binds there.
  localOnly: (hit.m[1] === "localhost" || hit.m[1] === "127.0.0.1") && /listen|bound|bind/i.test(hit.line), line: hit.line };
}

export function explainFailure(input: FailureInput): FailureExplanation | null {
  const reason = clean(input.reason ?? "");
  if (!reason) return null;
  const lines = [...(input.lines ?? []), ...(input.logTail ? input.logTail.split("\n") : [])].map(clean).filter(Boolean).slice(-400);
  const all = [reason, ...lines];
  const stage = stageOf(reason);
  const out = (cause: FailureCause, title: string, detail: string, evidence: string | null, fix: FailureFix | null): FailureExplanation =>
    ({ cause, stage, title, detail, evidence: evidence ? clip(evidence) : null, fix });
  const find = (re: RegExp) => lastMatch(all, re);

  // Out of memory looks the same in every stage: Node's heap message, or the kernel killing the process (code 137).
  const oom = find(/JavaScript heap out of memory|Allocation failed - |exited with code 137|code:? 137\b|\(code 137\)|\bOOMKilled\b|^Killed$/i);
  if (oom) {
    return stage === "build"
      ? out("out_of_memory", "The server ran out of memory during the build", "The build needed more memory than the server had free. Building again when fewer apps are building, or moving the app to a server with more memory, fixes it.", oom.line, { action: "deploy_again", label: "Deploy again" })
      : out("out_of_memory", "The app ran out of memory and was stopped", "Raise the memory each copy may use, or find what grows in memory on startup.", oom.line, { action: "scaling", label: "Raise the memory limit" });
  }

  if (stage === "build") {
    const config = find(/v19\.json: (.+)$/);
    if (config) return out("repo_config_invalid", "v19.json in the repository isn't valid", `The build stopped before it started: v19.json ${config.m[1]} Fix the file, commit it and deploy again; or remove it to use the app's Settings.`, config.line, null);
    const script = find(/Missing script:?\s*"?([\w:.-]+)"?|missing script:?\s*([\w:.-]+)/i);
    if (script) {
      const name = script.m[1] ?? script.m[2];
      return out("missing_script", `package.json has no "${name}" script`, `The build runs "npm run ${name}". Add that script to package.json, or set the build command to what your project actually runs.`, script.line, { action: "settings", field: "build", label: "Set the build command" });
    }
    const lock = find(/can only install packages when your package\.json and package-lock\.json[^\n]*in sync|ERR_PNPM_OUTDATED_LOCKFILE|lockfile (would have been|needs to be) (modified|updated)|--frozen-lockfile|YN0028/i);
    if (lock) return out("lockfile_out_of_sync", "package.json and the lockfile disagree", "Run the install on your machine (for example npm install), commit the updated lockfile and deploy again.", lock.line, null);
    const mod = find(/Cannot find module '([^']+)'|Module not found: (?:Error: )?Can't resolve '([^']+)'|Cannot find package '([^']+)'|ERR_MODULE_NOT_FOUND[^\n]*'([^']+)'/);
    if (mod) {
      const name = mod.m[1] ?? mod.m[2] ?? mod.m[3] ?? mod.m[4];
      const local = /^[./]/.test(name);
      return out("module_not_found", local ? `The code imports ${name}, which isn't in the repository` : `The code imports "${name}", which isn't installed`,
        local ? "Check the file name and its upper and lower case (the server's file system tells them apart), commit the file, and deploy again." : `Add "${name}" to the dependencies in package.json, commit the lockfile, and deploy again.`, mod.line, null);
    }
    const compile = find(/Type error:|error TS\d{3,5}:|Failed to compile|SyntaxError:|Build error occurred|ERROR in |\[vite\]:? .*error|error during build/i);
    if (compile) {
      // The line after "Failed to compile" / "Type error:" usually names the file; prefer the most specific line.
      const specific = lastMatch(all, /^(\.?\/?[\w@./-]+\.(?:tsx?|jsx?|mjs|cjs|vue|svelte|css|scss))(:\d+(:\d+)?)?\b|Type error: .+|error TS\d{3,5}: .+/) ?? compile;
      return out("compile_error", "The code doesn't compile", "Fix the error shown in the code and push again; the server builds exactly what is committed.", specific.line, null);
    }
    const dockerfile = find(/Cannot locate specified Dockerfile|unable to prepare context|failed to read dockerfile|open (?:\S*\/)?Dockerfile[^\n]*no such file/i);
    if (dockerfile) return out("dockerfile_not_found", "The Dockerfile isn't where the settings say", "Point the Dockerfile path at the file in the repository (relative to its top folder), or switch the build to Automatic.", dockerfile.line, { action: "settings", field: "dockerfile", label: "Change the Dockerfile path" });
    const copy = find(/COPY failed[^\n]*|failed to compute cache key[^\n]*not found|ADD failed[^\n]*/i);
    if (copy) return out("file_not_in_repo", "A file the build copies isn't in the repository", "Commit the file, or check the root directory if the app lives in a folder of the repository.", copy.line, { action: "settings", field: "root", label: "Check the root directory" });
    const fetchFailed = find(/request to https?:\/\/\S+ failed, reason: .*certificate/i) ?? find(/unable to (?:get local issuer|verify the first) certificate|SELF_SIGNED_CERT_IN_CHAIN|CERT_HAS_EXPIRED/i);
    if (fetchFailed) {
      return out("registry_unreachable", "The package registry's certificate wasn't trusted on the server", "Something on the server's network answers HTTPS with its own certificate (usually a proxy), so the install refuses the registry. Let the server reach the registry directly, or give the build that proxy's certificate.", fetchFailed.line, null);
    }
    const net = find(/\b(ETIMEDOUT|ECONNRESET|EAI_AGAIN|ENOTFOUND|ECONNREFUSED|socket hang up|network timeout|TLS handshake timeout|429 Too Many Requests|503 Service Unavailable)\b|request to https?:\/\/\S+ failed/i);
    if (net) return out("registry_unreachable", "Downloading packages failed: the registry didn't answer", "This usually passes on its own. Deploy again; the steps that already finished are reused.", net.line, { action: "deploy_again", label: "Deploy again" });
    const step = /^build failed \(a step exited with code (\d+)\): (.+)$/i.exec(reason);
    // The server quotes the step's last line, which is often npm's "A complete log of this run…"; prefer a line that says why.
    const evidence = (step && !NOISE.test(step[2]) ? step[2] : null) ?? lastErrorLine(lines) ?? step?.[2] ?? null;
    return out("build_failed", step ? `The build command failed (exit code ${step[1]})` : "The build failed", "The line below is the build's last word before it stopped. If the build works on your machine, check that the build settings run the same commands.", evidence, input.buildMode === "image" ? null : { action: "settings", field: "build", label: "Check the build settings" });
  }

  if (stage === "download") {
    if (/no longer on the server/i.test(reason)) return out("image_gone", "The server no longer has the image this deploy used", "Deploy the commit again to build it once more.", null, { action: "deploy_again", label: "Deploy again" });
    if (/unauthorized|denied|authentication required|forbidden/i.test(reason)) return out("image_access_denied", "The server isn't allowed to download the image", "Make the image public, or give the server a token that can read it, then deploy again.", reason, { action: "settings", field: "image", label: "Check the image" });
    if (/not found|manifest unknown|no such image|does not exist/i.test(reason)) return out("image_not_found", "That image doesn't exist in the registry", "Check the image repository name and that CI pushed this commit's image.", reason, { action: "settings", field: "image", label: "Check the image" });
    return out("registry_unreachable", "The server couldn't download the image", "If the registry was briefly down, deploying again fixes it.", reason, { action: "deploy_again", label: "Deploy again" });
  }

  const variable = lastVariable(lines, /(?:environment variable|env(?:ironment)? var(?:iable)?|config(?:uration)? (?:key|value))\s*['"`]?([A-Z][A-Z0-9_]{2,})['"`]?\s*(?:is )?(?:missing|required|not set|undefined|must be)|\b([A-Z][A-Z0-9_]{2,})\b[^\n]{0,40}\b(?:is (?:not set|missing|required|undefined)|must be set|environment variable (?:missing|required))|Missing required (?:env(?:ironment)? )?(?:variable|var)s?:?\s*['"`]?([A-Z][A-Z0-9_]{2,})|Environment variable not found:\s*([A-Z][A-Z0-9_]{2,})/);
  if (stage === "pre_deploy") {
    // The new version never started: the command (usually a migration) stopped it. Its own output says why.
    const evidence = lastErrorLine(lines) ?? lines.at(-1) ?? null;
    const fix: FailureFix = { action: "settings", field: "pre_deploy", label: "Check the pre-deploy command" };
    if (variable) {
      const name = variable.m[1] ?? variable.m[2] ?? variable.m[3] ?? variable.m[4];
      return out("missing_variable", `The pre-deploy command needs ${name}, which this environment doesn't set`, `Add ${name} to the environment's variables (or as a secret if it is one), then deploy again. The live version kept serving.`, variable.line, { action: "variables", label: `Add ${name}`, variable: name });
    }
    const timeout = /ran past (\d+) minutes?/i.exec(reason);
    if (timeout) return out("pre_deploy_timeout", `The pre-deploy command didn't finish within ${timeout[1]} minute${timeout[1] === "1" ? "" : "s"}`, "V19 stopped it and kept the live version serving. A command waiting on something (a database lock, a prompt asking a question) never ends; make it run unattended, or allow it more time.", evidence, fix);
    const code = /exit code (\d+)/i.exec(reason);
    if (code) return out("pre_deploy_failed", `The pre-deploy command failed (exit code ${code[1]})`, "The new version wasn't started and the live one keeps serving. Anything the command changed before it stopped stays changed; fix what its output reports and deploy again.", evidence, fix);
    return out("pre_deploy_failed", "The pre-deploy command couldn't start", "The server couldn't run it with the new version; the line below says why.", reason, fix);
  }

  if (stage === "start") return out("unknown", "The server couldn't start the app", "Docker refused to start the container; the line below says why.", reason, null);

  // Health: the app started (or tried to) but never answered as expected.
  const exited = /the app exited \(code (\d+)\)/i.exec(reason);
  if (variable) {
    const name = variable.m[1] ?? variable.m[2] ?? variable.m[3] ?? variable.m[4];
    return out("missing_variable", `The app needs ${name}, which this environment doesn't set`, `Add ${name} to the environment's variables (or as a secret if it is one), then deploy again.`, variable.line, { action: "variables", label: `Add ${name}`, variable: name });
  }
  if (exited) {
    const startMissing = lastMatch(lines, /Cannot find module '([^']+)'|Error: Cannot find module|exec: "?([^":]+)"?: (?:executable file not found|no such file)|sh: \d*:? ?([\w./-]+): not found|command not found/i);
    if (startMissing) return out("start_command_wrong", "The start command points at something that isn't there", "Check the start command (and the build output folder it expects); the line below shows what it tried to run.", startMissing.line, { action: "settings", field: "build", label: "Check the start command" });
    const inUse = lastMatch(lines, /EADDRINUSE|address already in use/i);
    return out("app_crashed", `The app stopped right after starting (exit code ${exited[1]})`, inUse ? "Another process in the container already holds the port. Start one server only." : "Its last output is below. Fix what it reports and deploy again.", inUse?.line ?? lastErrorLine(lines) ?? lines.at(-1) ?? null, null);
  }
  const answered = /health path answered (\d{3})/i.exec(reason);
  if (answered) {
    const code = Number(answered[1]);
    if (code === 404 || code === 405) return out("health_path_missing", `The app has no page at ${input.healthPath} (it answered ${code})`, `V19 checks ${input.healthPath} before sending traffic. Set the health check path to a page that answers 200, such as /.`, reason, { action: "settings", field: "health", label: "Change the health check path" });
    return out("health_path_error", `The app answers ${input.healthPath} with an error (${code})`, "It started but something it needs isn't working. Its last output is below.", lastErrorLine(lines) ?? reason, code === 401 || code === 403 ? { action: "settings", field: "health", label: "Change the health check path" } : null);
  }
  if (/did not answer|no answer/i.test(reason)) {
    const said = announcedPort(lines);
    if (said && said.port !== input.port) return out("listens_on_other_port", `The app listens on port ${said.port}, but V19 sends traffic to ${input.port}`, `Set the port to ${said.port}, or make the app read the PORT variable V19 passes it.`, said.line, { action: "settings", field: "port", label: `Use port ${said.port}` });
    if (said?.localOnly) return out("listens_on_localhost", "The app only listens inside its own container", "It is bound to localhost, so nothing outside can reach it. Bind to 0.0.0.0 (for Next.js: next start -H 0.0.0.0).", said.line, null);
    return out("no_answer", `Nothing answered on port ${input.port}`, `Make sure the app listens on port ${input.port} (it gets it as PORT) on 0.0.0.0, and that it finishes starting within two minutes.`, lastErrorLine(lines), { action: "settings", field: "port", label: "Check the port" });
  }
  return out("unknown", "The deploy failed", "The line below is what the server reported.", reason, null);
}
