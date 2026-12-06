"use client";
/**
 * New app: pick a repository, say how it's built and where it runs, then create it and start its first deploy.
 * Opened from /control/hosting/new?repo=<owner/name>&ref=<branch> (V19 Code's "Deploy" link): when the repository
 * is already an app, it opens that app with the deploy dialog ready for the branch instead.
 */
import { AutoBuildFields, autoBuildPayload, EMPTY_AUTO_BUILD, type AutoBuildValue } from "@/components/cockpit/hosting/BuildFields";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api, errorText, SERVER_HEALTH, StatusDot } from "./hostingUi";
import { SetupAssist } from "@/components/cockpit/SetupAssist";
import type { SetupValues } from "@/lib/setupAssist/setupAssist";
import type { Overview } from "./HostingOverview";

const REPO_RE = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const slugOf = (repo: string) => (repo.split("/")[1] ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30).replace(/-+$/, "");

export function NewAppWizard({ initialRepo, initialRef }: { initialRepo: string; initialRef: string }) {
  const router = useRouter();
  const [data, setData] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [repo, setRepo] = useState(initialRepo.toLowerCase());
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [buildMode, setBuildMode] = useState<"auto" | "dockerfile" | "image">("auto");
  const [autoBuild, setAutoBuild] = useState<AutoBuildValue>(EMPTY_AUTO_BUILD);
  const [dockerfilePath, setDockerfilePath] = useState("Dockerfile");
  const [imageRepository, setImageRepository] = useState("");
  const [port, setPort] = useState("3000");
  const [healthPath, setHealthPath] = useState("/");
  const [ref, setRef] = useState(initialRef || "");
  const [previewsEnabled, setPreviewsEnabled] = useState(true);
  const [placements, setPlacements] = useState<Record<string, { on: boolean; serverId: string; domains: string }>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void api<Overview>("/api/control/hosting").then((r) => {
      if (!live) return;
      if (!r.ok) { setLoadError(true); return; }
      setData(r.data);
      const existing = initialRepo && r.data.apps.find((a) => a.repositoryFullName === initialRepo.toLowerCase());
      if (existing) { router.replace(`/control/hosting/apps/${existing.id}${initialRef ? `?deploy=${encodeURIComponent(initialRef)}` : ""}`); return; }
      const servers = r.data.servers.filter((s) => s.status !== "revoked");
      const best = servers.find((s) => s.health === "online") ?? servers[0];
      const first = r.data.environments[0];
      setPlacements(Object.fromEntries(r.data.environments.map((e) => [e.id, { on: e.id === first?.id, serverId: best?.id ?? "", domains: "" }])));
    });
    return () => { live = false; };
  }, [initialRepo, initialRef, router]);

  const effectiveSlug = slugTouched ? slug : slugOf(repo);
  const known = useMemo(() => data?.repositories?.find((r) => r.fullName === repo), [data, repo]);
  const servers = (data?.servers ?? []).filter((s) => s.status !== "revoked");
  const chosen = Object.entries(placements).filter(([, p]) => p.on);

  if (loadError) return <div role="alert" className="cockpit-notice mt-6"><p>Hosting couldn&apos;t be loaded. Refresh to try again.</p></div>;
  if (!data) return <div className="hosting-card mt-8 h-64 animate-pulse" aria-busy="true" aria-label="Loading" />;
  if (!data.canEdit) return <p className="mt-8 text-sm text-zinc-300">Only workspace owners and admins can create apps. Ask one of them, or <Link className="underline" href="/control/hosting">go back to Hosting</Link>.</p>;
  if (servers.length === 0) return (
    <div className="hosting hosting-card mt-8 p-6">
      <p className="text-sm text-zinc-100">Add a server first.</p>
      <p className="mt-1 text-xs text-zinc-400">Apps run on servers you rent. Add one on the Hosting page, run its install command, then come back.</p>
      <Link href="/control/hosting" className="hosting-btn hosting-btn-primary mt-4">Go to Hosting</Link>
    </div>
  );

  async function submit(deployNow: boolean) {
    setBusy(true); setMessage(null);
    const created = await api<{ appId: string }>("/api/control/hosting", { method: "POST", json: {
      action: "create_app", name: name.trim() || undefined, slug: effectiveSlug, repositoryFullName: repo, buildMode, dockerfilePath, imageRepository, ...autoBuildPayload(autoBuild), port: Number(port), healthPath, previewsEnabled,
      previewServerId: chosen[0]?.[1].serverId || undefined,
      placements: chosen.map(([environmentId, p]) => ({ environmentId, serverId: p.serverId, domains: p.domains })),
    } });
    if (!created.ok) { setBusy(false); setMessage(created.message ?? errorText(created.error)); return; }
    const appId = created.data.appId;
    if (deployNow && chosen[0]) {
      const deployed = await api<unknown>(`/api/control/hosting/apps/${appId}/deploy`, { method: "POST", idempotent: true, json: { environmentId: chosen[0][0], ref: ref.trim() || known?.defaultBranch || "main" } });
      if (!deployed.ok) { router.push(`/control/hosting/apps/${appId}?notice=${encodeURIComponent(errorText(deployed.error, "The app was created, but its first deploy didn't start."))}`); return; }
    }
    router.push(`/control/hosting/apps/${appId}`);
  }

  function applyAgent(v: SetupValues) {
    if (typeof v.repositoryFullName === "string") setRepo(v.repositoryFullName);
    if (typeof v.name === "string") setName(v.name);
    if (typeof v.slug === "string") { setSlug(v.slug); setSlugTouched(true); }
    if (typeof v.ref === "string") setRef(v.ref);
    if (v.buildMode === "auto" || v.buildMode === "dockerfile" || v.buildMode === "image") setBuildMode(v.buildMode);
    if (typeof v.dockerfilePath === "string") setDockerfilePath(v.dockerfilePath);
    if (typeof v.imageRepository === "string") setImageRepository(v.imageRepository);
    if (typeof v.port === "number") setPort(String(v.port));
    if (typeof v.healthPath === "string") setHealthPath(v.healthPath);
    if (typeof v.previewsEnabled === "boolean") setPreviewsEnabled(v.previewsEnabled);
    const envIds = Array.isArray(v.environmentIds) ? v.environmentIds.filter((x): x is string => typeof x === "string") : null;
    const serverId = typeof v.serverId === "string" ? v.serverId : null;
    const domains = typeof v.domains === "string" ? v.domains : null;
    if (envIds || serverId || domains) setPlacements((all) => Object.fromEntries(Object.entries(all).map(([id, p]) => {
      const on = envIds ? envIds.includes(id) : p.on;
      return [id, { on, serverId: on && serverId ? serverId : p.serverId, domains: on && domains !== null && envIds?.[0] === id ? domains : p.domains }];
    })));
  }

  const canSubmit = REPO_RE.test(repo) && chosen.length > 0 && chosen.every(([, p]) => p.serverId) && (buildMode === "auto" || (buildMode === "dockerfile" ? dockerfilePath.trim() : imageRepository.trim()));

  return (
    <form className="hosting mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]" onSubmit={(e) => { e.preventDefault(); void submit(true); }}>
      <div className="space-y-6">
        {message && <p role="alert" className="rounded-lg border border-white/10 bg-white/4 p-3 text-sm text-amber-100">{message}</p>}

        <SetupAssist task="hosting_new_app" onApply={applyAgent} options={{
          repositoryFullName: (data.repositories ?? []).map((r) => ({ value: r.fullName, label: `${r.fullName} (default branch ${r.defaultBranch})` })),
          environmentIds: data.environments.map((e) => ({ value: e.id, label: `${e.name} (${e.tier})` })),
          serverId: servers.map((s) => ({ value: s.id, label: `${s.name} (${(SERVER_HEALTH[s.health] ?? SERVER_HEALTH.waiting_for_agent).label.toLowerCase()}${s.facts.architecture ? `, ${s.facts.architecture}` : ""})` })),
        }} />

        <section className="hosting-card space-y-4 p-4" aria-labelledby="new-app-source">
          <h2 id="new-app-source" className="text-sm font-medium">Repository</h2>
          <label className="hosting-field">GitHub repository (owner/name)
            <input className="hosting-input hosting-mono" list="hosting-repos" value={repo} onChange={(e) => setRepo(e.target.value.trim().toLowerCase())} placeholder="acme/web" required autoFocus={!initialRepo} />
            <datalist id="hosting-repos">{(data.repositories ?? []).map((r) => <option key={r.fullName} value={r.fullName} />)}</datalist>
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="hosting-field">Name<input className="hosting-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={repo.split("/")[1] || "Web"} /></label>
            <label className="hosting-field">Short name (used in addresses)<input className="hosting-input hosting-mono" value={effectiveSlug} onChange={(e) => { setSlugTouched(true); setSlug(e.target.value.toLowerCase()); }} /></label>
          </div>
          <label className="hosting-field">Branch or tag to deploy first<input className="hosting-input hosting-mono" value={ref} onChange={(e) => setRef(e.target.value)} placeholder={known?.defaultBranch ?? "main"} /></label>
        </section>

        <section className="hosting-card space-y-4 p-4" aria-labelledby="new-app-build">
          <h2 id="new-app-build" className="text-sm font-medium">Build</h2>
          <div className="hosting-segment" role="group" aria-label="How the app is built">
            <button type="button" aria-pressed={buildMode === "auto"} onClick={() => setBuildMode("auto")}>Automatic</button>
            <button type="button" aria-pressed={buildMode === "dockerfile"} onClick={() => setBuildMode("dockerfile")}>Build from Dockerfile</button>
            <button type="button" aria-pressed={buildMode === "image"} onClick={() => setBuildMode("image")}>Run an image CI built</button>
          </div>
          {buildMode === "auto" ? (
            <AutoBuildFields value={autoBuild} onChange={setAutoBuild} />
          ) : buildMode === "dockerfile" ? (
            <label className="hosting-field">Dockerfile path<input className="hosting-input hosting-mono" value={dockerfilePath} onChange={(e) => setDockerfilePath(e.target.value)} /></label>
          ) : (
            <label className="hosting-field">Image repository (no tag)<input className="hosting-input hosting-mono" value={imageRepository} onChange={(e) => setImageRepository(e.target.value)} placeholder="ghcr.io/acme/web" /></label>
          )}
          <p className="text-xs text-zinc-400">{buildMode !== "image" ? "The server downloads the exact commit and builds it. A commit is built once per server: promoting it or rolling back to it reuses that image." : "Each deploy runs the exact image digest your CI reported for the commit (build-once check)."}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="hosting-field">Port the app listens on<input className="hosting-input" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} /></label>
            <label className="hosting-field">Health check path<input className="hosting-input hosting-mono" value={healthPath} onChange={(e) => setHealthPath(e.target.value)} placeholder="/api/status" /></label>
          </div>
        </section>

        <section className="hosting-card space-y-3 p-4" aria-labelledby="new-app-where">
          <h2 id="new-app-where" className="text-sm font-medium">Where it runs</h2>
          <p className="text-xs text-zinc-400">Choose the environments this app runs in. Each one gets its own HTTPS address right away; add your own domain now or later. Every rule of the environment (approvals, freezes, change tickets) applies to its deploys.</p>
          {data.environments.length === 0 && <p className="text-sm text-amber-100">This workspace has no environments yet. Create one under Deployments → Environments.</p>}
          <ul className="space-y-2">
            {data.environments.map((env) => {
              const p = placements[env.id] ?? { on: false, serverId: "", domains: "" };
              const set = (patch: Partial<typeof p>) => setPlacements((all) => ({ ...all, [env.id]: { ...p, ...patch } }));
              return (
                <li key={env.id} className="hosting-raised p-3">
                  <label className="flex items-center gap-2 text-sm text-zinc-100"><input type="checkbox" checked={p.on} onChange={(e) => set({ on: e.target.checked })} />{env.name}<span className="text-xs text-zinc-500">{env.tier}</span></label>
                  {p.on && <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="hosting-field">Server<select className="hosting-input" value={p.serverId} onChange={(e) => set({ serverId: e.target.value })}>{servers.map((s) => <option key={s.id} value={s.id}>{s.name} ({(SERVER_HEALTH[s.health] ?? SERVER_HEALTH.waiting_for_agent).label.toLowerCase()})</option>)}</select></label>
                    <label className="hosting-field">Your domains (optional)<input className="hosting-input hosting-mono" value={p.domains} onChange={(e) => set({ domains: e.target.value })} placeholder="app.example.com" /></label>
                  </div>}
                </li>
              );
            })}
          </ul>
          <label className="flex items-center gap-2 pt-1 text-sm text-zinc-200"><input type="checkbox" checked={previewsEnabled} onChange={(e) => setPreviewsEnabled(e.target.checked)} />Open a preview for every pull request</label>
          <p className="text-xs text-zinc-400">Previews run on the first environment&apos;s server with that environment&apos;s plain variables and no secrets. They&apos;re removed when the pull request closes. Pull requests from forks never get one.</p>
        </section>
      </div>

      <aside className="space-y-3 lg:sticky lg:top-20 lg:self-start">
        <div className="hosting-card p-4 text-sm">
          <p className="hosting-eyebrow">Summary</p>
          <p className="hosting-mono mt-2 truncate text-zinc-100">{repo || "owner/name"}</p>
          <p className="mt-1 text-xs text-zinc-400">{buildMode === "auto" ? `Framework detected automatically${autoBuild.rootDirectory.trim() ? ` in ${autoBuild.rootDirectory.trim()}` : ""}` : buildMode === "dockerfile" ? `Built from ${dockerfilePath || "Dockerfile"}` : imageRepository || "Prebuilt image"} · port {port || "?"}</p>
          <ul className="mt-3 space-y-1 text-xs">
            {chosen.length === 0 ? <li className="text-zinc-500">No environment chosen</li> : chosen.map(([id, p]) => {
              const env = data.environments.find((e) => e.id === id); const server = servers.find((s) => s.id === p.serverId);
              return <li key={id} className="flex items-center gap-2 text-zinc-300"><StatusDot tone={server?.health === "online" ? "ok" : "warn"} />{env?.name} on {server?.name ?? "?"}</li>;
            })}
          </ul>
          {chosen[0] && <p className="mt-3 text-xs text-zinc-400">First deploy: <span className="hosting-mono text-zinc-200">{ref.trim() || known?.defaultBranch || "main"}</span> to {data.environments.find((e) => e.id === chosen[0][0])?.name}.</p>}
        </div>
        <button type="submit" disabled={busy || !canSubmit} className="hosting-btn hosting-btn-primary w-full">{busy ? "Working…" : "Create and deploy"}</button>
        <button type="button" disabled={busy || !canSubmit} className="hosting-btn w-full" onClick={() => void submit(false)}>Create without deploying</button>
        <p className="text-[12px] leading-4 text-zinc-500">GitHub must be connected for this workspace so V19 can read the commit. Secrets can be attached on the app&apos;s Environment tab.</p>
      </aside>
    </form>
  );
}
