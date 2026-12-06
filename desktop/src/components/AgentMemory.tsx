import { useEffect, useState } from "react";
import { Brain, Plus, Trash2 } from "lucide-react";
import { desktopClient, type AgentMemorySummary } from "../lib/desktopClient";
import { plainError } from "../lib/errorMessages";

const ADD_ERRORS: Record<string, string> = {
  memory_text_required: "Write what the Agent should remember.",
  memory_text_too_long: "Keep it to one short sentence (300 characters).",
  memory_looks_secret: "That looks like a key, token or password, so it wasn't saved. The Agent never keeps secrets in memory.",
  memory_limit_reached: "You have 50 memories. Remove one first.",
};

/**
 * Memory in the Agent's Details panel: what the person asked the Agent to
 * remember across chats, with Remove and a box to add one by hand. Only the
 * person can see their own memories.
 */
export function AgentMemorySection({ revision }: { revision: number }) {
  const [memories, setMemories] = useState<AgentMemorySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void Promise.resolve().then(() => desktopClient.listAgentMemories()).catch(() => ({ ok: false as const, error: "memory_unavailable" })).then(result => {
      if (!current) return;
      if (result.ok) { setMemories(result.data.memories); setError(null); setUnavailable(false); }
      else if (result.error === "HTTP 404" || result.error === "memory_unavailable") { setMemories([]); setError(null); setUnavailable(true); }
      else { setMemories(null); setError(plainError(result.error, "Memory couldn't be loaded. Nothing was lost.")); }
    });
    return () => { current = false; };
  }, [revision, attempt]);

  async function forget(memory: AgentMemorySummary) {
    setBusy(memory.id);
    const result = await desktopClient.forgetAgentMemory(memory.id);
    setBusy(null);
    if (result.ok) setAttempt(value => value + 1);
    else setError(plainError(result.error, "That didn't work. Try again shortly."));
  }

  async function add() {
    const text = draft.trim();
    if (!text) return;
    setBusy("new");
    const result = await desktopClient.addAgentMemory(text);
    setBusy(null);
    if (result.ok) { setDraft(""); setError(null); setAttempt(value => value + 1); }
    else setError(ADD_ERRORS[result.error] ?? plainError(result.error, "That didn't save. Try again shortly."));
  }

  return (
    <section aria-labelledby="agent-memory-heading" className="rounded-lg border border-white/10 p-3">
      <h3 id="agent-memory-heading" className="flex items-center gap-1.5 text-xs font-medium text-zinc-200"><Brain size={12} aria-hidden="true" />Memory</h3>
      <p className="mt-1 text-xs leading-5 text-zinc-500">Tell the Agent “remember that I use pnpm” or “remember staging is called uat-2”, and it uses that in every chat. Only you can see your memories.</p>
      {error && <p role="alert" className="mt-2 text-xs text-zinc-200">{error} {!unavailable && memories === null && <button data-help-id="agent.memory.retry" type="button" onClick={() => { setError(null); setAttempt(value => value + 1); }} className="underline underline-offset-2 hover:text-white">Try again</button>}</p>}
      {unavailable ? <p role="status" className="mt-2 text-xs leading-5 text-zinc-400">Memory isn't on your V19 server yet. It turns on by itself with the next server update; nothing to set up.</p>
        : memories === null ? (error ? null : <p className="mt-2 text-xs text-zinc-500">Loading memory…</p>)
        : <>
          {memories.length === 0 ? <p className="mt-2 text-xs text-zinc-500">Nothing remembered yet.</p>
            : <ul className="mt-2 space-y-1.5">
              {memories.map(memory => <li key={memory.id} className="flex items-start justify-between gap-2 rounded-md bg-white/[0.03] px-2.5 py-1.5">
                <span className="min-w-0 break-words text-xs leading-5 text-zinc-200">{memory.text}</span>
                <button data-help-id="agent.memory.forget" type="button" aria-label={`Forget: ${memory.text}`} disabled={busy === memory.id} onClick={() => void forget(memory)} className="shrink-0 rounded-md p-1 text-zinc-400 hover:bg-white/6 hover:text-white disabled:opacity-50"><Trash2 size={13} aria-hidden /></button>
              </li>)}
            </ul>}
          <form className="mt-2 flex gap-1.5" onSubmit={event => { event.preventDefault(); void add(); }}>
            <label htmlFor="agent-memory-new" className="sr-only">Something for the Agent to remember</label>
            <input id="agent-memory-new" data-help-id="agent.memory.new" value={draft} maxLength={300} onChange={event => setDraft(event.target.value)} placeholder="Add a memory" className="min-w-0 flex-1 rounded-md border border-white/10 bg-transparent px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-white/30 focus:outline-none" />
            <button data-help-id="agent.memory.add" type="submit" aria-label="Add memory" disabled={busy === "new" || !draft.trim()} className="rounded-md border border-white/10 px-2 text-zinc-200 hover:bg-white/6 disabled:opacity-50"><Plus size={13} aria-hidden /></button>
          </form>
        </>}
    </section>
  );
}
