"use client";

import { useState } from "react";

/**
 * V19 merge check on the workspace's own Forgejo / Gitea server: runs on
 * demand here and every 5 minutes on its own. The server talks to
 * /api/dashboard/forgejo-connection/merge-checks; the token never reaches
 * the browser.
 */

type MergeCheckState = "success" | "pending" | "failure";

interface Outcome {
  number: number;
  result: "posted" | "unchanged";
  verdict: { state: MergeCheckState; description: string; reasons?: string[]; approvedIn?: "server" | "v19"; filesWaitingForOwners?: string[]; ignoredApprovals?: string[] };
}

type RepositoryResult =
  | { repository: string; ok: true; outcomes: Outcome[] }
  | { repository: string; ok: false; error: string };

const STATE_TEXT: Record<MergeCheckState, { label: string; tone: string }> = {
  success: { label: "Can merge", tone: "text-emerald-300" },
  pending: { label: "Waiting", tone: "text-amber-300" },
  failure: { label: "Blocked", tone: "text-rose-300" },
};

const ERROR_TEXT: Record<string, string> = {
  forgejo_auth_failed: "The server rejected V19's token. Replace the token above.",
  forgejo_status_write_denied: "The token can read but can't post statuses. Use a token with repository write access.",
  forgejo_api_failed: "The server didn't answer as expected. Try again shortly.",
};

const ASK_ERROR_TEXT: Record<string, string> = {
  no_rule_applies: "No V19 deploy rule covers this pull request's target branch, so there's nothing to approve.",
  pull_request_closed: "This pull request is already closed.",
  pull_request_not_found: "V19 couldn't find this pull request on the server.",
  repository_not_registered: "Register this repository in V19 first.",
  forgejo_not_connected: "Connect your server first.",
};

export function ForgejoMergeChecks() {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<RepositoryResult[] | null>(null);
  const [message, setMessage] = useState("");
  const [asked, setAsked] = useState<Record<string, string>>({});

  async function askForApproval(repository: string, number: number) {
    const key = `${repository}#${number}`;
    setAsked((current) => ({ ...current, [key]: "Asking…" }));
    try {
      const r = await fetch("/api/dashboard/forgejo-connection/merge-approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repository, number }),
      });
      const j = await r.json().catch(() => null);
      const text = j?.ok
        ? (j.data.requests as Array<{ environment: string; status: string }>).map((request) => `${request.environment}: ${request.status === "approved" ? "approved" : "waiting for an approver"}`).join(" · ")
        : ASK_ERROR_TEXT[j?.error] ?? "V19 couldn't ask for approval. Try again shortly.";
      setAsked((current) => ({ ...current, [key]: text }));
    } catch {
      setAsked((current) => ({ ...current, [key]: "V19 couldn't reach the server. Try again shortly." }));
    }
  }

  async function run() {
    setBusy(true);
    setMessage("");
    try {
      const r = await fetch("/api/dashboard/forgejo-connection/merge-checks", { method: "POST" });
      const j = await r.json();
      if (!j?.ok) { setMessage("V19 couldn't run the merge check. Try again shortly."); return; }
      if (!j.data.connected) { setMessage("Connect your server first."); setResults(null); return; }
      setResults(j.data.repositories as RepositoryResult[]);
    } catch {
      setMessage("V19 couldn't reach the server. Try again shortly.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="forgejo-merge-checks-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h2 id="forgejo-merge-checks-title" className="text-[13px] font-semibold text-zinc-100">Merge check</h2>
          <p className="mt-1 text-[11.5px] leading-5 text-zinc-400">
            On every open pull request, V19 posts <code className="text-zinc-300">v19/merge-check</code> using the same deploy rules
            your environments use: an approval on the latest commit from someone other than the author, a change ticket where a rule
            needs one, passing tests where a rule needs them, and code owner approval where a rule needs it (read from CODEOWNERS on the
            target branch). It runs every 5 minutes. A pull request can also be approved here in V19: ask below, and your environment&apos;s
            approvers decide in Governance or in the desktop app. That approval covers the current commit only.
          </p>
          <p className="mt-2 text-[11.5px] leading-5 text-zinc-400">
            To block merges until it passes: register the repository in V19, give V19 a token with repository write access, and in the
            server&apos;s branch protection turn on status checks and require <code className="text-zinc-300">v19/merge-check</code>.
          </p>
        </div>
        <button type="button" disabled={busy} onClick={run}
          className="rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-[12px] text-zinc-100 hover:bg-white/10 disabled:opacity-50">
          {busy ? "Checking…" : "Check now"}
        </button>
      </div>
      {message && <p role="status" className="mt-3 text-[11.5px] text-zinc-300">{message}</p>}
      {results && (
        <div className="mt-3 space-y-3">
          {results.length === 0 && (
            <p className="text-[11.5px] text-zinc-400">No repositories on this server are registered in V19 yet. Register one in the desktop app under Settings → Repositories, provider V19 Code.</p>
          )}
          {results.map((repo) => (
            <div key={repo.repository}>
              <h3 className="text-[12px] font-medium text-zinc-200">{repo.repository}</h3>
              {!repo.ok ? (
                <p role="alert" className="mt-1 text-[11.5px] text-rose-300">{ERROR_TEXT[repo.error] ?? ERROR_TEXT.forgejo_api_failed}</p>
              ) : repo.outcomes.length === 0 ? (
                <p className="mt-1 text-[11.5px] text-zinc-400">No open pull requests.</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {repo.outcomes.map((outcome) => (
                    <li key={outcome.number} className="text-[11.5px] text-zinc-300">
                      <span className="text-zinc-400">#{outcome.number}</span>{" "}
                      <span className={STATE_TEXT[outcome.verdict.state].tone}>{STATE_TEXT[outcome.verdict.state].label}</span>
                      {" · "}{outcome.verdict.description}
                      {outcome.verdict.approvedIn === "v19" && <span className="text-zinc-400"> (approved in V19)</span>}
                      {outcome.verdict.filesWaitingForOwners && outcome.verdict.filesWaitingForOwners.length > 0 && (
                        <span className="block text-zinc-400">Waiting for code owners: {outcome.verdict.filesWaitingForOwners.join(", ")}</span>
                      )}
                      {outcome.verdict.ignoredApprovals && outcome.verdict.ignoredApprovals.length > 0 && (
                        <span className="block text-zinc-400">Didn&apos;t count (wrote or committed part of it): {outcome.verdict.ignoredApprovals.join(", ")}</span>
                      )}
                      {(outcome.verdict.reasons?.includes("approval_missing") || outcome.verdict.reasons?.includes("approval_from_contributor")) && (
                        <span className="mt-1 block">
                          <button type="button" disabled={asked[`${repo.repository}#${outcome.number}`] === "Asking…"} onClick={() => void askForApproval(repo.repository, outcome.number)}
                            className="rounded-md border border-white/15 px-2 py-0.5 text-[11px] text-zinc-200 hover:bg-white/10 disabled:opacity-50">
                            Ask for approval in V19
                          </button>
                          {asked[`${repo.repository}#${outcome.number}`] && <span role="status" className="ml-2 text-zinc-400">{asked[`${repo.repository}#${outcome.number}`]}</span>}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
