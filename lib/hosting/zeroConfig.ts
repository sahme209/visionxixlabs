/**
 * V19 Hosting zero-config builds: look at a repository's files and write the Dockerfile V19 builds it with, so an
 * app needs no Dockerfile of its own. Pure (no I/O). hostingStore.ts adds the result to the source archive it
 * hands the server as `.v19/Dockerfile`, next to the repository.
 *
 * Detected, in this order (the first match in the app's root directory wins):
 *   Dockerfile in the root directory   used as is, built from the root directory
 *   Next.js                            package.json depends on next
 *   Node.js server                     package.json with a start script (or main, or server.js/index.js)
 *   Static site with a build           package.json with a build script (Vite, Create React App, Astro, Angular...)
 *   Python                             requirements.txt, pyproject.toml or Pipfile (Django, FastAPI, Flask or a command)
 *   Go                                 go.mod
 *   Plain static site                  index.html
 * Install, build and start commands can always be overridden per app, in its Settings or in a v19.json in the root
 * directory (the file wins; rules in hostingRepoConfig.ts).
 */

import { appendToTar, readTar, subdirectoryOf } from "@/lib/hosting/tarStrip";
import { DEPLOY_LABEL, MAX_COMMAND_CHARS, REPO_CONFIG_FILE, applyRepoConfig, deployKeys, deployLabelValue, fromFileLabel, parseRepoConfig, type DeployConfig, type FileKey } from "@/lib/hosting/hostingRepoConfig";

export const AUTO_DOCKERFILE = ".v19/Dockerfile";
export { MAX_COMMAND_CHARS };
const ROOT_RE = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._@\/-]{0,200}$/;

export interface AutoBuildSettings { rootDirectory: string; installCommand: string | null; buildCommand: string | null; startCommand: string | null; port: number }
export interface DetectedBuild {
  framework: string;
  /** One line for the build log and the cockpit, e.g. "Next.js 15 · npm · Node 22". */
  summary: string;
  install: string | null; build: string | null; start: string | null;
  dockerfile: string;
  /** Extra files written next to the Dockerfile (e.g. .v19/Caddyfile for static sites). */
  extraFiles: Array<{ name: string; content: string }>;
  /** Commands that came from v19.json in the repository rather than the app's Settings or detection. */
  fromFile?: FileKey[];
  /** Deploy settings from v19.json, carried into the image as the v19.deploy label. */
  deploy?: DeployConfig;
  /** Set when the app has its own Dockerfile: V19 builds with it, using its folder as the build context. */
  repoDockerfile?: string;
}

export function rootDirectoryOk(root: string): boolean {
  return ROOT_RE.test(root) && !root.includes("//");
}
export function commandOk(cmd: string): boolean {
  return cmd.length > 0 && cmd.length <= MAX_COMMAND_CHARS && !/[\u0000-\u001f\u007f]/.test(cmd);
}
export function normalizeRoot(root: string): string {
  const r = root.trim().replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
  return r === "." ? "" : r;
}

/** The repository files detection reads (relative to the repository root). */
export function wantsFile(name: string, root: string): boolean {
  const rel = root ? (name.startsWith(`${root}/`) ? name.slice(root.length + 1) : null) : name;
  if (rel === null) return name === "package.json" || name === "pnpm-workspace.yaml";
  return ["Dockerfile", "package.json", "requirements.txt", "pyproject.toml", "Pipfile", "go.mod", "manage.py", "main.py", "app.py", "server.py", ".nvmrc", ".node-version", ".python-version", "runtime.txt", "index.html", REPO_CONFIG_FILE].includes(rel) || /^[^/]+\/wsgi\.py$/.test(rel) || /^(app|src)\/main\.py$/.test(rel);
}

interface Pkg { name?: string; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; engines?: { node?: string }; packageManager?: string; main?: string; workspaces?: unknown }

