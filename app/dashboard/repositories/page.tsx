"use client";

/**
 * /dashboard/repositories — Phase 459.
 * Inventory of repos with provider badge, protection strength,
 * open PR count, recent tag count, last workflow status.
 */

import { useEffect, useState } from "react";
import {
  CodeBracketSquareIcon,
  ShieldCheckIcon,
  ExclamationTriangleIcon,
  ChartBarIcon,
} from "@heroicons/react/24/outline";
import { PageIntro } from "@/components/dashboard/PageIntro";
import { GitLabConnectionPanel } from "@/components/cockpit/GitLabConnectionPanel";
import {RepositorySyncControls} from "@/components/cockpit/RepositorySyncControls";
import { ForgejoConnectionPanel } from "@/components/cockpit/ForgejoConnectionPanel";

interface ListRow {
  id: string;
  provider: "github" | "gitlab" | "azuredevops" | "forgejo" | "other";
  displayName: string;
  remoteUrl: string;
  defaultBranch: string;
  protectionStrength: "strong" | "weak" | "none";
  flavorBadge: string | null;
  openPrCount: number;
  recentTagCount: number;
  lastWorkflow: {
    name: string;
    state: "queued" | "in_progress" | "completed";
    conclusion: string | null;
    startedAtIso: string | null;
  } | null;
}

interface DigestData {
  generatedAt: string;
  repositories: ListRow[];
  summary: { total: number; byProvider: Record<string, number>; weakProtection: number };
}

type RespBody =
  | { ok: true; data: DigestData }
  | { ok: false; error: string; hint?: string };

const PROVIDER_LABEL: Record<ListRow["provider"], string> = {
  github: "GitHub",
  gitlab: "GitLab",
  azuredevops: "Azure DevOps",
  forgejo: "Forgejo / Gitea",
  other: "Other",
};

const PROTECTION_CLASS: Record<ListRow["protectionStrength"], string> = {
  strong: "bg-emerald-500/15 text-emerald-300 border-emerald-500/25",
  weak:   "bg-white/15 text-zinc-300 border-white/25",
  none:   "bg-rose-500/15 text-rose-300 border-rose-500/25",
};

function workflowToneFor(r: ListRow): string {
  if (!r.lastWorkflow) return "bg-zinc-700/40 text-zinc-300 border-zinc-700/40";
  if (r.lastWorkflow.state !== "completed") return "bg-white/15 text-zinc-300 border-white/25";
  if (r.lastWorkflow.conclusion === "success") return "bg-emerald-500/15 text-emerald-300 border-emerald-500/25";
  return "bg-rose-500/15 text-rose-300 border-rose-500/25";
}

