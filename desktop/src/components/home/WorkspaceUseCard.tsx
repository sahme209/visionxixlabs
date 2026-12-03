import { useState } from "react";
import { desktopClient } from "../../lib/desktopClient";
import { PERSONAL_WORKSPACE_NAME, WORKSPACE_NAME_MAX, workspaceNameForUse, type WorkspaceUse } from "../../../../lib/workspace/workspaceUse";

/**
 * First-run question on Home for a workspace with no name yet (accounts created with Google or
 * GitHub, or before sign-up asked): is it for a company or just you? Same rules as the sign-up page.
 * Owners and admins only. Saving names the workspace; owners can change it later in Settings.
 */
export function WorkspaceUseCard({ onNamed, rename = name => desktopClient.renameWorkspace(name) }: {
  onNamed?: (name: string) => void;
  rename?: (name: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [use, setUse] = useState<WorkspaceUse | null>(null);
  const [companyName, setCompanyName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async (chosen: WorkspaceUse) => {
    const choice = workspaceNameForUse(chosen, companyName);
    if (!choice.ok) { setError(choice.error); return; }
    setSaving(true); setError("");
    try {
      const result = await rename(choice.name);
      if (!result.ok) { setError(result.error === "workspace_admin_required" ? "Only owners and admins can name the workspace." : "Couldn't save. Try again, or set the name later in Settings → General."); return; }
      onNamed?.(choice.name);
    } catch {
      setError("Couldn't save. Try again, or set the name later in Settings → General.");
    } finally {
      setSaving(false);
    }
  };
  return <section aria-labelledby="home-workspace-use-title" className="studio-home-setup">
    <div className="studio-home-setup-heading">
      <div>
        <h2 id="home-workspace-use-title">Who is this workspace for?</h2>
        <p>A company workspace is named after the company, so teammates and approvers know where they are.</p>
      </div>
    </div>
    <div className="studio-home-use-options" role="group" aria-label="Workspace use">
      <button type="button" aria-pressed={use === "company"} className={use === "company" ? "studio-home-setup-primary" : "studio-home-setup-secondary"} onClick={() => { setUse("company"); setError(""); }} disabled={saving}>A company</button>
      <button type="button" aria-pressed={use === "personal"} className="studio-home-setup-secondary" onClick={() => { setUse("personal"); void save("personal"); }} disabled={saving}>Just me</button>
    </div>
    {use === "company" && <form className="studio-home-use-form" onSubmit={event => { event.preventDefault(); void save("company"); }}>
      <label htmlFor="home-company-name">Company name</label>
      <input id="home-company-name" type="text" required minLength={2} maxLength={WORKSPACE_NAME_MAX} autoComplete="organization" value={companyName} onChange={event => setCompanyName(event.target.value)} disabled={saving}/>
      <button type="submit" className="studio-home-setup-primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
    </form>}
    {use === "personal" && !error && <p className="studio-home-use-note" role="status">{saving ? "Saving…" : `Kept as "${PERSONAL_WORKSPACE_NAME}".`}</p>}
    {error && <p role="alert" className="studio-home-use-error">{error}</p>}
  </section>;
}