function json<T>(text: string | undefined): T | null {
  if (!text) return null;
  try { const v = JSON.parse(text) as unknown; return v && typeof v === "object" ? (v as T) : null; } catch { return null; }
}

const q = (s: string) => JSON.stringify(s);
const shell = (cmd: string) => `["sh", "-c", ${q(cmd)}]`;

function nodeMajor(pkg: Pkg | null, files: Map<string, string>, root: string): number {
  const p = (n: string) => files.get(root ? `${root}/${n}` : n);
  const text = (p(".nvmrc") ?? p(".node-version") ?? pkg?.engines?.node ?? "").trim();
  const m = /(\d{2})/.exec(text);
  const v = m ? Number(m[1]) : 22;
  return [18, 20, 22, 24].includes(v) ? v : v > 24 ? 24 : 22;
}

type Pm = { name: "npm" | "pnpm" | "yarn" | "bun"; install: string; run: (script: string) => string; lockfiles: string[] };

function packageManager(names: Set<string>, root: string, pkg: Pkg | null, rootPkg: Pkg | null): Pm {
  const has = (f: string) => names.has(root ? `${root}/${f}` : f) || names.has(f);
  const declared = (pkg?.packageManager ?? rootPkg?.packageManager ?? "").split("@")[0];
  if (declared === "pnpm" || has("pnpm-lock.yaml")) return { name: "pnpm", install: has("pnpm-lock.yaml") ? "corepack enable && pnpm install --frozen-lockfile" : "corepack enable && pnpm install", run: (s) => `pnpm run ${s}`, lockfiles: ["pnpm-lock.yaml"] };
  if (declared === "bun" || has("bun.lockb") || has("bun.lock")) return { name: "bun", install: "bun install", run: (s) => `bun run ${s}`, lockfiles: ["bun.lockb", "bun.lock"] };
  if (declared === "yarn" || has("yarn.lock")) {
    const berry = /^yarn@[2-9]/.test(pkg?.packageManager ?? rootPkg?.packageManager ?? "") || has(".yarnrc.yml");
    return { name: "yarn", install: berry ? "corepack enable && yarn install --immutable" : "corepack enable && yarn install --frozen-lockfile", run: (s) => `yarn run ${s}`, lockfiles: ["yarn.lock"] };
  }
  return { name: "npm", install: has("package-lock.json") ? "npm ci" : "npm install", run: (s) => `npm run ${s}`, lockfiles: ["package-lock.json"] };
}

/** Joins Dockerfile lines, dropping WORKDIR lines that would not change the working directory. */
function dockerfile(lines: string[]): string {
  let cwd = "";
  const out = lines.filter((l) => {
    if (/^FROM\s/.test(l)) { cwd = ""; return true; }
    const m = /^WORKDIR (.+)$/.exec(l);
    if (!m) return true;
    if (m[1] === cwd) return false;
    cwd = m[1];
    return true;
  });
  return `${out.join("\n")}\n`;
}

function header(summary: string): string {
  return `# Generated by V19 Hosting (zero-config): ${summary}\n# Add your own Dockerfile and switch the app's build to "Dockerfile" to take full control.\n`;
}

/** The build argument the server sets to the previous build of the same environment, when it has one. */
export const BUILD_CACHE_ARG = "V19_BUILD_CACHE";
/** Label on an image whose framework cache the next build may start from (value: the cache folder in the image). */
export const BUILD_CACHE_LABEL = "v19.build-cache";

/** Install dependencies from the manifest and lockfile alone, then copy the rest, so a code-only change reuses the install. */
function installFirst(lines: string[], opts: { root: string; names: Set<string>; pm: Pm; install: string; workspace: boolean }, dir: string): void {
  const manifests = opts.workspace ? [] : ["package.json", ...opts.pm.lockfiles, ".npmrc", ".yarnrc.yml"].map((f) => (opts.root ? `${opts.root}/${f}` : f)).filter((f) => opts.names.has(f));
  if (!manifests.length) { lines.push("COPY . /app", `WORKDIR ${dir}`, `RUN ${shell(opts.install)}`); return; }
  lines.push(`WORKDIR ${dir}`);
  for (const f of manifests) lines.push(`COPY ${q(f)} ${q(`${dir}/`)}`);
  lines.push(`RUN ${shell(opts.install)}`, "WORKDIR /app", "COPY . /app", `WORKDIR ${dir}`);
}