export default function RepositoriesPage() {
  const [resp, setResp] = useState<RespBody | null>(null);
  const [loading, setLoading] = useState(true);
  const [networkError, setNetworkError] = useState<string | null>(null);

  function loadList() {
    setLoading(true);
    setNetworkError(null);
    fetch("/api/dashboard/repository-list", { credentials: "include" })
      .then((r) => r.json())
      .then((j: RespBody) => setResp(j))
      .catch((e) => setNetworkError(e instanceof Error ? e.message : "Network error."))
      .finally(() => setLoading(false));
  }

  useEffect(() => { loadList(); }, []);

  const data = resp?.ok ? resp.data : null;
  const errorBody = resp && !resp.ok ? resp : null;

  return (
    <div className="relative">
      <PageIntro
        kicker={`ReleaseOps · repositories${data ? ` · ${data.summary.total} tracked` : ""}`}
        title={<>Every repo. <span className="text-zinc-500">One audit lens.</span></>}
        description="Inventory of repositories the platform discovers via GitHub / GitLab / Azure DevOps / self-hosted Forgejo and Gitea adapters. Drives branch validation, release-tag diffs, evidence packs."
        helps="See which repos have weak branch protection, which have open work, which workflows last ran, and whether the standby copies on your own Git server are up to date."
        connectFirst="Connect a Git provider in Connectors. Where enabled, workspace managers can register and verify GitLab read access on a tracked repository. For code on your own Forgejo or Gitea server, connect the server below and register each repository with its https:// URL. Pull mirrors on that server show up as standby copies, and the cockpit (Integrations → V19 Code) runs the v19/merge-check on its pull requests."
        engineers={["DevOps", "Release Captain", "Security"]}
        requiresApproval="Configuration edits (protection settings, PR templates) belong on the provider side."
        actions={[
          { label: "Releases",       href: "/dashboard/releases" },
          { label: "Connector setup", href: "/dashboard/connector-setup" },
        ]}
        safetyNote="Per-org isolation · 18 branch-validation checks read from this inventory · register repos manually or via webhooks"
      />

      <NewRepositoryPanel onCreated={loadList} />
      <ForgejoConnectionPanel />

      {loading && (
        <div className="rounded-2xl border border-white/6 bg-white/2 p-5 mb-6 text-[12px] text-zinc-400">
          Loading repositories…
        </div>
      )}

      {!loading && networkError && (
        <div role="alert" aria-live="assertive" className="rounded-2xl border border-rose-500/18 bg-rose-500/4 p-5 mb-6 text-[13px] text-zinc-300">
          {networkError}
        </div>
      )}

      {!loading && errorBody?.error === "migration_pending" && (
        <div role="alert" aria-live="assertive" className="rounded-2xl border border-white/18 bg-white/4 p-5 mb-6">
          <div className="flex items-center gap-2 mb-1">
            <ExclamationTriangleIcon className="h-4 w-4 text-zinc-300" />
            <p className="text-[12px] font-semibold text-zinc-200">Schema migration pending</p>
          </div>
          <p className="text-[12.5px] text-zinc-300">{errorBody.hint}</p>
        </div>
      )}

      {!loading && errorBody?.error === "auth_required" && (
        <div role="alert" aria-live="assertive" className="rounded-2xl border border-white/18 bg-white/4 p-5 mb-6 text-[13px] text-zinc-300">
          Sign in required.
        </div>
      )}

      {data && (
        <>
          <div className="mb-6 grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat icon={CodeBracketSquareIcon} label="Total" value={String(data.summary.total)} tone="zinc" />
            <Stat icon={ShieldCheckIcon} label="Strong protection" value={String(data.summary.total - data.summary.weakProtection)} tone={data.summary.total - data.summary.weakProtection === data.summary.total ? "emerald" : "zinc"} />
            <Stat icon={ExclamationTriangleIcon} label="Weak / none" value={String(data.summary.weakProtection)} tone={data.summary.weakProtection > 0 ? "rose" : "zinc"} />
            <Stat icon={ChartBarIcon} label="Providers" value={String(Object.keys(data.summary.byProvider).length)} tone="zinc" />
          </div>

          {data.repositories.length === 0 ? (
            <div className="rounded-2xl border border-white/6 bg-white/2 p-8 text-center text-[13px] text-zinc-400">
              No repositories tracked yet. Connect a Git provider to start populating.
            </div>
          ) : (
            <div className="space-y-3 mb-8">
              {data.repositories.map((r) => (
                <div key={r.id} className="rounded-2xl border border-white/6 bg-white/2 p-4">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:flex-1">
                      <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-zinc-700/40 text-zinc-300 border border-zinc-600/40 shrink-0">
                        {PROVIDER_LABEL[r.provider]}
                      </span>
                      <p className="text-[13px] font-semibold text-white truncate">{r.displayName}</p>
                      <span className="max-w-[38%] shrink-0 truncate text-[10px] font-mono text-zinc-500">default: {r.defaultBranch}</span>
                      {r.flavorBadge && (
                        <span className="text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-white/5 text-zinc-300 border border-white/8">
                          {r.flavorBadge}
                        </span>
                      )}
                    </div>
                    <div className="flex max-w-full flex-wrap items-center gap-1.5">
                      <span className={`text-[9.5px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-sm border ${PROTECTION_CLASS[r.protectionStrength]}`}>
                        {r.protectionStrength} protection
                      </span>
                      <span className="text-[9.5px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-white/5 text-zinc-300 border border-white/8">
                        {r.openPrCount} open PR{r.openPrCount === 1 ? "" : "s"}
                      </span>
                      <span className="text-[9.5px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-white/5 text-zinc-300 border border-white/8">
                        {r.recentTagCount} tag{r.recentTagCount === 1 ? "" : "s"}
                      </span>
                      {r.lastWorkflow && (
                        <span className={`text-[9.5px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-sm border ${workflowToneFor(r)}`}>
                          {r.lastWorkflow.state === "completed"
                            ? `${r.lastWorkflow.name} · ${r.lastWorkflow.conclusion ?? "completed"}`
                            : `${r.lastWorkflow.name} · ${r.lastWorkflow.state}`}
                        </span>
                      )}
                    </div>
                  </div>
                  {(r.provider === "github" || r.provider === "azuredevops") && <RepositorySyncControls repositoryId={r.id} />}
                  {r.provider === "forgejo" && <RepositorySyncControls repositoryId={r.id} />}
                  {r.provider === "gitlab" && <GitLabConnectionPanel repositoryId={r.id}>
                    <RepositorySyncControls repositoryId={r.id} />
                  </GitLabConnectionPanel>}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Stat({ icon: Icon, label, value, tone }: { icon: typeof CodeBracketSquareIcon; label: string; value: string; tone: "emerald" | "amber" | "rose" | "zinc" }) {
  const cls = {
    emerald: "border-emerald-500/18 bg-emerald-500/3 text-emerald-200",
    amber:   "border-white/18 bg-white/3 text-zinc-200",
    rose:    "border-rose-500/18 bg-rose-500/3 text-rose-200",
    zinc:    "border-white/6 bg-white/2 text-zinc-200",
  }[tone];
  return (
    <div className={`rounded-xl border ${cls} p-3`}>
      <p className="text-[9px] font-mono uppercase tracking-wider opacity-70">{label}</p>
      <div className="flex items-center gap-2 mt-1">
        <Icon className="h-4 w-4 opacity-80" />
        <p className="text-[20px] font-bold">{value}</p>
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────
   Phase 494 — register a new repository.
   ────────────────────────────────────────────────────────────── */

type NewRepoState =
  | { kind: "closed" }
  | { kind: "open" }
  | { kind: "submitting" }
  | { kind: "ok"; created: boolean; displayName: string }
  | { kind: "error"; message: string };

function NewRepositoryPanel({ onCreated }: { onCreated: () => void }) {
  const [state, setState] = useState<NewRepoState>({ kind: "closed" });
  const [provider, setProvider] = useState<"github" | "gitlab" | "azuredevops" | "forgejo" | "other">("github");
  const [owner, setOwner] = useState("");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("");
  const [flavor, setFlavor] = useState("");

  function reset() {
    setProvider("github"); setOwner(""); setName(""); setUrl(""); setDefaultBranch(""); setFlavor("");
    setState({ kind: "closed" });
  }

  async function submit() {
    setState({ kind: "submitting" });
    try {
      const res = await fetch("/api/dashboard/repository-create", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider, remoteOwner: owner, remoteName: name,
          ...(url ? { remoteUrl: url } : {}),
          ...(defaultBranch ? { defaultBranch } : {}),
          ...(flavor ? { repoFlavor: flavor } : {}),
        }),
      });
      const j = await res.json();
      if (j.ok) {
        setState({ kind: "ok", created: j.data.created, displayName: j.data.displayName });
        onCreated();
        setTimeout(reset, 1200);
      } else {
        setState({ kind: "error", message: j.hint ?? j.error });
      }
    } catch (e) {
      setState({ kind: "error", message: e instanceof Error ? e.message : "network error" });
    }
  }

  if (state.kind === "closed") {
    return (
      <div className="mb-6 flex justify-end">
        <button
          type="button"
          onClick={() => setState({ kind: "open" })}
          className="px-3 py-1.5 rounded-lg border border-white/12 bg-white/2.5 text-[12px] font-semibold text-white hover:bg-orange-500/12 transition-colors"
        >
          + Register repository
        </button>
      </div>
    );
  }

  const busy = state.kind === "submitting";
  return (
    <div className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-5">
      <div className="flex items-center justify-between mb-3">
        <p className="text-[13px] font-semibold text-orange-100">New repository</p>
        <button type="button" onClick={reset} className="text-[11px] font-mono text-zinc-400 hover:text-zinc-200" disabled={busy}>cancel</button>
      </div>
      <div className="grid grid-cols-3 gap-3 mb-3">
        <label className="block">
          <span className="block text-[10px] font-mono uppercase tracking-wider text-zinc-400 mb-1">Provider</span>
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as typeof provider)}
            disabled={busy}
            className="w-full rounded-lg border border-white/8 bg-black/30 px-3 py-2 text-[12.5px] text-zinc-100 disabled:opacity-50"
          >
            <option value="github">GitHub</option>
            <option value="gitlab">GitLab</option>
            <option value="azuredevops">Azure DevOps</option>
            <option value="forgejo">Forgejo / Gitea (self-hosted)</option>
            <option value="other">Other</option>
          </select>
        </label>
        <Field label="Owner / org" value={owner} onChange={setOwner} placeholder="acme" disabled={busy} />
        <Field label="Repo name"   value={name}  onChange={setName}  placeholder="checkout" disabled={busy} />
      </div>
      <div className="grid grid-cols-3 gap-3 mb-3">
        <Field label="Remote URL (optional)" value={url} onChange={setUrl} placeholder="auto-derived if blank" disabled={busy} />
        <Field label="Default branch"        value={defaultBranch} onChange={setDefaultBranch} placeholder="main" disabled={busy} />
        <Field label="Flavor tag"            value={flavor} onChange={setFlavor} placeholder="service · infra · monorepo" disabled={busy} />
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={submit}
          disabled={busy || !owner || !name}
          className="px-3 py-1.5 rounded-lg border border-orange-500/40 bg-orange-500/12 text-[12px] font-semibold text-orange-100 hover:bg-orange-500/20 disabled:opacity-50 disabled:cursor-wait transition-colors"
        >
          {busy ? "Submitting…" : "Register"}
        </button>
        {state.kind === "ok" && (
          <span className="text-[11.5px] font-mono text-emerald-300">
            ✓ {state.created ? "created" : "already existed"} · {state.displayName}
          </span>
        )}
        {state.kind === "error" && (
          <span className="text-[11.5px] font-mono text-rose-300">✗ {state.message}</span>
        )}
      </div>
    </div>
  );
}

function Field({ label, value, onChange, placeholder, disabled }: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; disabled?: boolean;
}) {
  return (
    <label className="block">
      <span className="block text-[10px] font-mono uppercase tracking-wider text-zinc-400 mb-1">{label}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        className="w-full rounded-lg border border-white/8 bg-black/30 px-3 py-2 text-[12.5px] text-zinc-100 placeholder:text-zinc-600 focus:border-orange-500/40 focus:outline-hidden disabled:opacity-50"
      />
    </label>
  );
}
