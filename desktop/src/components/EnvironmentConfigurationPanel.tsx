import { useCallback, useEffect, useState } from "react";
import { desktopClient, type EnvironmentVariablesView } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";
import { SetupAssist } from "./SetupAssist";

const SOURCE_LABEL = { workspace: "workspace default", set: "variable set", environment: "this environment" } as const;

/**
 * What this environment's configuration resolves to, and its secret references. V19 stores
 * configuration, not secrets: a secret is a secret://provider/path reference your CI resolves with
 * its own identity. Owners and admins can set or remove this environment's own values.
 */
export function EnvironmentConfigurationPanel({ environmentId }: { environmentId: string }) {
  const [view, setView] = useState<EnvironmentVariablesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(() => {
    void desktopClient.environmentVariables(environmentId).then((r) => {
      if (r.ok) { setView(r.data); setError(null); } else setError(humanError(r.error, "Configuration couldn't be loaded. Try again shortly."));
    });
  }, [environmentId]);
  useEffect(() => { load(); }, [load]);

  const own = (name: string) => view?.own.find((o) => o.key === name);
  async function save() {
    const name = key.trim();
    if (!name || !value) return;
    setBusy(true); setNote(null);
    const existing = own(name);
    const r = await desktopClient.setEnvironmentVariable(environmentId, { key: name, value, ...(existing ? { expectedVersion: existing.version } : {}) });
    setBusy(false);
    if (!r.ok) { setNote({ tone: "error", text: humanError(r.error, "The value couldn't be saved.") }); return; }
    setNote({ tone: "ok", text: `Saved ${name} for this environment. The next deployment records it.` });
    setKey(""); setValue(""); load();
  }
  async function remove(name: string) {
    const existing = own(name);
    if (!existing) return;
    setBusy(true); setNote(null);
    const r = await desktopClient.removeEnvironmentVariable(environmentId, { key: name, expectedVersion: existing.version });
    setBusy(false);
    if (!r.ok) { setNote({ tone: "error", text: humanError(r.error, "The value couldn't be removed.") }); return; }
    setNote({ tone: "ok", text: `Removed this environment's own ${name}; the workspace or set value applies again.` });
    load();
  }

  return (
    <div className="mx-4 mb-3 rounded-lg border border-white/8 bg-white/[0.02] p-3 text-[12px]" aria-label="Environment configuration" role="group">
      <p className="text-zinc-300">Configuration</p>
      <p className="mt-0.5 text-[12px] text-zinc-500">Values your deploy workflow reads (GET /api/v1/environments/&lt;slug&gt;/variables with a pipeline:read key). Each deployment records the fingerprint it used. Don&apos;t paste secret values here. Point a variable at a secret instead: secret://v19/&lt;name&gt; for one saved in V19&apos;s built-in store (cockpit Services → Secrets), or a reference to your own manager such as secret://aws-sm/prod/db#password.</p>
      {error && <p role="alert" className="mt-2 text-amber-300">{error}</p>}
      {view && (
        <>
          {view.lastDeployment && view.lastDeployment !== "unavailable" && (
            <p className={`mt-2 ${view.lastDeployment.changedSince ? "text-amber-300" : "text-zinc-400"}`}>
              {view.lastDeployment.changedSince ? "Configuration changed since the last deployment here; the next deployment uses the new values." : "The last deployment here used this exact configuration."}
            </p>
          )}
          {view.conflicts.length > 0 && <p className="mt-1 text-amber-300">Variable sets disagree on {view.conflicts.map((c) => `${c.key} (${c.sets.join(", ")})`).join("; ")}. The set with the more specific selector wins; fix the sets in the cockpit.</p>}
          {view.variables.length === 0 ? <p className="craft-empty-line mt-2">No configuration yet.</p> : (
            <table className="mt-2 w-full table-fixed text-left">
              <thead><tr className="text-[12px] text-zinc-500"><th className="w-1/4 font-normal">Name</th><th className="font-normal">Value</th><th className="w-1/5 font-normal">From</th>{view.canEdit && <th className="w-16 font-normal"><span className="sr-only">Actions</span></th>}</tr></thead>
              <tbody>
                {view.variables.map((v) => (
                  <tr key={v.key} className="align-top">
                    <td className="py-1 pr-2 font-mono text-zinc-200 break-all">{v.key}</td>
                    <td className="py-1 pr-2 font-mono text-zinc-300 break-all">
                      {v.secretReference ? <>
                        <span>{v.secretReference.providerName}: {v.secretReference.path}{v.secretReference.field ? ` (${v.secretReference.field})` : ""}</span>
                        <span className="mt-0.5 block text-[12px] text-zinc-500">Your CI resolves it with: <code className="select-all">{v.secretReference.resolveCommand}</code></span>
                      </> : v.value}
                    </td>
                    <td className="py-1 pr-2 text-zinc-500">{v.source === "set" && v.set ? `set ${v.set}` : SOURCE_LABEL[v.source]}</td>
                    {view.canEdit && <td className="py-1">{own(v.key) && <button type="button" disabled={busy} onClick={() => void remove(v.key)} className="text-[12px] text-zinc-400 underline underline-offset-2">Remove</button>}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {view.canEdit ? (
            <>
            <SetupAssist task="environment_variable" className="mt-3" onApply={(v) => {
              if (typeof v.key === "string") setKey(v.key);
              if (typeof v.value === "string") setValue(v.value);
            }} />
            <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
              <input aria-label="Variable name" value={key} onChange={(e) => setKey(e.target.value)} placeholder="API_URL" spellCheck={false} className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
              <input aria-label="Value for this environment" value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://api.example.com or secret://aws-sm/prod/db" spellCheck={false} className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-zinc-200" />
              <button type="button" disabled={busy || !key.trim() || !value} onClick={() => void save()} className="btn-primary btn-sm">{own(key.trim()) ? "Update" : "Set for this environment"}</button>
            </div>
            </>
          ) : <p className="mt-2 text-[12px] text-zinc-500">Only owners and admins can change configuration.</p>}
          {note && <p role="status" className={`mt-2 ${note.tone === "error" ? "text-amber-300" : "text-zinc-300"}`}>{note.text}</p>}
        </>
      )}
    </div>
  );
}