function nodeDockerfile(opts: { summary: string; image: string; root: string; names: Set<string>; pm: Pm; install: string; build: string | null; start: string; port: number; workspace: boolean; env?: string[]; frameworkCache?: string }): string {
  const dir = opts.root ? `/app/${opts.root}` : "/app";
  const cacheDir = opts.frameworkCache && opts.build ? `${dir}/${opts.frameworkCache}` : null;
  const lines = [header(opts.summary)];
  // The framework's own cache from the previous build of this environment (the server passes that image); on a
  // first build, or after "Clear build cache", the base image stands in and the cache starts empty.
  if (cacheDir) lines.push(`ARG ${BUILD_CACHE_ARG}=${opts.image}`, `FROM \${${BUILD_CACHE_ARG}} AS v19-cache`, `RUN ${shell(`mkdir -p ${cacheDir}`)}`, "");
  lines.push(`FROM ${opts.image}`, "WORKDIR /app", "ENV NEXT_TELEMETRY_DISABLED=1 CI=1");
  installFirst(lines, opts, dir);
  if (cacheDir) lines.push(`COPY --from=v19-cache ${q(cacheDir)} ${q(cacheDir)}`);
  if (opts.build) lines.push(`RUN ${shell(opts.build)}`);
  if (cacheDir) lines.push(`LABEL ${BUILD_CACHE_LABEL}=${q(cacheDir)}`);
  lines.push(`ENV NODE_ENV=production PORT=${opts.port} HOSTNAME=0.0.0.0${opts.env?.length ? ` ${opts.env.join(" ")}` : ""}`, `EXPOSE ${opts.port}`, `CMD ${shell(opts.start)}`);
  return dockerfile(lines);
}

function staticDockerfile(opts: { summary: string; builder: string | null; root: string; outDir: string; port: number; install?: string; build?: string | null; names: Set<string>; pm?: Pm; workspace?: boolean }): { dockerfile: string; caddy: string } {
  const dir = opts.root ? `/app/${opts.root}` : "/app";
  const lines = [header(opts.summary)];
  if (opts.builder && opts.pm && opts.install) {
    lines.push(`FROM ${opts.builder} AS build`, "WORKDIR /app", "ENV CI=1");
    installFirst(lines, { root: opts.root, names: opts.names, pm: opts.pm, install: opts.install, workspace: Boolean(opts.workspace) }, dir);
    if (opts.build) lines.push(`RUN ${shell(opts.build)}`);
    lines.push("", "FROM caddy:2-alpine", `COPY --from=build ${q(`${dir}/${opts.outDir}`.replace(/\/\.?$/, ""))} /srv`);
  } else {
    lines.push("FROM caddy:2-alpine", `COPY ${q(opts.root ? `${opts.root}/` : ".")} /srv`);
  }
  lines.push("COPY .v19/Caddyfile /etc/caddy/Caddyfile", `ENV PORT=${opts.port}`, `EXPOSE ${opts.port}`, 'CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]');
  // Fingerprinted build output (Vite/Astro/CRA/SvelteKit asset folders, hash in the name) is cached for a year;
  // everything else is revalidated on each visit (cheap: ETag), so a deploy shows up at once.
  // Single-page apps: unknown paths fall back to index.html; real files still win.
  const hashed = String.raw`^/(assets|_astro|static|_app/immutable)/.*[.-][A-Za-z0-9_-]{8,}\.(js|mjs|css|woff2?|ttf|png|jpe?g|gif|svg|webp|avif|ico)$`;
  const caddy = [
    "{", "\tadmin off", "\tauto_https off", "}", ":{$PORT}", "root * /srv", "encode zstd gzip",
    `@hashed path_regexp ${hashed}`, `@fresh not path_regexp ${hashed}`,
    'header @hashed Cache-Control "public, max-age=31536000, immutable"', 'header @fresh Cache-Control "public, max-age=0, must-revalidate"',
    "try_files {path} {path}/ {path}.html /index.html", "file_server", "",
  ].join("\n");
  return { dockerfile: dockerfile(lines), caddy };
}

