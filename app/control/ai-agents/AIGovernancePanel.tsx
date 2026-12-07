"use client";

import Link from "next/link";
import { AGENT_PROFILES, profileToolNames } from "@/lib/axiom/agentRuntime/agentProfiles";
import { useCallback, useEffect, useRef, useState } from "react";

type Tool = { name: string; description: string; riskLevel: "low" | "medium" | "high" };
type GovernanceData = {
  canManage: boolean;
  installationAIMode?: "online" | "offline" | "unavailable";
  customerHostedModels?: Array<{id:string;label:string;tier:string}>;
  providerPolicy: { enabled: boolean; allowedProviders: string[]; modelSelections: Record<string, string>; fallbackOrder: string[]; gatewaySelection?: { version: 1; defaultModelId: string; approvedModelIds: string[] } };
  availableProviders: string[];
  gatewayModels: Array<{ id: string; label: string; tier: string }> | null;
  gatewayCatalogLive: boolean;
  agentIdentityState?: "ready" | "migration_pending" | "unavailable";
  agentIdentity: { displayName: string; enabled: boolean; allowedTools: string[]; devBranchWrites?: boolean; appControl?: "off" | "ask" | "auto"; backgroundGoals?: boolean; backgroundModel?: string | null; updatedAt: string } | null;
  autonomy: { mode: string; perCycleActionLimit: number; rationale: string } | null;
  budget: { defaultMaxCostCents: number | null } | null;
  tools: Tool[];
};

function policyErrorMessage(code: unknown): string {
  const messages: Record<string, string> = {
    agent_identity_migration_pending: "Agent permissions storage needs an administrator-reviewed database update. No enablement was confirmed. Do not repeatedly retry.",
    agent_identity_unavailable: "Agent permissions could not be saved reliably. Reload the saved policy before trying again; the last request may have completed.",
    policy_audit_unconfirmed: "The policy may already be saved, but its audit record was not confirmed. Reload the saved policy and ask an administrator to review the audit failure before retrying.",
    workspace_owner_required: "Only a workspace owner or administrator can change this policy.",
    invalid_request_origin: "This request could not be verified. Reload this page from the normal website and sign in again.",
    background_model_not_approved: "That model is not on this workspace's approved list any more. Choose another background model or approve it under Models first.",
    invalid_agent_identity_policy: "Review the Agent name and selected tools. An enabled Agent needs at least one allowed tool.",
  };
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(messages, code) ? messages[code]
    : "The policy update was not confirmed. Reload the saved policy before trying again; the last request may have completed.";
}

