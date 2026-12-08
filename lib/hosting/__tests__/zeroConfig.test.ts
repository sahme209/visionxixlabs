import { describe, expect, it } from "vitest";
import { createTar, listTar, readTar, subdirectoryOf } from "../tarStrip";
import { AUTO_DOCKERFILE, autoBuildContext, BUILD_CACHE_ARG, BUILD_CACHE_LABEL, commandOk, detectBuild, labelled, rootDirectoryOk, type AutoBuildSettings } from "../zeroConfig";

const base: AutoBuildSettings = { rootDirectory: "", installCommand: null, buildCommand: null, startCommand: null, port: 3000 };
const pkg = (p: object) => JSON.stringify(p);
function detect(files: Record<string, string>, settings: Partial<AutoBuildSettings> = {}) {
  return detectBuild(Object.keys(files), new Map(Object.entries(files)), { ...base, ...settings });
}

describe("detectBuild", () => {
  it("builds Next.js with the lockfile's package manager and caches dependencies", () => {
    const d = detect({ "package.json": pkg({ dependencies: { next: "15.1.0" }, scripts: { build: "next build", start: "next start" } }), "pnpm-lock.yaml": "", ".nvmrc": "20" });
    expect(d.framework).toBe("nextjs");
    expect(d.summary).toBe("Next.js 15 · pnpm · Node 20");
    expect(d.dockerfile).toContain("FROM node:20-alpine");
    expect(d.dockerfile).toContain('COPY "package.json" "/app/"');
    expect(d.dockerfile.indexOf('RUN ["sh", "-c", "corepack enable && pnpm install --frozen-lockfile"]')).toBeLessThan(d.dockerfile.indexOf("COPY . /app"));
    expect(d.dockerfile).toContain('CMD ["sh", "-c", "pnpm run start"]');
  });
  it("starts a Next.js build from the previous build's .next/cache", () => {
    const d = detect({ "package.json": pkg({ dependencies: { next: "15.1.0" }, scripts: { build: "next build", start: "next start" } }), "package-lock.json": "{}" });
    const lines = d.dockerfile.split("\n");
    expect(lines).toContain(`ARG ${BUILD_CACHE_ARG}=node:22-alpine`);
    expect(lines).toContain(`FROM \${${BUILD_CACHE_ARG}} AS v19-cache`);
    const copy = lines.indexOf('COPY --from=v19-cache "/app/.next/cache" "/app/.next/cache"');
    expect(copy).toBeGreaterThan(lines.indexOf("COPY . /app"));
    expect(copy).toBeLessThan(lines.indexOf('RUN ["sh", "-c", "npm run build"]'));
    expect(lines).toContain(`LABEL ${BUILD_CACHE_LABEL}="/app/.next/cache"`);
    // The detected-framework label still lands in the final stage, not the cache stage.
    const final = labelled(d).split("\n");
    expect(final.indexOf("LABEL v19.detected=\"Next.js 15 · npm · Node 22\"")).toBe(final.indexOf("FROM node:22-alpine") + 1);
  });
  it("keeps the Next.js cache inside the app's folder in a monorepo", () => {
    const d = detect({ "package.json": pkg({ workspaces: ["apps/*"] }), "apps/web/package.json": pkg({ dependencies: { next: "15" }, scripts: { build: "next build", start: "next start" } }) }, { rootDirectory: "apps/web" });
    expect(d.dockerfile).toContain('COPY --from=v19-cache "/app/apps/web/.next/cache" "/app/apps/web/.next/cache"');
  });
  it("adds no framework cache to apps that are not Next.js", () => {
    const d = detect({ "package.json": pkg({ dependencies: { express: "4" }, scripts: { start: "node server.js" } }) });
    expect(d.dockerfile).not.toContain(BUILD_CACHE_ARG);
    expect(d.dockerfile).not.toContain(BUILD_CACHE_LABEL);
  });
  it("installs a static site's dependencies before copying the source, so code-only changes reuse them", () => {
    const d = detect({ "package.json": pkg({ devDependencies: { vite: "^6" }, scripts: { build: "vite build" } }), "package-lock.json": "{}" });
    expect(d.dockerfile.indexOf('COPY "package-lock.json" "/app/"')).toBeLessThan(d.dockerfile.indexOf('RUN ["sh", "-c", "npm ci"]'));
    expect(d.dockerfile.indexOf('RUN ["sh", "-c", "npm ci"]')).toBeLessThan(d.dockerfile.indexOf("COPY . /app"));
  });
  it("serves a Vite build with Caddy and a single-page fallback", () => {
    const d = detect({ "package.json": pkg({ devDependencies: { vite: "^6" }, scripts: { build: "vite build" } }), "package-lock.json": "{}" });
    expect(d.framework).toBe("static-build");
    expect(d.summary).toContain("Vite · npm");
    expect(d.dockerfile).toContain('RUN ["sh", "-c", "npm ci"]');
    expect(d.dockerfile).toContain('COPY --from=build "/app/dist" /srv');
    expect(d.extraFiles[0].name).toBe(".v19/Caddyfile");
    expect(d.extraFiles[0].content).toContain("try_files {path} {path}/ {path}.html /index.html");
    expect(d.extraFiles[0].content).toContain('header @hashed Cache-Control "public, max-age=31536000, immutable"');
    expect(d.extraFiles[0].content).toContain('header @fresh Cache-Control "public, max-age=0, must-revalidate"');
  });
  it("runs a Node server from its start script", () => {
    const d = detect({ "package.json": pkg({ dependencies: { express: "4" }, scripts: { start: "node server.js" } }), "yarn.lock": "" });
    expect(d.summary).toBe("Express · yarn · Node 22");
    expect(d.start).toBe("yarn run start");
  });
  it("detects FastAPI, Flask and Django and adds the server they need", () => {
    const fast = detect({ "requirements.txt": "fastapi\n", "main.py": "from fastapi import FastAPI\napp = FastAPI()\n" });
    expect(fast.summary).toBe("FastAPI · Python 3.12");
    expect(fast.start).toBe("uvicorn main:app --host 0.0.0.0 --port $PORT");
    expect(fast.dockerfile).toContain("pip install --no-cache-dir uvicorn");
    const flask = detect({ "requirements.txt": "flask\ngunicorn\n", "app.py": "app = Flask(__name__)" });
    expect(flask.start).toContain("gunicorn app:app");
    expect(flask.dockerfile).not.toContain("pip install --no-cache-dir gunicorn");
    const django = detect({ "requirements.txt": "django\n", "manage.py": "", "shop/wsgi.py": "" });
    expect(django.framework).toBe("django");
    expect(django.start).toContain("gunicorn shop.wsgi");
  });
  it("builds Go into a small image", () => {
    const d = detect({ "go.mod": "module x\n\ngo 1.22\n", "go.sum": "", "main.go": "" });
    expect(d.summary).toBe("Go 1.22");
    expect(d.dockerfile).toContain("FROM golang:1.22-alpine AS build");
    expect(d.dockerfile).toContain('CMD ["/app"]');
  });
  it("serves plain HTML from the root directory", () => {
    const d = detect({ "site/index.html": "<h1>hi</h1>", "README.md": "" }, { rootDirectory: "site" });
    expect(d.framework).toBe("static");
    expect(d.dockerfile).toContain('COPY "site/" /srv');
  });
  it("uses the app's own Dockerfile when there is one, unless commands are set", () => {
    const d = detect({ "apps/api/Dockerfile": "FROM busybox\n", "apps/api/package.json": pkg({ scripts: { start: "node ." } }) }, { rootDirectory: "apps/api" });
    expect(d.repoDockerfile).toBe("apps/api/Dockerfile");
    expect(d.dockerfile).toBe("FROM busybox\n");
    const custom = detect({ Dockerfile: "FROM busybox\n", "package.json": pkg({ scripts: { start: "node ." } }) }, { startCommand: "node server.mjs" });
    expect(custom.repoDockerfile).toBeUndefined();
    expect(custom.start).toBe("node server.mjs");
  });
  it("honors install, build and start overrides", () => {
    const d = detect({ "package.json": pkg({ dependencies: { next: "15" } }) }, { installCommand: "npm i --legacy-peer-deps", buildCommand: "npm run build:prod", startCommand: "node .next/standalone/server.js" });
    expect(d.dockerfile).toContain("npm i --legacy-peer-deps");
    expect(d.dockerfile).toContain("npm run build:prod");
    expect(d.dockerfile).toContain('CMD ["sh", "-c", "node .next/standalone/server.js"]');
  });
  it("quotes commands so they cannot break out of the Dockerfile", () => {
    const d = detect({ "package.json": pkg({ scripts: { start: "x" } }) }, { startCommand: 'echo "hi"\nRUN evil' });
    expect(d.dockerfile.split("\n").filter((l) => l.startsWith("RUN evil"))).toEqual([]);
  });
  it("fails clearly when nothing is recognized or the root directory is missing", () => {
    const none = detect({ "README.md": "" });
    expect(none.framework).toBe("unknown");
    expect(none.dockerfile).toContain("exit 1");
    expect(none.dockerfile).toContain("could not tell how to build this app");
    expect(detect({ "package.json": "{}" }, { rootDirectory: "web" }).dockerfile).toContain('is not in the repository');
  });
});

