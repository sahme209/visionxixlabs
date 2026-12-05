import { useRef, useState } from "react";
import { Paperclip } from "lucide-react";
import { attachmentBlock } from "../lib/agentAttachments";

/** Adds text files to the Agent draft so the person sees exactly what is sent. */
export function AgentAttachButton({ disabled, draft, onAttach }: { disabled?: boolean; draft: string; onAttach: (block: string) => void }) {
  const input = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    let current = draft;
    for (const file of Array.from(files)) {
      const result = attachmentBlock(file.name, await file.text(), current);
      if (!result.ok) { setError(result.message); break; }
      current = current ? `${current}\n\n${result.block}` : result.block;
      onAttach(result.block);
    }
    if (input.current) input.current.value = "";
  }

  return (
    <span className="relative inline-flex self-end">
      <input ref={input} type="file" multiple hidden aria-hidden="true" tabIndex={-1} onChange={event => void addFiles(event.target.files)} />
      <button data-help-id="agent.workspace.attach" type="button" disabled={disabled} onClick={() => input.current?.click()} aria-label="Attach files" title="Attach text files (code, logs, configs) to this request"
        className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/6 hover:text-zinc-100 disabled:opacity-40">
        <Paperclip size={16} aria-hidden="true" />
      </button>
      {error && <span role="alert" className="absolute bottom-11 right-0 w-64 rounded-md border border-amber-400/25 bg-axiom-bg-elev px-3 py-2 text-[11px] leading-4 text-amber-200">{error}</span>}
    </span>
  );
}
