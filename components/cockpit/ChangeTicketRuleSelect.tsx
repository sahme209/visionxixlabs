"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const LABEL: Record<string, string> = { "": "No change ticket", v19: "Approved V19 change ticket", jira: "Approved Jira ticket", servicenow: "Approved ServiceNow change", "servicenow-verified": "ServiceNow change, checked in ServiceNow" };
const RULE: Record<string, object | null> = { "": null, v19: { provider: "v19" }, jira: { provider: "jira" }, servicenow: { provider: "servicenow" }, "servicenow-verified": { provider: "servicenow", verify: "servicenow" } };
const ERRORS: Record<string, string> = {
  workspace_owner_required_to_remove: "Only an owner can loosen, switch or remove a change-ticket rule.",
  workspace_admin_required: "Only owners and admins can change this.",
  environment_changed: "Someone changed this environment. Refresh the page.",
};

/** Whether deploys to one environment must name an approved V19, Jira or ServiceNow change ticket. */
export function ChangeTicketRuleSelect(props: { environmentId: string; environmentName: string; provider: string | null; canEdit: boolean; isOwner: boolean }) {
  const router = useRouter();
  const [provider, setProvider] = useState(props.provider ?? "");
  const [error, setError] = useState<string>();
  async function change(next: string) {
    const previous = provider;
    setProvider(next); setError(undefined);
    const res = await fetch("/api/control/environments/change-ticket-rule", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ environmentId: props.environmentId, rule: RULE[next] ?? null }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    if (res?.ok && body?.ok) { router.refresh(); return; }
    setProvider(previous);
    setError(ERRORS[body?.error ?? ""] ?? "The rule could not be saved. Try again.");
  }
  if (!props.canEdit) return provider ? <span className="text-[12px] text-zinc-300">{LABEL[provider]}</span> : null;
  return (
    <div className="flex flex-col items-end gap-1">
      <label className="text-[12px] text-zinc-400">
        <span className="sr-only">Change ticket required for {props.environmentName}</span>
        <select value={provider} onChange={(e) => void change(e.target.value)} className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100">
          {Object.entries(LABEL).map(([value, label]) => <option key={value} value={value} disabled={!props.isOwner && !!props.provider && value !== props.provider && !(props.provider === "servicenow" && value === "servicenow-verified")}>{label}</option>)}
        </select>
      </label>
      {error && <span role="alert" className="text-[12px] text-red-300">{error}</span>}
    </div>
  );
}
