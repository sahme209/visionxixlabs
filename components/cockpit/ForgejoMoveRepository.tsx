"use client";

import { useEffect, useState } from "react";

/**
 * "Move this repo to V19 Code": pick a registered GitHub repository, rehearse the move (a checked
 * copy under a separate name, nothing on GitHub changes) or move it (copy, check, protect, register
 * and mirror back to GitHub). Talks to /api/dashboard/forgejo-move, which enforces owner/admin and
 * passes the GitHub token for the mirror to the workspace's own server without storing it.
 */

type Mode = "rehearsal" | "move";
type ItemState = "ready" | "work" | "blocked";
interface ReadinessItem { id: string; state: ItemState; label: string; detail: string }
interface Plan { repository: string; mode: Mode; target: { owner: string; name: string }; readiness: { canStart: boolean; items: ReadinessItem[] }; serverUrl: string | null }
interface SideComparison { total: number; missing: string[]; different: string[] }
interface Comparison { matches: boolean; branches: SideComparison; tags: SideComparison; complete: boolean }
interface Result { repository: string; mode: Mode; target: { owner: string; name: string }; url: string; comparison: Comparison; protectedBranch?: string; rulesCopied?: number; pushMirror?: boolean }

const STATE_TEXT: Record<ItemState, { label: string; tone: string }> = {
  ready: { label: "Ready", tone: "text-emerald-300" },
  work: { label: "Needs a look", tone: "text-zinc-200" },
  blocked: { label: "Blocked", tone: "text-rose-300" },
};

export const MOVE_ERROR_TEXT: Record<string, string> = {
  repository_not_registered: "Register this GitHub repository in V19 first.",
  github_not_connected: "V19's GitHub App can't read this repository. Check the App is installed on it.",
  github_unavailable: "GitHub didn't answer as expected. Try again shortly.",
  forgejo_not_connected: "Connect your V19 Code server first (above).",
  invalid_target: "Use letters, digits, dots, dashes and underscores for the name.",
  not_ready: "Something above is blocked. Fix it, then start again.",
  github_token_required: "Paste a GitHub token with Contents: read and write on this repository, so V19 Code can keep GitHub up to date.",
  governance_enrolled: "This workspace is enrolled in Governance, which holds changes like this one. Ask an owner.",
  copy_still_running: "Your server is still copying. Wait a minute, then press Check the copy.",
  copy_not_found: "The copy isn't on V19 Code yet. If you just started it, wait a minute and check again.",
  copy_differs: "The copy doesn't match GitHub yet. If someone pushed during the copy, check again in a minute.",
  forgejo_auth_failed: "Your server rejected V19's token. Replace it above.",
  forgejo_write_denied: "V19's token can't create repositories on your server. Use a token with repository write access (and admin, for branch protection).",
  forgejo_conflict: "That name already exists on V19 Code. Pick another name.",
  forgejo_not_found: "Your server couldn't find that owner. Use your own login or an organization you belong to.",
  forgejo_api_failed: "Your server didn't answer as expected. Try again shortly.",
  move_unavailable: "V19 couldn't do this right now. Try again shortly.",
};

const ORDER: Record<ItemState, number> = { blocked: 0, work: 1, ready: 2 };

/** Blockers first, then what needs a look, then what is ready; same order as the server within each. */
export function sortReadiness(items: ReadinessItem[]): ReadinessItem[] {
  return items.map((item, index) => ({ item, index })).sort((a, b) => ORDER[a.item.state] - ORDER[b.item.state] || a.index - b.index).map(({ item }) => item);
}

