"use client";

/** Root directory and install/build/start overrides for zero-config ("Automatic") builds. Empty means detected. */
export interface AutoBuildValue { rootDirectory: string; installCommand: string; buildCommand: string; startCommand: string }

export const EMPTY_AUTO_BUILD: AutoBuildValue = { rootDirectory: "", installCommand: "", buildCommand: "", startCommand: "" };

export function autoBuildPayload(v: AutoBuildValue) {
  return { rootDirectory: v.rootDirectory.trim(), installCommand: v.installCommand.trim() || null, buildCommand: v.buildCommand.trim() || null, startCommand: v.startCommand.trim() || null };
}

export function AutoBuildFields({ value, onChange }: { value: AutoBuildValue; onChange: (v: AutoBuildValue) => void }) {
  const set = (k: keyof AutoBuildValue) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-400">
        V19 looks at each commit and builds it the right way: Next.js, Node servers (Express, Fastify, NestJS, Hono), static sites
        (Vite, Create React App, Astro, Angular, SvelteKit, Gatsby or plain HTML, served with compression and long-lived asset caching),
        Python (Django, FastAPI, Flask) and Go. npm, pnpm, Yarn and Bun are recognized from the lockfile. If the folder has its own
        Dockerfile, V19 builds with it. The build log shows what was detected. Leave a command empty to use the detected one. A <code className="hosting-mono">v19.json</code> in the root directory can set <code className="hosting-mono">installCommand</code>, <code className="hosting-mono">buildCommand</code> and <code className="hosting-mono">startCommand</code> with the code, and also <code className="hosting-mono">preDeployCommand</code>, <code className="hosting-mono">preDeployTimeoutMinutes</code> and <code className="hosting-mono">healthCheckPath</code>; it wins over Settings for that commit, and a rollback to that build uses its values.
      </p>
      <label className="hosting-field" data-fix="root">Root directory (monorepos)<input className="hosting-input hosting-mono" value={value.rootDirectory} onChange={set("rootDirectory")} placeholder="repository root, or e.g. apps/web" /></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="hosting-field">Install command<input className="hosting-input hosting-mono" value={value.installCommand} onChange={set("installCommand")} placeholder="detected" /></label>
        <label className="hosting-field" data-fix="build">Build command<input className="hosting-input hosting-mono" value={value.buildCommand} onChange={set("buildCommand")} placeholder="detected" /></label>
        <label className="hosting-field">Start command<input className="hosting-input hosting-mono" value={value.startCommand} onChange={set("startCommand")} placeholder="detected" /></label>
      </div>
    </div>
  );
}

export function buildSummary(app: { buildMode: string; dockerfilePath: string; imageRepository: string; rootDirectory?: string }): string {
  if (app.buildMode === "auto") return `framework detected automatically${app.rootDirectory ? ` in ${app.rootDirectory}` : ""}`;
  return app.buildMode === "dockerfile" ? `built from ${app.dockerfilePath}` : app.imageRepository;
}
