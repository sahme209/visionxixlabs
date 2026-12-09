"use client";
/**
 * Hosting → Shared variables: one plain value kept once for the workspace and linked to many apps (a database host,
 * an analytics id). An app's own variable of the same name wins; each linked app gets a change on its next deploy.
 */
import { useCallback, useEffect, useState } from "react";
import { api, errorText, timeAgo } from "./hostingUi";

interface SharedView {
  id: string; key: string; value: string; scope: string; scopeName: string; updatedAt: string;
  apps: Array<{ id: string; name: string; slug: string }>;
  overriddenIn: Array<{ id: string; name: string }>;
}
interface Data { variables: SharedView[]; apps: Array<{ id: string; name: string; slug: string }>; environments: Array<{ id: string; name: string; tier: string }>; canEdit: boolean }
interface Draft { id?: string; updatedAt?: string; key: string; value: string; scope: string; appIds: string[]; plain: boolean }

const SHARED_ERRORS: Record<string, string> = {
  shared_variable_exists: "There is already a shared variable with this name for that environment. Edit that one instead.",
  changed_elsewhere: "Someone else saved this shared variable meanwhile. Reload and try again.",
  too_many_shared_variables: "This workspace has reached its limit of 200 shared variables.",
  looks_like_secret: "This looks like a credential. Shared variables are plain text everyone in the workspace can read; put it in V19 Secrets, or tick “It isn't secret” if it really isn't.",
  app_invalid: "Choose apps from this workspace.",
  too_many_apps: "Link it to at most 100 apps.",
  scope_invalid: "Choose all environments, one environment, or all previews.",
  variable_key_invalid: "Use a name like API_URL: letters, numbers and underscores, not starting with a number.",
  variable_key_reserved: "PORT and V19_ names are set by V19.",
  variable_value_invalid: "Values are up to 4,096 characters.",
};

export function SharedVariablesSection() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await api<Data>("/api/control/hosting/shared-variables");
    if (r.ok) { setData(r.data); setFailed(false); } else setFailed(true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const post = async (body: Record<string, unknown>) => {
    setBusy(true); setMessage(null);
    const r = await api<{ message: string }>("/api/control/hosting/shared-variables", { method: "POST", json: body });
    setBusy(false);
    if (r.ok) { setMessage({ ok: true, text: r.data.message }); setDraft(null); await load(); return true; }
    setMessage({ ok: false, text: SHARED_ERRORS[r.error] ?? errorText(r.error) });
    return false;
  };

  const scopeOptions = data ? [{ value: "*", label: "All environments" }, ...data.environments.map((e) => ({ value: e.id, label: e.name })), { value: "preview", label: "All previews" }] : [];

  return (
    <section id="shared-variables" aria-labelledby="hosting-shared-heading">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <h2 id="hosting-shared-heading" className="text-base font-medium">Shared variables</h2>
          <p className="mt-1 text-xs text-zinc-400">One plain value kept once and linked to many apps. An app&apos;s own variable with the same name wins. Changes reach each app on its next deploy. Never put credentials here: those belong in V19 Secrets.</p>
        </div>
        {data?.canEdit && !draft && <button type="button" className="hosting-btn ml-auto" onClick={() => { setMessage(null); setDraft({ key: "", value: "", scope: "*", appIds: [], plain: false }); }}>Add shared variable</button>}
      </div>
      {message && <p role="status" className={`mt-2 text-xs ${message.ok ? "text-zinc-300" : "text-rose-300"}`}>{message.text}</p>}
      {failed && !data && <p className="cockpit-empty-line mt-2">Shared variables couldn&apos;t be read just now.</p>}
      {draft && data && (
        <form className="hosting-card mt-3 space-y-3 p-4" onSubmit={(e) => { e.preventDefault(); void post({ action: "save", ...draft }); }}>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_minmax(11rem,auto)]">
            <input className="hosting-input hosting-mono mt-0" aria-label="Name" placeholder="ANALYTICS_ID" value={draft.key} onChange={(e) => setDraft({ ...draft, key: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_") })} />
            <input className="hosting-input hosting-mono mt-0" aria-label="Value" placeholder="value" value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} />
            <select className="hosting-input mt-0" aria-label="Applies to" value={draft.scope} onChange={(e) => setDraft({ ...draft, scope: e.target.value })}>
              {scopeOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <fieldset>
            <legend className="text-xs text-zinc-400">Apps that get it</legend>
            {data.apps.length === 0 ? <p className="mt-1 text-xs text-zinc-500">No apps yet.</p> : (
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                {data.apps.map((a) => (
                  <label key={a.id} className="flex items-center gap-2 text-sm text-zinc-200">
                    <input type="checkbox" checked={draft.appIds.includes(a.id)} onChange={(e) => setDraft({ ...draft, appIds: e.target.checked ? [...draft.appIds, a.id] : draft.appIds.filter((x) => x !== a.id) })} />
                    {a.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <label className="flex items-center gap-2 text-xs text-zinc-400"><input type="checkbox" checked={draft.plain} onChange={(e) => setDraft({ ...draft, plain: e.target.checked })} /> It isn&apos;t secret (save even if it looks like a credential)</label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy || !draft.key || !draft.appIds.length} className="hosting-btn hosting-btn-primary">{draft.id ? "Save" : "Add"}</button>
            <button type="button" disabled={busy} className="hosting-btn hosting-btn-quiet" onClick={() => { setDraft(null); setMessage(null); }}>Cancel</button>
          </div>
        </form>
      )}
      {data && (data.variables.length === 0 ? (!draft && <p className="cockpit-empty-line mt-2">None yet. Add one when several apps need the same value.</p>) : (
        <table className="hosting-table mt-3">
          <thead><tr><th scope="col">Name</th><th scope="col">Value</th><th scope="col">Applies to</th><th scope="col">Apps</th>{data.canEdit && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>
            {data.variables.map((v) => (
              <tr key={v.id}>
                <td className="hosting-mono">{v.key}</td>
                <td className="hosting-mono max-w-[18rem] truncate">{v.value}</td>
                <td className="text-zinc-400">{v.scopeName.charAt(0).toUpperCase() + v.scopeName.slice(1)}</td>
                <td className="text-zinc-300">
                  {v.apps.map((a) => a.name).join(", ") || <span className="text-zinc-500">No apps</span>}
                  {v.overriddenIn.length > 0 && <p className="text-xs text-zinc-500">Its own value wins in {v.overriddenIn.map((a) => a.name).join(", ")}.</p>}
                  <p className="text-xs text-zinc-500">Changed {timeAgo(v.updatedAt)}</p>
                </td>
                {data.canEdit && <td className="whitespace-nowrap text-right">
                  <button type="button" disabled={busy} className="hosting-btn hosting-btn-quiet text-xs" onClick={() => { setMessage(null); setDraft({ id: v.id, updatedAt: v.updatedAt, key: v.key, value: v.value, scope: v.scope, appIds: v.apps.map((a) => a.id), plain: true }); }}>Edit</button>
                  <button type="button" disabled={busy} className="hosting-btn hosting-btn-quiet text-xs" onClick={() => { if (window.confirm(`Remove ${v.key}? ${v.apps.length} ${v.apps.length === 1 ? "app loses" : "apps lose"} it on their next deploy.`)) void post({ action: "remove", id: v.id }); }}>Remove</button>
                </td>}
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </section>
  );
}
