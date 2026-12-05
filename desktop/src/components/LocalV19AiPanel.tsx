import { useEffect, useState } from "react";
import { Notice } from "./Notice";
import type { PolicyExplainOutput } from "../../../lib/ai/v19ai/v19AiContract";
import {
  LOCAL_V19_AI_SAMPLE, LOCAL_V19_AI_SETUP, localV19AiStatus, runLocalV19AiTask, type LocalV19AiStatus,
} from "../lib/v19AiLocal";

const STATUS_TEXT: Record<LocalV19AiStatus["state"], string> = {
  ready: "Ready on this device",
  slot_missing: "Ollama is running, but the v19-ai model is not installed",
  not_running: "Ollama is not running on this device",
  unavailable: "Not available in this build",
};

/** Settings → Models: free starter AI that runs V19 AI locally ($0, nothing leaves the device). */
export function LocalV19AiPanel() {
  const [status, setStatus] = useState<LocalV19AiStatus | null>(null);
  const [check, setCheck] = useState(0);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<PolicyExplainOutput | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void localV19AiStatus().then((s) => { if (live) setStatus(s); });
    return () => { live = false; };
  }, [check]);

  async function tryIt() {
    if (!status) return;
    setBusy(true); setError(null); setAnswer(null);
    const result = await runLocalV19AiTask("policy_explain", LOCAL_V19_AI_SAMPLE, status);
    setBusy(false);
    if (result.ok) setAnswer(result.output); else setError(result.message);
  }

  return <section aria-labelledby="local-v19-ai-heading" className="mt-6 rounded-xl border border-white/[0.07] bg-white/2 p-4">
    <div className="flex items-start justify-between gap-4">
      <div>
        <h3 id="local-v19-ai-heading" className="text-sm text-zinc-200">Free starter AI on this device (preview)</h3>
        <p className="mt-1 text-[12px] leading-5 text-zinc-400">V19 AI explains policy checks, risk and evidence using a local model. It is free, runs only on this computer and never approves or runs a change.</p>
      </div>
      <button type="button" onClick={() => setCheck((n) => n + 1)} className="shrink-0 text-xs text-zinc-300 underline underline-offset-2">Check again</button>
    </div>
    <p role="status" className="mt-3 text-xs text-zinc-300">{status ? STATUS_TEXT[status.state] : "Checking this device…"}{status?.state === "ready" && <span className="text-zinc-500"> · {status.model}</span>}</p>
    {(status?.state === "not_running" || status?.state === "slot_missing") && <div className="mt-3 text-[12px] leading-5 text-zinc-400">
      <p>{status.state === "not_running" ? "Install Ollama from ollama.com and open it, then run:" : "Run these two commands in Terminal:"}</p>
      <pre className="mt-2 overflow-x-auto rounded-md bg-black/30 p-2 text-zinc-300">{LOCAL_V19_AI_SETUP.join("\n")}</pre>
    </div>}
    {status?.state === "ready" && <button type="button" disabled={busy} onClick={() => void tryIt()} className="btn-secondary mt-3 disabled:opacity-45">{busy ? "Asking V19 AI…" : "Try a sample policy check"}</button>}
    {error && <Notice className="mt-3">{error}</Notice>}
    {answer && <div className="mt-3 rounded-md bg-black/20 p-3 text-xs text-zinc-300">
      <p><strong>{answer.verdict === "block" ? "Blocked" : "Allowed"}</strong>{answer.failed_rules.length > 0 && ` · ${answer.failed_rules.join(", ")}`}</p>
      <p className="mt-1">{answer.explanation}</p>
      {answer.next_steps.length > 0 && <ul className="mt-1 list-disc pl-4">{answer.next_steps.map((s) => <li key={s}>{s}</li>)}</ul>}
      <p className="mt-2 text-[12px] text-zinc-500">Sample change, advisory only. The service still enforces the real policy.</p>
    </div>}
  </section>;
}