describe("validation", () => {
  it("accepts folders inside the repository only", () => {
    for (const ok of ["", "apps/web", "packages/@acme/site"]) expect(rootDirectoryOk(ok), ok).toBe(true);
    for (const bad of ["/etc", "../x", "apps/../..", "a//b", "a b"]) expect(rootDirectoryOk(bad), bad).toBe(false);
  });
  it("keeps commands to one bounded line", () => {
    expect(commandOk("npm run build")).toBe(true);
    expect(commandOk("a\nb")).toBe(false);
    expect(commandOk("x".repeat(501))).toBe(false);
  });
});

describe("build context", () => {
  it("adds the generated Dockerfile with a label naming what was detected", () => {
    const tar = createTar([{ name: "package.json", content: pkg({ dependencies: { next: "15" }, scripts: { build: "next build", start: "next start" } }) }, { name: "app/page.tsx", content: "x" }]);
    const { tar: out, detected } = autoBuildContext(tar, base);
    expect(detected.framework).toBe("nextjs");
    const { names, files } = readTar(out, (n) => n === AUTO_DOCKERFILE);
    expect(names).toEqual(["package.json", "app/page.tsx", AUTO_DOCKERFILE]);
    expect(files.get(AUTO_DOCKERFILE)).toContain('LABEL v19.detected="Next.js 15 · npm · Node 22"');
  });
  it("builds a subfolder's own Dockerfile from that folder", () => {
    const tar = createTar([{ name: "README.md", content: "" }, { name: "svc/Dockerfile", content: "FROM busybox\nCOPY main.sh /\n" }, { name: "svc/main.sh", content: "echo" }]);
    const { tar: out } = autoBuildContext(tar, { ...base, rootDirectory: "svc" });
    expect(listTar(out)).toEqual(["Dockerfile", "main.sh", AUTO_DOCKERFILE]);
    expect(readTar(out, (n) => n === AUTO_DOCKERFILE).files.get(AUTO_DOCKERFILE)).toBe("FROM busybox\nCOPY main.sh /\n");
  });
  it("drops entries outside the folder and parent-directory escapes", () => {
    const tar = createTar([{ name: "a/x", content: "1" }, { name: "b/y", content: "2" }, { name: "a/../b/z", content: "3" }]);
    expect(listTar(subdirectoryOf(tar, "a"))).toEqual(["x"]);
  });
  it("labels the final stage of multi-stage Dockerfiles", () => {
    const d = detect({ "go.mod": "go 1.23\n" });
    const lines = labelled(d).split("\n");
    expect(lines[lines.findIndex((l) => l === "FROM alpine:3.20") + 1]).toBe('LABEL v19.detected="Go 1.23"');
  });
});