async function patchPolicy(body: Record<string, unknown>) {
  const response = await fetch("/api/control/ai-governance", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
  if (!response.ok || !payload?.ok) throw new Error(policyErrorMessage(payload?.error));
}

const views = ["Configuration", "Tool permissions", "Agent profiles"] as const;

/** Repository writes Build mode can run on the Agent's own v19/ branches. */
const BUILD_WRITE_TOOLS = ["create_github_branch", "commit_github_file", "commit_github_files", "open_github_pull_request"];
/** Shipping tools: governed merge and V19 Hosting deploy, each waiting for a person's approval of the exact commit. */
const SHIP_TOOLS = ["list_hosting_apps", "merge_github_pull_request", "deploy_hosting_app"];
// Running commands in the sandbox (install, tests, type check, build) on the Agent's own branches.
const SANDBOX_TOOLS = ["run_sandbox_commands", "read_sandbox_run"];

export function AIGovernancePanel() {
  const [view, setView] = useState<number>(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  function selectView(index: number) { setView(index); tabRefs.current[index]?.focus(); }

  const [selectedLocalModel, setSelectedLocalModel] = useState("");
  const [data, setData] = useState<GovernanceData | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    const response = await fetch("/api/control/ai-governance", { cache: "no-store" });
    const payload = await response.json().catch(() => null) as { ok?: boolean; data?: GovernanceData; error?: string } | null;
    if (!response.ok || !payload?.data) throw new Error(payload?.error ?? "governance_unavailable");
    setData(payload.data);
    setSelectedLocalModel(payload.data.providerPolicy.modelSelections.customer_hosted ?? "");
  }, []);

  const loadPolicy = useCallback(() => { setError(""); void load().catch(() => setError("AI policy could not load. Refresh the page to try again.")); }, [load]);
  useEffect(() => { loadPolicy(); }, [loadPolicy]);

  async function save(section: string, body: Record<string, unknown>) {
    if (saving) return;
    setNotice("");
    setSaving(section);
    setError("");
    try {
      await patchPolicy({ section, ...body });
      await load();
      const labels: Record<string, string> = { provider_policy: "Model policy", agent_identity: "Agent identity", autonomy: "Autonomy policy", budget: "Spending limit" };
      const label = labels[section] ?? "Policy";
      setNotice(`${label} saved and reloaded.`);
    } catch (cause) {
      setError(cause instanceof Error && cause.message.includes(" ") ? cause.message : "The policy could not be saved. Try again.");
    } finally {
      setSaving("");
    }
  }

  if (!data) return error
    ? <div role="alert" className="cockpit-notice mt-6"><p>{error}</p><button type="button" onClick={loadPolicy} className="cockpit-btn cockpit-btn-sm">Try again</button></div>
    : <p role="status" className="cockpit-loading mt-6">Loading verified organization policy…</p>;

  const offline = data.installationAIMode === "offline";
  const localModels = data.customerHostedModels ?? [];
  const localSelectedAvailable = localModels.some(model => model.id === selectedLocalModel);
  const selectedModel = data.providerPolicy.modelSelections.vercel_gateway ?? "service-default";
  const identity = data.agentIdentity ?? {
    displayName: "V19",
    enabled: false,
    allowedTools: data.tools.filter((tool) => tool.riskLevel === "low").map((tool) => tool.name),
    devBranchWrites: true,
    updatedAt: "",
  };
  const devBranchWrites = identity.devBranchWrites !== false;
  const buildTools = [...data.tools.filter(tool => tool.riskLevel === "low").map(tool => tool.name), ...[...BUILD_WRITE_TOOLS, ...SHIP_TOOLS].filter(name => data.tools.some(tool => tool.name === name))];
  const shipReady = SHIP_TOOLS.every(name => identity.allowedTools.includes(name) || !data.tools.some(tool => tool.name === name));
  const sandboxReady = SANDBOX_TOOLS.every(name => identity.allowedTools.includes(name) || !data.tools.some(tool => tool.name === name));
  const buildReady = identity.enabled && devBranchWrites && BUILD_WRITE_TOOLS.every(name => identity.allowedTools.includes(name));
  const approvedModels = data.providerPolicy.gatewaySelection?.approvedModelIds ?? (selectedModel !== "service-default" ? [selectedModel] : []);
  // Background model: only models this workspace already approved, labelled from the catalog when it is loaded.
  const approvedGatewayModels = data.providerPolicy.gatewaySelection?.approvedModelIds ?? [data.providerPolicy.modelSelections.vercel_gateway].filter((id): id is string => Boolean(id) && id !== "service-default" && !id.startsWith("vmc/"));
  const backgroundModelChoices = approvedGatewayModels.map(id => ({ id, label: data.gatewayModels?.find(model => model.id === id)?.label ?? id }));
  const backgroundModelValue = identity.backgroundModel && approvedGatewayModels.includes(identity.backgroundModel) ? identity.backgroundModel : "";
  const identityUnavailable = data.agentIdentityState !== undefined && data.agentIdentityState !== "ready";
  const identityReadOnly = !data.canManage || Boolean(saving) || identityUnavailable;
  const autonomy = data.autonomy ?? { mode: "observer", perCycleActionLimit: 1, rationale: "" };
  const budgetCents = data.budget === null ? 2500 : data.budget.defaultMaxCostCents;

  const fieldClass = "mt-2 block h-9 w-full rounded-lg border border-white/10 bg-[#171717] px-3 text-xs text-zinc-100 disabled:opacity-50";
  const buttonClass = "h-8 rounded-lg border border-white/10 px-3 text-xs font-medium text-zinc-200 hover:bg-white/5 disabled:opacity-40";
  const cardClass = "rounded-xl border border-white/8 bg-white/1.5 p-4";
  function saveIdentity() {
    const allowedTools = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="agent-tool"]:checked')).map(input => input.value);
    void save("agent_identity", { displayName: (document.getElementById("agent-name") as HTMLInputElement).value, enabled: (document.getElementById("agent-enabled") as HTMLInputElement).checked, allowedTools, devBranchWrites: (document.getElementById("agent-dev-writes") as HTMLInputElement).checked, appControl: (document.getElementById("agent-app-control") as HTMLSelectElement).value, backgroundGoals: (document.getElementById("agent-background-goals") as HTMLInputElement).checked, backgroundModel: (document.getElementById("agent-background-model") as HTMLSelectElement).value || null });
  }

  function letAgentRunCommands() {
    void save("agent_identity", { displayName: identity.displayName || "V19", enabled: identity.enabled, allowedTools: Array.from(new Set([...identity.allowedTools, ...SANDBOX_TOOLS.filter(name => data!.tools.some(tool => tool.name === name))])), devBranchWrites });
  }
  function setUpForBuilding() {
    void save("agent_identity", { displayName: identity.displayName || "V19", enabled: true, allowedTools: buildTools, devBranchWrites: true });
  }

  function letAgentShip() {
    void save("agent_identity", { displayName: identity.displayName || "V19", enabled: identity.enabled, allowedTools: Array.from(new Set([...identity.allowedTools, ...SHIP_TOOLS.filter(name => data!.tools.some(tool => tool.name === name))])), devBranchWrites });
  }

  function saveModels() {
    const approved = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="gateway-approved-model"]:checked')).map(input => input.value);
    const chosenDefault = (document.getElementById("gateway-model") as HTMLSelectElement).value;
    if (approved.length === 0) {
      void save("provider_policy", { enabled: true, allowedProviders: ["vercel_gateway"], modelSelections: { vercel_gateway: chosenDefault }, fallbackOrder: ["vercel_gateway"] });
      return;
    }
    const defaultModelId = approved.includes(chosenDefault) ? chosenDefault : approved[0];
    void save("provider_policy", { enabled: true, allowedProviders: ["vercel_gateway"], modelSelections: { vercel_gateway: defaultModelId }, gatewaySelection: { version: 1, defaultModelId, approvedModelIds: approved }, fallbackOrder: ["vercel_gateway"] });
  }

  function saveBudget() {
    const input = document.getElementById("budget-dollars") as HTMLInputElement;
    const dollars = input.valueAsNumber;
    const cents = Math.round(dollars * 100);
    if (!input.value.trim() || !input.validity.valid || !Number.isFinite(dollars) || cents < 1 || cents > 100000000 || Math.abs(dollars * 100 - cents) > 0.000001) {
      setNotice("");
      setError("Enter a spending limit from $0.01 to $1,000,000, in whole cents.");
      input.focus();
      return;
    }
    void save("budget", { defaultMaxCostCents: cents, rationale: "Configured in V19 Control" });
  }

  return (
    <div className="mt-6" onChange={() => setNotice("")}>
      {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-400/20 bg-emerald-400/4 px-4 py-3 text-xs text-emerald-200">{notice}</p>}
      {error && <div role="alert" className="cockpit-notice mb-4"><p>{error}</p></div>}
      {!data.canManage && <p className="mb-4 text-xs leading-5 text-zinc-400">You can inspect this policy. An organization owner or admin must change it.</p>}
      <div role="tablist" aria-label="Agent settings" className="cockpit-subtabs mb-4">
        {views.map((label, index) => <button key={label} type="button" role="tab" ref={element => { tabRefs.current[index] = element; }} id={`agent-tab-${index}`} aria-controls={`agent-panel-${index}`} aria-selected={view === index} tabIndex={view === index ? 0 : -1} disabled={Boolean(saving)} onClick={() => selectView(index)} onKeyDown={event => {
          if (saving) return;
          const next = event.key === "ArrowRight" ? (index + 1) % views.length : event.key === "ArrowLeft" ? (index + views.length - 1) % views.length : event.key === "Home" ? 0 : event.key === "End" ? views.length - 1 : null;
          if (next !== null) { event.preventDefault(); selectView(next); }
        }} className="focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-zinc-400 disabled:opacity-50">{label}</button>)}
      </div>

      <div role="tabpanel" id="agent-panel-0" aria-labelledby="agent-tab-0" hidden={view !== 0}>
        <div className="cockpit-agent-config grid gap-4 lg:grid-cols-2">
          <section className={cardClass} aria-labelledby="agent-identity-heading">
            <div className="flex items-center justify-between gap-3"><h2 id="agent-identity-heading" className="text-sm font-medium">Agent identity</h2><span className="rounded-full border border-white/10 px-2 py-0.5 text-[12px] text-zinc-400">{identityUnavailable ? "Unavailable" : identity.enabled ? "Enabled" : "Disabled"}</span></div>
            <p className="mt-2 text-xs leading-5 text-zinc-500">Your workspace Agent, with access limited by saved permissions.</p>
            {identityUnavailable && <p role="alert" className="mt-3 text-xs leading-5 text-amber-300">{data.agentIdentityState === "migration_pending" ? "Agent permissions storage needs an administrator-reviewed database update. Enabling and editing permissions is unavailable until storage is ready." : "Agent permissions storage is unavailable. Saved permissions could not be verified; changes are disabled until service recovery."}</p>}
            <label className="mt-4 block text-xs text-zinc-400">Identity name<input id="agent-name" defaultValue={identity.displayName} disabled={identityReadOnly} className={fieldClass} /></label>
            <label className="mt-4 flex items-start gap-2 text-xs text-zinc-300"><input id="agent-dev-writes" type="checkbox" defaultChecked={!identityUnavailable && devBranchWrites} disabled={identityReadOnly} className="mt-0.5 accent-zinc-200" /><span>Build mode: work freely in dev<span className="mt-1 block leading-5 text-zinc-500">The Agent can create its own v19/ branches, commit to them and open pull requests without an approval each time. Merges, deployments, environments, CI/CD files and production always need an approval.</span></span></label>
            <label className="mt-4 block text-xs text-zinc-300">App control: let the Agent use the desktop app
              <select id="agent-app-control" defaultValue={identityUnavailable ? "off" : identity.appControl ?? "off"} disabled={identityReadOnly} className={fieldClass}>
                <option value="off">Off</option>
                <option value="ask">Ask before each run</option>
                <option value="auto">Run with a Stop button</option>
              </select>
              <span className="mt-1 block leading-5 text-zinc-500">The Agent can open views, click, type and choose options in the V19 desktop app to carry out a task, with a visible cursor and a Stop button. It never presses approve, reject, sign out, delete, member, key or billing controls, and staging and production still need their normal approvals. Every run is recorded in the audit log.</span>
            </label>
            <label className="mt-4 flex items-start gap-2 text-xs text-zinc-300"><input id="agent-background-goals" type="checkbox" defaultChecked={!identityUnavailable && identity.backgroundGoals === true} disabled={identityReadOnly} className="mt-0.5 accent-zinc-200" /><span>Let the Agent keep working in the background<span className="mt-1 block leading-5 text-zinc-500">A person in Build mode can ask the Agent to keep going toward a goal for up to 8 hours with the desktop app closed. It works as that person, only on its own v19/ branches, and checks their role and these settings again before every step. It never merges, deploys, changes CI/CD files or touches production: it stops and emails the person instead. One goal per person and three per workspace at a time; each step uses AI credits. Needs Build mode above.</span></span></label>
            <label className="mt-4 block text-xs text-zinc-300">Model for background work
              <select id="agent-background-model" defaultValue={identityUnavailable ? "" : backgroundModelValue} disabled={identityReadOnly} className={fieldClass}>
                <option value="">Same as the Agent</option>
                {backgroundModelChoices.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
              </select>
              <span className="mt-1 block leading-5 text-zinc-500">Background goals take many small steps, so a faster, cheaper model here lowers what a goal costs. Choices are the models this workspace already approved. If the chosen model is later removed from that list, goals go back to the Agent’s own model.</span>
            </label>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-zinc-300"><input id="agent-enabled" type="checkbox" defaultChecked={!identityUnavailable && identity.enabled} disabled={identityReadOnly} className="accent-zinc-200" /> Enabled</label>
              <button type="button" disabled={identityReadOnly} onClick={saveIdentity} className={buttonClass}>Save identity</button>
            </div>
            {!buildReady && <div className="mt-4 rounded-lg border border-white/8 px-3 py-3 text-xs leading-5 text-zinc-400">
              <p>Want the Agent to work like Claude or Codex? One click turns it on with every read tool, branch, commit and pull-request tools, merging and deploying with V19 Hosting, and Build mode. Merges and staging or production deploys still wait for a person’s approval of the exact commit.</p>
              <button type="button" disabled={identityReadOnly} onClick={setUpForBuilding} className={`${buttonClass} mt-3`}>Set up for building</button>
            </div>}
            {buildReady && !shipReady && <div className="mt-4 rounded-lg border border-white/8 px-3 py-3 text-xs leading-5 text-zinc-400">
              <p>Let the Agent ship what it builds: merge a pull request once its checks pass and a person approves the exact commit, then deploy with V19 Hosting. Dev and test deploys start straight away; UAT, staging and production wait for an approval.</p>
              <button type="button" disabled={identityReadOnly} onClick={letAgentShip} className={`${buttonClass} mt-3`}>Let the Agent ship</button>
            </div>}
            {buildReady && !sandboxReady && <div className="mt-4 rounded-lg border border-white/8 px-3 py-3 text-xs leading-5 text-zinc-400">
              <p>Let the Agent check its own work: run install, tests, the type check or a build on its own branches, inside a locked-down container on a server this workspace owns, with no secrets. It also needs a server switched on for Agent runs under <Link className="underline" href="/control/runners">Runners</Link>.</p>
              <button type="button" disabled={identityReadOnly} onClick={letAgentRunCommands} className={`${buttonClass} mt-3`}>Let the Agent run commands</button>
            </div>}
            <button type="button" disabled={Boolean(saving)} onClick={() => selectView(1)} className="cockpit-btn cockpit-btn-sm mt-4 disabled:opacity-50">Review tool permissions</button>
          </section>

          <section className={cardClass} aria-labelledby="agent-model-heading">
            {offline ? <>
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="agent-model-heading" className="text-sm font-medium">Approved model routing</h2><span className="text-[12px] text-zinc-400">{localModels.length ? "Offline · operator reviewed" : "Offline · setup required"}</span></div>
              <p className="mt-2 text-xs leading-5 text-zinc-500">Choose an accepted customer-hosted model for this workspace.</p>
              <label className="mt-4 block text-xs text-zinc-400">Customer-hosted model<select value={selectedLocalModel} onChange={event => setSelectedLocalModel(event.target.value)} disabled={!data.canManage || Boolean(saving) || !localModels.length} className={fieldClass}>
                <option value="" disabled>Choose a model</option>
                {selectedLocalModel && !localSelectedAvailable && <option value={selectedLocalModel} disabled>Saved model unavailable</option>}
                {localModels.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
              </select></label>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                {data.providerPolicy.enabled && <button type="button" disabled={!data.canManage || Boolean(saving)} onClick={() => void save("provider_policy", {enabled:false,allowedProviders:[],modelSelections:{},fallbackOrder:[]})} className={buttonClass}>Disable workspace AI</button>}
                <button type="button" disabled={!data.canManage || Boolean(saving) || !localSelectedAvailable} onClick={() => void save("provider_policy", {enabled:true,allowedProviders:["customer_hosted"],modelSelections:{customer_hosted:selectedLocalModel},fallbackOrder:["customer_hosted"]})} className={buttonClass}>Save model policy</button>
              </div>
              <p className="mt-4 text-[12px] leading-5 text-zinc-500">The deployment operator manages the server and token cap. Missing or expired verification blocks calls. No cloud fallback.</p>
            </> : <>
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="agent-model-heading" className="text-sm font-medium">Approved model routing</h2><span className={`text-[12px] ${data.gatewayCatalogLive ? "text-emerald-300" : "text-amber-300"}`}>{data.gatewayCatalogLive ? "Live catalog verified" : "Catalog unavailable"}</span></div>
            <p className="mt-2 text-xs leading-5 text-zinc-500">Pick which leading models people can choose in the Agent, and the default. Usage is paid from workspace credits, or from your own provider key under Provider keys.</p>
            <label className="mt-4 block text-xs text-zinc-400">Default model<select id="gateway-model" defaultValue={selectedModel} disabled={!data.canManage || Boolean(saving) || !data.gatewayCatalogLive} className={fieldClass}>
              <option value="service-default">V19 default</option>{data.gatewayModels?.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
            </select></label>
            {data.gatewayModels && data.gatewayModels.length > 0 && <fieldset className="mt-4" disabled={!data.canManage || Boolean(saving) || !data.gatewayCatalogLive}>
              <legend className="text-xs text-zinc-400">Models people can choose</legend>
              <div className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-lg border border-white/8 p-2">{data.gatewayModels.map(model => <label key={model.id} className="flex items-center gap-2 px-1 py-0.5 text-xs text-zinc-300">
                <input type="checkbox" name="gateway-approved-model" value={model.id} defaultChecked={approvedModels.includes(model.id)} className="accent-zinc-200" />
                <span className="min-w-0 truncate">{model.label}</span><span className="ml-auto shrink-0 text-[12px] text-zinc-500">{model.id.split("/")[0]}</span>
              </label>)}</div>
            </fieldset>}
            <div className="mt-4 flex justify-end"><button type="button" disabled={!data.canManage || Boolean(saving) || !data.gatewayCatalogLive} onClick={saveModels} className={buttonClass}>Save model policy</button></div>
            <p className="mt-4 text-[12px] leading-5 text-zinc-500">{data.gatewayCatalogLive ? "V19 manages routing and provider credentials; you never paste a provider key here." : "Model changes require a verified catalog. Your saved policy remains unchanged."}</p>
            </>}
          </section>

          <section className={cardClass} aria-labelledby="agent-budget-heading">
            <h2 id="agent-budget-heading" className="text-sm font-medium">Organization spending limit</h2><p className="mt-2 text-xs leading-5 text-zinc-500">A per-run cap alongside prepaid-credit enforcement.</p>
            <label className="mt-4 block text-xs text-zinc-400">Maximum cost per run (USD)<input id="budget-dollars" type="number" min="0.01" max="1000000" step="0.01" defaultValue={budgetCents === null ? "" : (budgetCents / 100).toFixed(2)} placeholder={budgetCents === null ? "No workspace cap configured" : undefined} disabled={!data.canManage || Boolean(saving)} className={fieldClass} /></label>
            <div className="mt-4 flex justify-end"><button type="button" disabled={!data.canManage || Boolean(saving)} onClick={saveBudget} className={buttonClass}>Save spending limit</button></div>
          </section>

          <section className={cardClass} aria-labelledby="agent-autonomy-heading">
            <h2 id="agent-autonomy-heading" className="text-sm font-medium">How much the Agent does on its own</h2><p className="mt-2 text-xs leading-5 text-zinc-500">Approvals and environment policy always apply.</p>
            <label className="mt-4 block text-xs text-zinc-400">Autonomy mode<select id="autonomy-mode" defaultValue={autonomy.mode} disabled={!data.canManage || Boolean(saving)} className={fieldClass}>
              <option value="observer">Observe and recommend</option><option value="review">Prepare for review</option><option value="assisted">Execute approved non-production actions</option><option value="autonomous">Execute explicitly authorized workflows</option>
            </select></label>
            <label className="mt-4 block text-xs text-zinc-400">Maximum actions per cycle<input id="action-limit" type="number" min={1} max={50} defaultValue={autonomy.perCycleActionLimit} disabled={!data.canManage || Boolean(saving)} className={fieldClass} /></label>
            <div className="mt-4 flex justify-end"><button type="button" disabled={!data.canManage || Boolean(saving)} onClick={() => void save("autonomy", { mode: (document.getElementById("autonomy-mode") as HTMLSelectElement).value, perCycleActionLimit: Number((document.getElementById("action-limit") as HTMLInputElement).value), rationale: "Configured in V19 Control" })} className={buttonClass}>Save autonomy</button></div>
          </section>
        </div>
      </div>

      <div role="tabpanel" id="agent-panel-1" aria-labelledby="agent-tab-1" hidden={view !== 1}>
        <section className={cardClass} aria-labelledby="agent-tools-heading">
          <h2 id="agent-tools-heading" className="text-sm font-medium">Tool access</h2><p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-500">Select the tools this Agent may use. Write tools need an approval, except Build mode work on the Agent’s own v19/ branches. Changes are saved with the Agent identity.</p>
          {identityUnavailable && <p role="alert" className="mt-3 text-xs leading-5 text-amber-300">Saved permissions are unavailable. Editing remains disabled until storage is ready.</p>}
          <div className="mt-4 space-y-3">{([['low','Read tools'],['medium','Workspace changes'],['high','High-risk tools']] as const).map(([risk,label]) => <details key={risk} className="rounded-lg border border-white/8">
            <summary className="cursor-pointer px-4 py-3 text-[13px] text-zinc-200"><span>{label}</span><span className="ml-2 text-xs tabular-nums text-zinc-500">{data.tools.filter(tool => tool.riskLevel === risk).length}</span></summary>
            <div className="divide-y divide-white/5 border-t border-white/6">{data.tools.filter(tool => tool.riskLevel === risk).map(tool => <label key={tool.name} className="flex cursor-pointer items-start gap-3 px-4 py-3">
              <input type="checkbox" name="agent-tool" value={tool.name} aria-label={`${tool.name.replaceAll('_',' ')} ${tool.riskLevel}`} defaultChecked={!identityUnavailable && identity.allowedTools.includes(tool.name)} disabled={identityReadOnly} className="mt-0.5 shrink-0 accent-zinc-200" />
              <span className="min-w-0"><span className="block text-xs font-medium text-zinc-200">{tool.name.replaceAll('_',' ')}</span><span className="mt-1 block text-xs leading-5 text-zinc-500">{tool.description}</span></span>
            </label>)}</div>
          </details>)}</div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-zinc-500">Unsaved edits do not change effective permissions.</p><button type="button" disabled={identityReadOnly} onClick={saveIdentity} className={buttonClass}>Save identity</button></div>
        </section>
      </div>

      <div role="tabpanel" id="agent-panel-2" aria-labelledby="agent-tab-2" hidden={view !== 2}>
        <section aria-label="Effective specialized Agent permissions" className={cardClass}>
          <h2 className="text-sm font-medium">Saved Agent profiles</h2><p className="mt-2 max-w-2xl text-xs leading-5 text-zinc-500">Inspect each Agent’s saved tool scope. Operation modes, authorization, and approvals can restrict it further.</p>
          <div className="cockpit-agent-profiles mt-4 grid gap-3 sm:grid-cols-2">{AGENT_PROFILES.map(profile => {
            const tools = identity.enabled ? profileToolNames(profile, identity.allowedTools) : [];
            return <details key={profile.id} className="rounded-lg border border-white/8 p-4 text-xs text-zinc-400"><summary className="cursor-pointer text-zinc-200"><span>{profile.label}</span><span className="mt-1 block pl-4 text-[12px] text-zinc-500">{identityUnavailable ? "Saved permissions unavailable" : `${tools.length} tools in saved policy`}</span></summary><p className="mt-3 leading-5">{profile.description}</p><div className="mt-3 flex flex-wrap gap-2 break-all">{identityUnavailable ? <span>Saved permissions could not be verified.</span> : tools.length ? tools.map(tool => <code key={tool}>{tool}</code>) : <span>No tools currently enabled.</span>}</div></details>;
          })}</div>
        </section>
      </div>
    </div>
  );
}
