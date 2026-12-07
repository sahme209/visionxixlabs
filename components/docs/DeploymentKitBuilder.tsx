"use client";

import { useEffect, useMemo, useState } from "react";
import {
  buildDeploymentKit,
  EMPTY_KIT_SETTINGS,
  KIT_TOOLS,
  type KitChip,
  type KitRelease,
  type KitSettings,
  type KitStep,
  type KitToggle,
  type KitTool,
} from "@/lib/desktop/deploymentKit";

type ReleaseState = { status: "loading" } | { status: "ready"; release: KitRelease } | { status: "unavailable" };

const field = "w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-zinc-300";
const label = "mb-1.5 block text-[12px] font-medium text-zinc-300";

function newUuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().toUpperCase();
  return "00000000-0000-4000-8000-000000000000";
}

function formatDate(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function Segmented<T extends string>({ name, value, options, onChange }: { name: string; value: T; options: Array<{ id: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={name} className="inline-flex rounded-md border border-white/10 bg-black/30 p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`rounded px-2.5 py-1 text-[12px] transition-colors focus-visible:outline-2 focus-visible:outline-zinc-300 ${value === o.id ? "bg-white text-black" : "text-zinc-300 hover:text-white"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function StepCard({ step, index, onCopied }: { step: KitStep; index: number; onCopied: (msg: string) => void }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(step.code);
      setCopied(true);
      onCopied(`${step.title} copied`);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      onCopied("Copy was blocked by the browser. Select the text and copy it instead.");
    }
  }
  function download() {
    if (!step.file) return;
    const url = URL.createObjectURL(new Blob([step.file.content], { type: step.file.mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = step.file.name;
    a.click();
    URL.revokeObjectURL(url);
    onCopied(`${step.file.name} downloaded`);
  }
  return (
    <li className="rounded-xl border border-white/8 bg-white/[0.02] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] tabular-nums text-zinc-500">Step {index + 1}</p>
          <h4 className="text-[14px] font-medium text-white">{step.title}</h4>
          <p className="mt-1 max-w-[60ch] text-[12.5px] leading-relaxed text-zinc-400">{step.where}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {step.file && (
            <button type="button" onClick={download} className="rounded-md bg-white px-3 py-1.5 text-[12px] font-medium text-black hover:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300">
              Download {step.file.name}
            </button>
          )}
          <button type="button" onClick={copy} className="rounded-md border border-white/15 px-3 py-1.5 text-[12px] text-zinc-100 hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300">
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      <pre tabIndex={0} aria-label={`${step.title}, ${step.language}`} className="mt-3 max-h-80 overflow-auto rounded-lg border border-white/6 bg-black/40 p-3 text-[12px] leading-relaxed text-zinc-200 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-zinc-300">
        <code className="font-mono whitespace-pre-wrap wrap-anywhere">{step.code}</code>
      </pre>
    </li>
  );
}

export function DeploymentKitBuilder() {
  const [tool, setTool] = useState<KitTool>("intune-windows");
  const [chip, setChip] = useState<KitChip>("apple-silicon");
  const [settings, setSettings] = useState<KitSettings>(EMPTY_KIT_SETTINGS);
  const [release, setRelease] = useState<ReleaseState>({ status: "loading" });
  const [announcement, setAnnouncement] = useState("");
  const [uuids] = useState(() => ({ profile: newUuid(), payload: newUuid() }));

  useEffect(() => {
    let cancelled = false;
    fetch("/api/desktop/release-manifest")
      .then(async (r) => {
        if (!r.ok) throw new Error("unavailable");
        const body = await r.json();
        if (body?.ok !== true || !body.data?.tag) throw new Error("unavailable");
        if (!cancelled) setRelease({ status: "ready", release: body.data as KitRelease });
      })
      .catch(() => { if (!cancelled) setRelease({ status: "unavailable" }); });
    return () => { cancelled = true; };
  }, []);

  const kit = useMemo(
    () => buildDeploymentKit({ tool, chip, settings, release: release.status === "ready" ? release.release : null, uuids }),
    [tool, chip, settings, release, uuids],
  );
  const isMac = KIT_TOOLS.find((t) => t.id === tool)?.platform === "macOS";
  const hasErrors = Object.keys(kit.errors).length > 0;
  const set = <K extends keyof KitSettings>(key: K) => (value: KitSettings[K]) => setSettings((s) => ({ ...s, [key]: value }));
  const toggleOptions: Array<{ id: KitToggle; label: string }> = [{ id: "unset", label: "Leave as is" }, { id: "on", label: "On" }, { id: "off", label: "Off" }];
  const published = release.status === "ready" ? formatDate(release.release.publishedAt) : null;

  return (
    <section aria-labelledby="kit-title" className="my-8 rounded-2xl border border-white/10 bg-white/[0.015] p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="kit-title" className="text-[18px] font-medium tracking-[-0.02em] text-white">Build your deployment kit</h2>
        <p className="text-[12px] text-zinc-400" aria-live="polite">
          {release.status === "loading" && "Checking the latest release…"}
          {release.status === "ready" && (kit.versionKnown ? <>Release <span className="text-zinc-200">{kit.version}</span>{published ? `, published ${published}` : ""}</> : "Latest release has an unusual tag; commands show <version>.")}
          {release.status === "unavailable" && "Couldn't reach the release list. Commands show <version>; replace it with the version on the download page."}
        </p>
      </div>
      <p className="mt-1 max-w-[70ch] text-[13px] text-zinc-400">Pick your tool and settings. Every command below updates as you type and uses the current release&apos;s exact file names. Nothing you type leaves this page.</p>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-5">
          <fieldset>
            <legend className={label}>Deploy with</legend>
            <div className="flex flex-wrap gap-2">
              {KIT_TOOLS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={tool === t.id}
                  onClick={() => setTool(t.id)}
                  className={`rounded-lg border px-3 py-2 text-left text-[12.5px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 ${tool === t.id ? "border-white bg-white text-black" : "border-white/10 text-zinc-200 hover:border-white/25"}`}
                >
                  <span className="block font-medium">{t.label}</span>
                  <span className={`block text-[11px] ${tool === t.id ? "text-zinc-600" : "text-zinc-500"}`}>{t.platform}</span>
                </button>
              ))}
            </div>
          </fieldset>
          {isMac && (
            <div>
              <span className={label}>Mac chip</span>
              <Segmented name="Mac chip" value={chip} onChange={setChip} options={[{ id: "apple-silicon", label: "Apple silicon" }, { id: "intel", label: "Intel" }]} />
            </div>
          )}
          <div>
            <label className={label} htmlFor="kit-managed">Organization name <span className="font-normal text-zinc-500">shown as “Managed by”</span></label>
            <input id="kit-managed" className={field} value={settings.managedBy} onChange={(e) => set("managedBy")(e.target.value)} placeholder="Example Health IT" aria-invalid={Boolean(kit.errors.managedBy)} aria-describedby={kit.errors.managedBy ? "kit-managed-error" : undefined} />
            {kit.errors.managedBy && <p id="kit-managed-error" className="mt-1 text-[12px] text-red-300">{kit.errors.managedBy}</p>}
          </div>
          <div>
            <label className={label} htmlFor="kit-ids">Allowed workspace IDs <span className="font-normal text-zinc-500">any other workspace is locked</span></label>
            <textarea id="kit-ids" rows={2} className={field} value={settings.workspaceIds} onChange={(e) => set("workspaceIds")(e.target.value)} placeholder="org_your_workspace_id" aria-invalid={Boolean(kit.errors.workspaceIds)} aria-describedby={kit.errors.workspaceIds ? "kit-ids-error" : undefined} />
            {kit.errors.workspaceIds && <p id="kit-ids-error" className="mt-1 text-[12px] text-red-300">{kit.errors.workspaceIds}</p>}
          </div>
          <div className="flex flex-wrap gap-5">
            <div>
              <span className={label}>Update notices <span className="font-normal text-zinc-500">off = IT decides when to upgrade</span></span>
              <Segmented name="Update notices" value={settings.updateNotices} onChange={set("updateNotices")} options={toggleOptions} />
            </div>
            <div>
              <span className={label}>Company sign-in</span>
              <Segmented name="Company sign-in" value={settings.companySignIn} onChange={set("companySignIn")} options={toggleOptions} />
            </div>
          </div>
          <div>
            <label className={label} htmlFor="kit-server">Your own V19 server <span className="font-normal text-zinc-500">optional, self-hosted preview</span></label>
            <input id="kit-server" className={field} value={settings.serverUrl} onChange={(e) => set("serverUrl")(e.target.value)} placeholder="https://v19.example.com" aria-invalid={Boolean(kit.errors.serverUrl)} aria-describedby={kit.errors.serverUrl ? "kit-server-error" : undefined} />
            {kit.errors.serverUrl && <p id="kit-server-error" className="mt-1 text-[12px] text-red-300">{kit.errors.serverUrl}</p>}
          </div>
          <p className="text-[12px] text-zinc-500">
            {hasErrors
              ? "Fields with a problem are left out of the kit until they're fixed."
              : kit.settingCount === 0
                ? "No settings chosen: the kit installs V19 with its defaults and clears any earlier V19 settings."
                : `${kit.settingCount} setting${kit.settingCount === 1 ? "" : "s"} in the kit. Push them one way per computer; two ways lock V19.`}
          </p>
        </div>

        <ol className="space-y-3" aria-label="Your deployment kit">
          {kit.steps.map((step, i) => <StepCard key={`${tool}-${step.id}`} step={step} index={i} onCopied={setAnnouncement} />)}
        </ol>
      </div>
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
    </section>
  );
}
