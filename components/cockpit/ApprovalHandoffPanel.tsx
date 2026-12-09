"use client";

/**
 * Cockpit Governance → Agent hand-offs: the admin side of "approve it for me when it's ready"
 * (lib/approvalHandoff). Owners and admins switch the feature on or off for the workspace, mark
 * environments where every approval needs a live decision, and see and take back every hand-off.
 * Making a hand-off is a daily action and lives in the desktop app (Deployments → Approvals).
 */
import { useCallback, useEffect, useState } from "react";
import { CONDITION_TITLE, handoffLine, type HandoffView } from "@/lib/approvalHandoff/handoffKernel";

interface Data { on: boolean; isAdmin: boolean; handoffs: HandoffView[]; environments: Array<{ id: string; name: string; tier: string; freshTap: boolean }> }

const STATUS_WORD: Record<HandoffView["status"], string> = { active: "Handed over", used: "Approved by the Agent", ended: "Handed back", revoked: "Taken back", expired: "Ran out of time" };

export function ApprovalHandoffPanel() {
  const [data, setData] = useState<Data | null | "failed">(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ text: string; error: boolean } | null>(null);
  const load = useCallback(() => {
    void fetch("/api/control/approval-handoffs", { cache: "no-store" }).then((r) => r.json()).then((j: { ok: boolean; data?: Data }) => setData(j.ok && j.data ? j.data : "failed"), () => setData("failed"));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function patch(body: Record<string, unknown>, done: string) {
    setBusy(true);
    try {
      const r = await fetch("/api/control/approval-handoffs", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((x) => x.json()).catch(() => ({ ok: false })) as { ok: boolean; error?: string };
      setFlash(r.ok ? { text: done, error: false } : { text: r.error === "workspace_admin_required" ? "Only owners and admins can change this." : "Couldn't save. Try again.", error: true });
      load();
    } finally { setBusy(false); }
  }

  async function takeBack(id: string) {
    setBusy(true);
    try {
      const r = await fetch(`/api/control/approval-handoffs/${encodeURIComponent(id)}`, { method: "DELETE" }).then((x) => x.json()).catch(() => ({ ok: false })) as { ok: boolean };
      setFlash(r.ok ? { text: "Taken back. The Agent won't approve under it.", error: false } : { text: "Couldn't take it back. Try again.", error: true });
      load();
    } finally { setBusy(false); }
  }

  if (data === null) return <p role="status" className="cockpit-loading mt-3">Loading hand-offs…</p>;
  if (data === "failed") return <p role="alert" className="cockpit-empty mt-3">Couldn&apos;t read approval hand-offs. Refresh to try again.</p>;
  const active = data.handoffs.filter((h) => h.status === "active");
  const past = data.handoffs.filter((h) => h.status !== "active");
  return (
    <div className="mt-4 grid gap-5">
      {flash && <p aria-live="polite" className={`text-sm ${flash.error ? "text-rose-300" : "text-zinc-200"}`}>{flash.text}</p>}
      <div className="cockpit-card flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 max-w-2xl">
          <p className="text-sm font-medium text-zinc-100">{data.on ? "Approvers can hand deploy approvals to the Agent" : "Approval hand-offs are off"}</p>
          <p className="mt-1 text-xs leading-5 text-zinc-400">The Agent approves for the person who handed it over, as their one approval, only once the commit&apos;s checks pass, the production guard is clear, Watch shows nothing failing and the change window is open, and hands it back if anything riskier appears. Never someone&apos;s own request, never an emergency bypass or a merge, and a rule needing two approvals always keeps one person deciding live.</p>
        </div>
        {data.isAdmin && <button type="button" className={data.on ? "btn-secondary" : "btn-primary"} disabled={busy} onClick={() => void patch({ on: !data.on }, data.on ? "Switched off. Every hand-off waits until it's on again." : "Switched on. Approvers see Approve when ready in the desktop app.")}>{data.on ? "Switch off" : "Switch on"}</button>}
      </div>

      {data.isAdmin && data.environments.length > 0 && (
        <section aria-labelledby="fresh-tap-heading">
          <h3 id="fresh-tap-heading" className="text-sm font-medium text-zinc-100">Environments that need a live decision every time</h3>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">For regulated environments: no approval there can be handed to the Agent, and hand-offs already made for it end.</p>
          <ul className="mt-3 divide-y divide-white/[0.07] border-y border-white/[0.07]">
            {data.environments.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span className="text-zinc-200">{e.name} <span className="text-xs text-zinc-500">{e.tier}</span></span>
                <label className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={e.freshTap} disabled={busy} onChange={(ev) => void patch({ environmentId: e.id, freshTap: ev.target.checked }, ev.target.checked ? `${e.name} now needs a live decision for every approval.` : `${e.name} may take hand-offs again.`)} />Live decision every time</label>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="handoffs-heading">
        <h3 id="handoffs-heading" className="text-sm font-medium text-zinc-100">{data.isAdmin ? "Every hand-off" : "Your hand-offs"}</h3>
        {data.handoffs.length === 0 ? <p className="cockpit-empty mt-3">Nothing handed over in the last 30 days. People hand approvals over in the desktop app, Deployments → Approvals → Approve when ready.</p> : (
          <ul className="mt-3 divide-y divide-white/[0.07] border-y border-white/[0.07]">
            {[...active, ...past].map((h) => (
              <li key={h.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-zinc-100"><span className="mr-2 rounded-full border border-white/15 px-2 text-xs text-zinc-300">{STATUS_WORD[h.status]}</span>{h.grantedByName ?? "A member"} · {h.scope === "request" ? <><span className="font-mono">{(h.repositoryFullName ?? "").replace(/^(github|forgejo|gitlab):/, "")}{h.commitSha ? `@${h.commitSha.slice(0, 7)}` : ""}</span> → {h.environment}</> : <>every deploy to {h.environment}{h.repositoryFullName ? ` of ${h.repositoryFullName}` : ""}, up to {h.maxUses}</>}</p>
                  <p className="mt-1 text-xs leading-5 text-zinc-400">{handoffLine(h)}</p>
                  {h.status === "active" && h.conditions.length > 0 && <p className="mt-1 text-xs leading-5 text-zinc-500">{h.conditions.filter((c) => c.status !== "met" && c.status !== "not_applicable").map((c) => `${CONDITION_TITLE[c.key]}: ${c.why}`).join(" · ") || "Everything held at the last check."}</p>}
                  <p className="mt-1 text-xs text-zinc-500">Reason: “{h.note}” · until {new Date(h.expiresAt).toLocaleString()}</p>
                </div>
                {h.status === "active" && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void takeBack(h.id)}>Take back</button>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
