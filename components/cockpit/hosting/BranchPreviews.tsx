"use client";

/**
 * Previews tab, "Branches": every push to a chosen branch gets its own preview at an address that follows the
 * branch (like Vercel's branch URLs). Lists the branch previews and, for owners and admins, the branch patterns and
 * the branches that answer on their own custom domain (like Vercel's "assign a domain to a Git branch").
 */
import { useState, type ReactNode } from "react";
import { BRANCH_PREVIEW_IDLE_DAYS, MAX_BRANCH_DOMAINS, MAX_BRANCH_PATTERNS, MAX_BRANCH_PREVIEWS, describeBranchPreviews, validateBranchPreviews, type BranchDomain, type BranchPreviewsError } from "@/lib/hosting/hostingBranchPreviews";
import type { DomainSetup } from "@/lib/hosting/hostingDomainSetup";
import { RolloutPill, shortSha, timeAgo } from "./hostingUi";
import type { OpsAction } from "./OpsTabs";
import { ShareLink } from "./ShareLink";

export interface BranchPreviewRow {
  id: string; slot: string; status: string; commitSha: string; branch: string | null; pullRequestTitle: string | null;
  createdAt: string; removedAt: string | null; url?: string | null; ownDomain?: { domain: string; setup: DomainSetup } | null;
}

const DOMAIN_HELP: Partial<Record<BranchPreviewsError, string>> = {
  branch_domain_invalid: "Write each line as a branch name, a space, then a domain such as staging.example.com.",
  too_many_branch_domains: `Keep it to ${MAX_BRANCH_DOMAINS} branch domains.`,
  branch_domain_not_previewed: "Each branch with a domain must be one the branches above give a preview.",
  branch_domain_repeated: "Each branch and each domain can appear only once.",
};

/** "staging staging.example.com" lines → pairs (a line without both parts stays as written, so it's reported). */
function parseDomainLines(text: string): Array<{ branch: string; domain: string }> {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const [branch = "", domain = "", ...more] = l.split(/\s+/); return { branch, domain: more.length ? `${domain} ${more.join(" ")}` : domain }; });
}