function failing(reason: string): DetectedBuild {
  const text = `V19 could not tell how to build this app: ${reason} Add a Dockerfile, or set install, build and start commands in the app's Settings.`;
  return { framework: "unknown", summary: "nothing detected", install: null, build: null, start: null, extraFiles: [], dockerfile: `${header("nothing detected")}FROM alpine:3.20\nRUN ${shell(`echo ${q(text)} >&2; exit 1`)}\n` };
}

/** A build that stops at once and says what is wrong with v19.json (the failure card quotes the line). */
function failingConfig(problem: string): DetectedBuild {
  // Plain words only: the line is echoed by a shell, and a JSON parse error can quote the file's own text.
  const text = `${REPO_CONFIG_FILE}: ${problem.replace(/"/g, "'").replace(/[$`\\]/g, "")}`;
  return { framework: "unknown", summary: `${REPO_CONFIG_FILE} not valid`, install: null, build: null, start: null, extraFiles: [], dockerfile: `${header(`${REPO_CONFIG_FILE} not valid`)}FROM alpine:3.20\nRUN ${shell(`echo ${q(text)} >&2; exit 1`)}\n` };
}

/**
 * Decide how to build. `names` lists every path in the repository; `files` holds the contents wantsFile asked for.
 * A v19.json in the root directory sets commands for this commit over the app's Settings (hostingRepoConfig.ts).
 */
export function detectBuild(names: string[], files: Map<string, string>, settings: AutoBuildSettings): DetectedBuild {
  const root = normalizeRoot(settings.rootDirectory);
  const text = files.get(root ? `${root}/${REPO_CONFIG_FILE}` : REPO_CONFIG_FILE);
  if (text === undefined) return detectWith(names, files, settings);
  const parsed = parseRepoConfig(text);
  if (!parsed.ok) return failingConfig(parsed.problem);
  const { settings: merged, fromFile: commands } = applyRepoConfig(settings, parsed.config);
  const detected = detectWith(names, files, merged);
  if (detected.framework === "unknown") return detected;
  // The deploy settings apply to an app's own Dockerfile too (any command in the file turns that Dockerfile off).
  const fromFile: FileKey[] = [...commands, ...deployKeys(parsed.config.deploy)];
  const label = fromFileLabel(fromFile);
  const deploy = parsed.config.deploy ? { deploy: parsed.config.deploy } : {};
  if (!label) return { ...detected, ...deploy };
  return { ...detected, summary: `${detected.summary} · ${label}`, fromFile, ...deploy };
}

function detectWith(names: string[], files: Map<string, string>, settings: AutoBuildSettings): DetectedBuild {
  const root = normalizeRoot(settings.rootDirectory);
  const set = new Set(names.map((n) => n.replace(/\/$/, "")));
  const at = (f: string) => (root ? `${root}/${f}` : f);
  const has = (f: string) => set.has(at(f));
  const read = (f: string) => files.get(at(f));
  if (root && ![...set].some((n) => n === root || n.startsWith(`${root}/`))) return failing(`the root directory "${root}" is not in the repository.`);
  const o = { install: settings.installCommand, build: settings.buildCommand, start: settings.startCommand };
  const port = settings.port;

  if (has("Dockerfile") && !o.install && !o.build && !o.start) {
    return { framework: "dockerfile", summary: `Dockerfile in ${root || "the repository root"}`, install: null, build: null, start: null, extraFiles: [], dockerfile: read("Dockerfile") ?? "", repoDockerfile: at("Dockerfile") };
  }

  const pkg = json<Pkg>(read("package.json"));
  const rootPkg = root ? json<Pkg>(files.get("package.json")) : pkg;
  if (pkg) {
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const scripts = pkg.scripts ?? {};
    const pm = packageManager(set, root, pkg, rootPkg);
    const major = nodeMajor(pkg, files, root);
    const workspace = Boolean(root && (rootPkg?.workspaces || set.has("pnpm-workspace.yaml"))) || Boolean(pkg.workspaces);
    const image = pm.name === "bun" ? "oven/bun:1" : `node:${major}-alpine`;
    const install = o.install ?? pm.install;
    if (deps.next) {
      const v = /(\d+)/.exec(String(deps.next))?.[1];
      const build = o.build ?? (scripts.build ? pm.run("build") : "npx next build");
      const start = o.start ?? (scripts.start ? pm.run("start") : `npx next start -p ${port}`);
      const summary = `Next.js${v ? ` ${v}` : ""} · ${pm.name} · Node ${major}`;
      return { framework: "nextjs", summary, install, build, start, extraFiles: [], dockerfile: nodeDockerfile({ summary, image, root, names: set, pm, install, build, start, port, workspace, frameworkCache: ".next/cache" }) };
    }
    const serverStart = o.start ?? (scripts.start ? pm.run("start") : pkg.main ? `node ${pkg.main}` : has("server.js") ? "node server.js" : has("index.js") && !scripts.build ? "node index.js" : null);
    const isStaticTool = ["vite", "react-scripts", "@angular/core", "astro", "@sveltejs/kit", "gatsby", "parcel", "@vue/cli-service"].find((d) => deps[d]);
    if (serverStart && !(isStaticTool && !scripts.start && !o.start)) {
      const build = o.build ?? (scripts.build ? pm.run("build") : null);
      const label = deps.express ? "Express" : deps.fastify ? "Fastify" : deps["@nestjs/core"] ? "NestJS" : deps.hono ? "Hono" : deps["@remix-run/serve"] ? "Remix" : deps.nuxt ? "Nuxt" : "Node.js";
      const summary = `${label} · ${pm.name} · Node ${major}`;
      return { framework: "node", summary, install, build, start: serverStart, extraFiles: [], dockerfile: nodeDockerfile({ summary, image, root, names: set, pm, install, build, start: serverStart, port, workspace }) };
    }
    if (scripts.build || o.build) {
      const outDir = deps["react-scripts"] ? "build" : deps["@angular/core"] ? (pkg.name ? `dist/${pkg.name}/browser` : "dist") : deps.gatsby ? "public" : deps["@sveltejs/kit"] ? "build" : "dist";
      const label = isStaticTool === "vite" ? "Vite" : isStaticTool === "react-scripts" ? "Create React App" : isStaticTool === "@angular/core" ? "Angular" : isStaticTool === "astro" ? "Astro" : isStaticTool === "@sveltejs/kit" ? "SvelteKit (static)" : isStaticTool === "gatsby" ? "Gatsby" : "Static site";
      const build = o.build ?? pm.run("build");
      const summary = `${label} · ${pm.name} · Node ${major} · served from ${outDir}/`;
      const s = staticDockerfile({ summary, builder: image, root, outDir, port, install, build, names: set, pm, workspace });
      return { framework: "static-build", summary, install, build, start: null, extraFiles: [{ name: ".v19/Caddyfile", content: s.caddy }], dockerfile: s.dockerfile };
    }
    return failing("package.json has no start or build script.");
  }

  if (has("requirements.txt") || has("pyproject.toml") || has("Pipfile")) {
    const reqs = `${read("requirements.txt") ?? ""}\n${read("pyproject.toml") ?? ""}\n${read("Pipfile") ?? ""}`.toLowerCase();
    const pyVer = /3\.(1[0-3]|9)/.exec(read(".python-version") ?? read("runtime.txt") ?? "")?.[0] ?? "3.12";
    const install = o.install ?? (has("requirements.txt") ? "pip install --no-cache-dir -r requirements.txt" : has("Pipfile") ? "pip install --no-cache-dir pipenv && pipenv install --system --deploy" : "pip install --no-cache-dir .");
    let start = o.start, label = "Python";
    const extra: string[] = [];
    if (!start) {
      const wsgi = [...set].find((n) => (root ? n.startsWith(`${root}/`) : true) && /(^|\/)[^/]+\/wsgi\.py$/.test(n) && n.split("/").length === (root ? root.split("/").length + 2 : 2));
      if (has("manage.py") && wsgi) {
        const mod = wsgi.split("/").slice(-2, -1)[0];
        label = "Django"; start = `python manage.py migrate --noinput && gunicorn ${mod}.wsgi --bind 0.0.0.0:$PORT --workers 2`;
        if (!reqs.includes("gunicorn")) extra.push("gunicorn");
      } else {
        const candidates = ["main.py", "app.py", "server.py", "app/main.py", "src/main.py"].filter(has);
        const fast = candidates.find((f) => /FastAPI\s*\(/.test(read(f) ?? ""));
        const flask = candidates.find((f) => /Flask\s*\(/.test(read(f) ?? ""));
        const mod = (f: string) => f.replace(/\.py$/, "").replace(/\//g, ".");
        if (fast) { label = "FastAPI"; start = `uvicorn ${mod(fast)}:app --host 0.0.0.0 --port $PORT`; if (!reqs.includes("uvicorn")) extra.push("uvicorn"); }
        else if (flask) { label = "Flask"; start = `gunicorn ${mod(flask)}:app --bind 0.0.0.0:$PORT --workers 2`; if (!reqs.includes("gunicorn")) extra.push("gunicorn"); }
        else if (candidates[0]) start = `python ${candidates[0]}`;
      }
    }
    if (!start) return failing("this Python project has no Django project, FastAPI or Flask app, or main.py.");
    const summary = `${label} · Python ${pyVer}`;
    const dir = root ? `/app/${root}` : "/app";
    const lines = [header(summary), `FROM python:${pyVer}-slim`, "ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1", "WORKDIR /app"];
    if (has("requirements.txt") && !o.install) lines.push(`COPY ${q(at("requirements.txt"))} ${q(`${dir}/`)}`, `WORKDIR ${dir}`, `RUN ${shell(install)}`, "WORKDIR /app", "COPY . /app", `WORKDIR ${dir}`);
    else lines.push("COPY . /app", `WORKDIR ${dir}`, `RUN ${shell(install)}`);
    if (extra.length) lines.push(`RUN ${shell(`pip install --no-cache-dir ${extra.join(" ")}`)}`);
    if (o.build) lines.push(`RUN ${shell(o.build)}`);
    lines.push(`ENV PORT=${port}`, `EXPOSE ${port}`, `CMD ${shell(start)}`);
    return { framework: label.toLowerCase(), summary, install, build: o.build, start, extraFiles: [], dockerfile: dockerfile(lines) };
  }

  if (has("go.mod")) {
    const goVer = /^go (\d+\.\d+)/m.exec(read("go.mod") ?? "")?.[1] ?? "1.23";
    const summary = `Go ${goVer}`;
    const dir = root ? `/src/${root}` : "/src";
    const build = o.build ?? "CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/app .";
    const start = o.start ?? "/app";
    const lines = [header(summary), `FROM golang:${goVer}-alpine AS build`, "WORKDIR /src", `COPY ${q(at("go.mod"))} ${has("go.sum") ? `${q(at("go.sum"))} ` : ""}${q(`${dir}/`)}`, `WORKDIR ${dir}`, `RUN ${shell(o.install ?? "go mod download")}`, "WORKDIR /src", "COPY . /src", `WORKDIR ${dir}`, `RUN ${shell(build)}`,
      "", "FROM alpine:3.20", "RUN apk add --no-cache ca-certificates && adduser -D -H app", "COPY --from=build /out/app /app", "USER app", `ENV PORT=${port}`, `EXPOSE ${port}`, `CMD ${start === "/app" ? '["/app"]' : shell(start)}`];
    return { framework: "go", summary, install: o.install ?? "go mod download", build, start, extraFiles: [], dockerfile: dockerfile(lines) };
  }

  if (has("index.html")) {
    const summary = `Static site · ${root || "repository root"}`;
    const s = staticDockerfile({ summary, builder: null, root, outDir: ".", port, names: set });
    return { framework: "static", summary, install: null, build: null, start: null, extraFiles: [{ name: ".v19/Caddyfile", content: s.caddy }], dockerfile: s.dockerfile };
  }

  if (o.start) {
    const summary = "Custom commands";
    const lines = [header(summary), "FROM node:22-bookworm-slim", "RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip ca-certificates && rm -rf /var/lib/apt/lists/*", "WORKDIR /app", "COPY . /app", `WORKDIR ${root ? `/app/${root}` : "/app"}`];
    if (o.install) lines.push(`RUN ${shell(o.install)}`);
    if (o.build) lines.push(`RUN ${shell(o.build)}`);
    lines.push(`ENV PORT=${port}`, `EXPOSE ${port}`, `CMD ${shell(o.start)}`);
    return { framework: "custom", summary, install: o.install, build: o.build, start: o.start, extraFiles: [], dockerfile: dockerfile(lines) };
  }

  return failing(`no package.json, requirements.txt, pyproject.toml, go.mod or index.html in ${root || "the repository root"}.`);
}

/** The Dockerfile with a label naming what V19 detected, so the build log shows it ("Step 2/9 : LABEL v19.detected=..."). */
export function labelled(build: DetectedBuild): string {
  if (build.repoDockerfile) return build.dockerfile;
  const lines = build.dockerfile.split("\n");
  let last = -1;
  lines.forEach((l, i) => { if (/^FROM\s/i.test(l)) last = i; });
  if (last === -1) return build.dockerfile;
  lines.splice(last + 1, 0, `LABEL v19.detected=${q(build.summary)}`);
  return lines.join("\n");
}

/** The Dockerfile with v19.json's deploy settings as the last line's label, so they land on the final image. */
export function withDeployLabel(dockerfile: string, deploy: DeployConfig | undefined): string {
  if (!deploy) return dockerfile;
  return `${dockerfile.replace(/\n*$/, "")}\nLABEL ${DEPLOY_LABEL}="${deployLabelValue(deploy)}"\n`;
}

/**
 * The build context for an automatic build: the repository with `.v19/Dockerfile` (and any extra files) added.
 * When the app has its own Dockerfile, its folder becomes the context and that Dockerfile is used as is.
 */
export function autoBuildContext(tar: Buffer, settings: AutoBuildSettings): { tar: Buffer; detected: DetectedBuild } {
  const root = normalizeRoot(settings.rootDirectory);
  const { names, files } = readTar(tar, (n) => wantsFile(n, root));
  const detected = detectBuild(names, files, settings);
  if (detected.repoDockerfile) {
    const context = root ? subdirectoryOf(tar, root) : tar;
    return { tar: appendToTar(context, [{ name: AUTO_DOCKERFILE, content: withDeployLabel(detected.dockerfile, detected.deploy) }]), detected };
  }
  return { tar: appendToTar(tar, [{ name: AUTO_DOCKERFILE, content: withDeployLabel(labelled(detected), detected.deploy) }, ...detected.extraFiles]), detected };
}
