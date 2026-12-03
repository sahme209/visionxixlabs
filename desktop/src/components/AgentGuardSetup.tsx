import { useState } from "react";
import { open } from "@tauri-apps/plugin-shell";
import { GUARD_DOCS_PATH, guardSetupSteps, type GuardAgent } from "../lib/agentGuard";

const WEB_BASE = "https://visionxixlabs.com";

/**
 * Settings → Agents: connect a coding agent on this computer (Claude Code or Cursor) to V19 with the
 * `vxl guard` hook, so risky shell commands wait for the agent gateway. Shows commands only; it runs
 * nothing and changes no file.
 */
export function AgentGuardSetup() {
  const [agent, setAgent] = useState<GuardAgent>("claude-code");
  const [copied, setCopied] = useState<number | null>(null);
  const steps = guardSetupSteps(agent);

  async function copy(index: number, text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(index); } catch { setCopied(null); }
  }

  return <section aria-labelledby="agent-guard-heading" className="mb-6 rounded-xl border border-white/[0.07] bg-white/2 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 id="agent-guard-heading" className="text-sm text-zinc-200">Connect your coding agent</h3>
        <p className="mt-1 max-w-xl text-[11px] leading-5 text-zinc-400">The V19 guard is a hook for Claude Code or Cursor. Ordinary commands run as usual. Commands that deploy, change infrastructure, migrate a database, read a secret or delete something wait for V19 first, and run once a person approves that exact command.</p>
      </div>
      <div role="group" aria-label="Agent" className="flex shrink-0 rounded-lg border border-white/10 p-0.5 text-[11px]">
        {(["claude-code", "cursor"] as const).map(id => <button key={id} data-help-id="settings.agents.guard-agent" type="button" aria-pressed={agent === id} onClick={() => { setAgent(id); setCopied(null); }} className={`rounded-md px-2.5 py-1 ${agent === id ? "bg-white/10 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`}>{id === "claude-code" ? "Claude Code" : "Cursor"}</button>)}
      </div>
    </div>
    <ol className="mt-4 space-y-3">
      {steps.map((step, i) => <li key={`${agent}-${i}`} className="text-[11px] leading-5 text-zinc-300">
        <p><span className="text-zinc-500">{i + 1}.</span> {step.text}</p>
        {step.command && <div className="mt-1.5 flex items-start gap-2">
          <code className="min-w-0 flex-1 break-all rounded-md border border-white/10 bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-zinc-200">{step.command}</code>
          <button data-help-id="settings.agents.guard-copy" type="button" onClick={() => void copy(i, step.command!)} className="shrink-0 rounded-md border border-white/10 px-2 py-1.5 text-[11px] text-zinc-300 hover:bg-white/6">{copied === i ? "Copied" : "Copy"}</button>
        </div>}
      </li>)}
    </ol>
    <p className="mt-3 text-[11px] text-zinc-500">If V19 can&apos;t be reached, the guard blocks risky commands. It never approves a command your agent&apos;s own rules would stop, and commands it doesn&apos;t recognize are left to those rules.</p>
    <button data-help-id="settings.agents.guard-docs" type="button" onClick={() => void open(`${WEB_BASE}${GUARD_DOCS_PATH}`)} className="mt-2 text-[11px] text-zinc-300 underline underline-offset-2 hover:text-white">How the guard decides</button>
  </section>;
}