/** One line of counts, e.g. "1 blocked · 2 need a look · 5 ready". */
export function readinessSummary(items: ReadinessItem[]): string {
  const count = (state: ItemState) => items.filter((i) => i.state === state).length;
  const parts = [
    count("blocked") ? `${count("blocked")} blocked` : "",
    count("work") ? `${count("work")} ${count("work") === 1 ? "needs" : "need"} a look` : "",
    count("ready") ? `${count("ready")} ready` : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

const errorText = (code: unknown) => MOVE_ERROR_TEXT[String(code)] ?? MOVE_ERROR_TEXT.move_unavailable;

export function ForgejoMoveRepository({ initialMode = "rehearsal" }: { initialMode?: Mode }) {
  const [repositories, setRepositories] = useState<string[] | null>(null);
  const [repository, setRepository] = useState("");
  const [mode, setMode] = useState<Mode>(initialMode);
  const [targetOwner, setTargetOwner] = useState("");
  const [targetName, setTargetName] = useState("");
  const [githubToken, setGithubToken] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<"" | "plan" | "start" | "verify">("");
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [mismatch, setMismatch] = useState<Comparison | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/dashboard/forgejo-move", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => { if (live) setRepositories(j?.ok ? j.data.repositories : []); })
      .catch(() => { if (live) setRepositories([]); });
    return () => { live = false; };
  }, []);

  function reset() { setPlan(null); setResult(null); setMismatch(null); setMessage(""); }

  async function check(over?: { mode: Mode; targetName: string }) {
    if (!repository) return;
    const useMode = over?.mode ?? mode;
    const useName = over ? over.targetName : targetName;
    setBusy("plan");
    setResult(null); setMismatch(null); setMessage("");
    try {
      const query = new URLSearchParams({ repository, mode: useMode });
      if (targetOwner.trim()) query.set("targetOwner", targetOwner.trim());
      if (useName.trim()) query.set("targetName", useName.trim());
      const j = await (await fetch(`/api/dashboard/forgejo-move?${query}`, { cache: "no-store" })).json();
      if (!j?.ok) { setPlan(null); setMessage(errorText(j?.error)); return; }
      setPlan(j.data);
      if (!targetOwner) setTargetOwner(j.data.target.owner);
      if (!useName) setTargetName(j.data.target.name);
    } catch {
      setMessage(errorText("move_unavailable"));
    } finally {
      setBusy("");
    }
  }

  async function start(verifyOnly: boolean) {
    if (!plan) return;
    setBusy(verifyOnly ? "verify" : "start");
    setMessage(verifyOnly ? "" : "Copying to V19 Code. This can take a few minutes for a big repository; keep this page open.");
    setMismatch(null);
    try {
      const r = await fetch("/api/dashboard/forgejo-move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repository: plan.repository, mode: plan.mode, targetOwner: plan.target.owner, targetName: plan.target.name,
          ...(plan.mode === "move" && githubToken.trim() ? { githubToken: githubToken.trim() } : {}),
          ...(verifyOnly ? { verifyOnly: true } : {}),
        }),
      });
      const j = await r.json().catch(() => null);
      if (j?.ok) { setResult(j.data); setMessage(""); setGithubToken(""); return; }
      if (j?.comparison) setMismatch(j.comparison);
      setMessage(errorText(j?.error));
    } catch {
      setMessage("V19 lost the connection while copying. Your server may still be working: press Check the copy in a minute.");
    } finally {
      setBusy("");
    }
  }

  /** After a matching rehearsal: switch to a real move of the same repository and check it straight away. */
  function moveNow() {
    setMode("move");
    setTargetName("");
    void check({ mode: "move", targetName: "" });
  }

  const canStart = Boolean(plan?.readiness.canStart) && (plan?.mode !== "move" || /^[!-~]{20,255}$/.test(githubToken.trim()));

  return (
    <section aria-labelledby="forgejo-move-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-move-title" className="text-[13px] font-semibold text-zinc-100">Move a repository to V19 Code</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        Copies the full history, every branch and tag, issues, pull requests, labels, milestones, releases and the wiki to your server,
        then checks every branch and tag matches GitHub. Rehearse first: a rehearsal makes a separate copy and changes nothing on GitHub.
        A move also protects the default branch with <code className="text-zinc-300">v19/merge-check</code>, carries over your deploy
        rules, and keeps GitHub as a backup that receives every change. Switching back is pointing clones at GitHub again.
      </p>

      {repositories === null ? (
        <p className="mt-3 text-[12px] text-zinc-400">Loading repositories…</p>
      ) : repositories.length === 0 ? (
        <p className="mt-3 text-[12px] text-zinc-400">No GitHub repositories are registered in V19 yet. Register one in the desktop app under Settings → Repositories.</p>
      ) : (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-[12px] text-zinc-300">
            Repository on GitHub
            <select value={repository} onChange={(e) => { setRepository(e.target.value); setTargetName(""); reset(); }}
              className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-[12px] text-zinc-100">
              <option value="">Choose…</option>
              {repositories.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <fieldset className="text-[12px] text-zinc-300">
            <legend>What to do</legend>
            <div className="mt-1 flex gap-4">
              {(["rehearsal", "move"] as const).map((value) => (
                <label key={value} className="flex items-center gap-1.5">
                  <input type="radio" name="forgejo-move-mode" value={value} checked={mode === value} onChange={() => { setMode(value); setTargetName(""); reset(); }} />
                  {value === "rehearsal" ? "Rehearse" : "Move"}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="text-[12px] text-zinc-300">
            Owner on V19 Code
            <input value={targetOwner} onChange={(e) => { setTargetOwner(e.target.value); setPlan(null); }} placeholder="Your login" maxLength={100}
              className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-[12px] text-zinc-100" />
          </label>
          <label className="text-[12px] text-zinc-300">
            Name on V19 Code
            <input value={targetName} onChange={(e) => { setTargetName(e.target.value); setPlan(null); }} placeholder={mode === "rehearsal" ? "name-rehearsal-date" : "Same as on GitHub"} maxLength={100}
              className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-[12px] text-zinc-100" />
          </label>
        </div>
      )}

      {repository && (
        <div className="mt-3">
          <button type="button" className="cockpit-btn disabled:opacity-50" disabled={busy !== ""} onClick={() => void check()}>
            {busy === "plan" ? "Checking…" : "Check readiness"}
          </button>
        </div>
      )}

      {plan && (
        <div className="mt-4">
          <h3 className="text-[12px] font-medium text-zinc-200">
            {plan.mode === "move" ? "Move" : "Rehearse"} {plan.repository} → {plan.target.owner}/{plan.target.name}
          </h3>
          <p className="mt-1 text-[12px] text-zinc-400">
            {plan.readiness.canStart ? "Ready to start" : "Can't start yet"}<span className="text-zinc-600"> · </span>{readinessSummary(plan.readiness.items)}
          </p>
          <ul className="mt-2 space-y-1.5">
            {sortReadiness(plan.readiness.items).map((item) => (
              <li key={item.id} className="text-[12px] leading-5 text-zinc-300">
                <span className={STATE_TEXT[item.state].tone}>{STATE_TEXT[item.state].label}</span>
                <span className="text-zinc-500"> · </span>
                <span className="font-medium text-zinc-200">{item.label}</span>
                <span className="text-zinc-500"> · </span>
                {item.detail}
              </li>
            ))}
          </ul>
          {plan.mode === "move" && plan.readiness.canStart && (
            <label className="mt-3 block max-w-md text-[12px] text-zinc-300">
              GitHub token for the backup mirror
              <input type="password" autoComplete="off" value={githubToken} onChange={(e) => setGithubToken(e.target.value)} placeholder="github_pat_…"
                className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-[12px] text-zinc-100" />
              <span className="mt-1 block text-zinc-500">A fine-grained token with Contents: read and write on this repository only. V19 passes it to your server and doesn&apos;t keep it.</span>
            </label>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="cockpit-btn cockpit-btn-primary disabled:opacity-50" disabled={!canStart || busy !== ""} onClick={() => void start(false)}>
              {busy === "start" ? "Copying…" : plan.mode === "move" ? "Move to V19 Code" : "Start rehearsal"}
            </button>
            <button type="button" className="cockpit-btn disabled:opacity-50" disabled={busy !== ""} onClick={() => void start(true)}>
              {busy === "verify" ? "Checking…" : "Check the copy"}
            </button>
          </div>
        </div>
      )}

      {message && <p role="status" className="mt-3 text-[12px] text-zinc-300">{message}</p>}

      {mismatch && (
        <div className="mt-2 text-[12px] text-zinc-400">
          {mismatch.branches.missing.length > 0 && <p>Branches not on V19 Code yet: {mismatch.branches.missing.join(", ")}</p>}
          {mismatch.branches.different.length > 0 && <p>Branches at a different commit: {mismatch.branches.different.join(", ")}</p>}
          {mismatch.tags.missing.length > 0 && <p>Tags not on V19 Code yet: {mismatch.tags.missing.join(", ")}</p>}
          {mismatch.tags.different.length > 0 && <p>Tags at a different commit: {mismatch.tags.different.join(", ")}</p>}
        </div>
      )}

      {result && (
        <div role="status" className="mt-3 text-[12px] leading-5 text-zinc-300">
          <p className="text-emerald-300">
            {result.mode === "move" ? "Moved." : "Rehearsal copy matches GitHub."}{" "}
            <a href={result.url} target="_blank" rel="noreferrer" className="text-zinc-100 underline underline-offset-4">Open {result.target.owner}/{result.target.name}</a>
          </p>
          <p>{result.comparison.branches.total} branches and {result.comparison.tags.total} tags match{result.comparison.complete ? "" : " (of the first 1,000 of each)"}.</p>
          {result.protectedBranch && <p>{result.protectedBranch} is protected: no direct pushes, and v19/merge-check must pass to merge.</p>}
          {typeof result.rulesCopied === "number" && <p>{result.rulesCopied} deploy rule{result.rulesCopied === 1 ? "" : "s"} carried over.</p>}
          {result.pushMirror && <p>GitHub now receives every change from V19 Code, on each push and hourly. Point your team&apos;s clones at V19 Code next.</p>}
          {result.mode === "rehearsal" && (
            <>
              <p className="text-zinc-400">Look around the copy in Code, then delete it on your server when you&apos;re done.</p>
              <button type="button" className="cockpit-btn cockpit-btn-primary mt-2 disabled:opacity-50" disabled={busy !== ""} onClick={moveNow}>
                Now move {result.repository}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