export function BranchPreviewsPanel({ signInOn, rows, patterns, domains, previewsEnabled, canEdit, busy, act, selected, onSelect, setupCard }: {
  signInOn: boolean; rows: BranchPreviewRow[]; patterns: string[] | null; domains: BranchDomain[] | null; previewsEnabled: boolean; canEdit: boolean; busy: boolean; act: OpsAction;
  selected: string | null; onSelect: (id: string) => void; setupCard: (domain: string, setup: DomainSetup) => ReactNode;
}) {
  const saved = patterns ?? [];
  const savedDomains = domains ?? [];
  const savedDomainText = savedDomains.map((d) => `${d.branch} ${d.domain}`).join("\n");
  const [draft, setDraft] = useState<string | null>(null);
  const [domainDraft, setDomainDraft] = useState<string | null>(null);
  const text = draft ?? saved.join("\n");
  const domainText = domainDraft ?? savedDomainText;
  const list = text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  const check = validateBranchPreviews(list, parseDomainLines(domainText));
  const domainError = !check.ok && check.error in DOMAIN_HELP ? DOMAIN_HELP[check.error] : null;
  const changed = (draft !== null && list.join("\n") !== saved.join("\n")) || (domainDraft !== null && parseDomainLines(domainText).map((d) => `${d.branch} ${d.domain}`).join("\n") !== savedDomainText);
  const save = async () => {
    if (!check.ok) return;
    const r = await act({ action: "branch_previews", branches: check.value.branches, domains: check.value.domains }, check.value.branches.length ? `Branch previews saved. The next push to a matching branch builds its preview; branches that no longer match lost theirs.${check.value.domains.length ? " Branch domains reach the server at its next check-in." : ""}` : "Branch previews turned off and their previews removed.");
    if (r.ok) { setDraft(null); setDomainDraft(null); }
  };
  return (
    <section aria-labelledby="branch-previews-heading">
      <h3 id="branch-previews-heading" className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-400">Branches</h3>
      <p className="mb-2 text-sm text-zinc-300">{patterns === null ? "Loading…" : describeBranchPreviews({ branches: saved, domains: savedDomains })}.</p>
      {rows.length > 0 && (
        <ul className="mb-3 space-y-2" aria-label="Branch previews">
          {rows.map((p) => (
            <li key={p.id} className={`hosting-card p-3 ${selected === p.id ? "border-white/20" : ""}`}>
              <button type="button" className="block w-full text-left" onClick={() => onSelect(p.id)} aria-pressed={selected === p.id}>
                <span className="flex items-center gap-2 text-sm"><span className="hosting-mono truncate text-zinc-100">{p.branch}</span><span className="ml-auto"><RolloutPill status={p.status} /></span></span>
                <span className="mt-1 block truncate text-xs text-zinc-400">{p.pullRequestTitle ? `${p.pullRequestTitle} · ` : ""}<span className="hosting-mono">{shortSha(p.commitSha)}</span> · {timeAgo(p.createdAt)}</span>
              </button>
              {p.url && p.status === "healthy" && <a href={p.url} target="_blank" rel="noreferrer" className="hosting-mono mt-2 block truncate text-xs text-zinc-200 hover:text-white">{p.url.replace("https://", "")} ↗</a>}
              {p.url && p.status === "healthy" && <ShareLink rolloutId={p.id} act={act} signInOn={signInOn} />}
              {p.ownDomain && p.ownDomain.setup.step !== "ready" && <div className="mt-2"><p className="mb-1 text-xs text-zinc-400">Its own domain, <span className="hosting-mono text-zinc-300">{p.ownDomain.domain}</span>:</p>{setupCard(p.ownDomain.domain, p.ownDomain.setup)}</div>}
              {p.removedAt && <p className="mt-1 text-xs text-zinc-500">Removed {timeAgo(p.removedAt)}.</p>}
            </li>
          ))}
        </ul>
      )}
      {rows.length === 0 && saved.length > 0 && previewsEnabled && <p className="mb-3 text-sm text-zinc-400">No branch previews yet. Push to a matching branch and V19 builds it at an address that stays the same on every push.</p>}
      {!previewsEnabled && saved.length > 0 && <p className="mb-3 text-sm text-zinc-400">Previews are off for this app, so branches aren&apos;t built either. Turn them on under Settings.</p>}
      {canEdit && patterns !== null && (
        <div className="hosting-card space-y-2 p-3">
          <label htmlFor="branch-patterns" className="block text-xs text-zinc-300">Branches that get a preview, one per line. <span className="hosting-mono">*</span> stands for anything, so <span className="hosting-mono">feature/*</span> or <span className="hosting-mono">*</span> for every branch.</label>
          <textarea id="branch-patterns" rows={3} className="hosting-input hosting-mono text-xs" value={text} placeholder={"feature/*\nstaging"} onChange={(e) => setDraft(e.target.value)} aria-invalid={!check.ok} aria-describedby="branch-patterns-help" />
          <p id="branch-patterns-help" className="text-xs text-zinc-400">
            {!check.ok && !domainError ? (check.error === "too_many_branch_patterns" ? `Keep it to ${MAX_BRANCH_PATTERNS} branch patterns.` : "Use branch names or patterns like feature/*.")
              : `Skipped: a branch an environment deploys from, and a branch with an open pull request (it has that preview). At most ${MAX_BRANCH_PREVIEWS} live; a branch nobody pushes to for ${BRANCH_PREVIEW_IDLE_DAYS} days, or that is deleted, loses its preview. Plain variables only, never V19 secrets.`}
          </p>
          <label htmlFor="branch-domains" className="block pt-1 text-xs text-zinc-300">Branches with their own domain, one per line: the branch name, a space, then the domain. Optional.</label>
          <textarea id="branch-domains" rows={2} className="hosting-input hosting-mono text-xs" value={domainText} placeholder="staging staging.example.com" onChange={(e) => setDomainDraft(e.target.value)} aria-invalid={Boolean(domainError)} aria-describedby="branch-domains-help" />
          <p id="branch-domains-help" className="text-xs text-zinc-400">{domainError ?? `The branch's preview answers on that domain too, with the same protection, once its DNS points at the preview server. A domain an environment or another app uses can't be used. At most ${MAX_BRANCH_DOMAINS}.`}</p>
          <div className="flex gap-2">
            <button type="button" className="hosting-btn hosting-btn-primary" disabled={busy || !changed || !check.ok} onClick={save}>Save branches</button>
            {(draft !== null || domainDraft !== null) && <button type="button" className="hosting-btn" disabled={busy} onClick={() => { setDraft(null); setDomainDraft(null); }}>Cancel</button>}
          </div>
        </div>
      )}
    </section>
  );
}
