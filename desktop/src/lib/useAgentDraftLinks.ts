/**
 * "Open in the desktop Agent" links from the cockpit V19 AI helper.
 *
 * The native side keeps the text of an `axiom-agent://agent/draft?text=...`
 * link and emits `v19-agent-draft-link`. Once the workspace is verified we
 * take the text (once) and hand it to the Agent composer. It is only put in
 * the box: nothing is sent, and the person's own approvals still apply.
 * While the workspace is not ready the draft stays pending on the native side.
 */

import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export const AGENT_DRAFT_LINK_EVENT = "v19-agent-draft-link";

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function useAgentDraftLinks(ready: boolean, onDraft: (text: string) => void): void {
  const latest = useRef(onDraft);
  useEffect(() => { latest.current = onDraft; });

  useEffect(() => {
    if (!ready || !isTauri()) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    const take = async () => {
      try {
        const text = await invoke<string | null>("take_agent_draft_link");
        if (active && typeof text === "string" && text.trim()) latest.current(text);
      } catch {
        /* best-effort: an older native build has no draft links */
      }
    };
    void take();
    listen(AGENT_DRAFT_LINK_EVENT, () => { void take(); })
      .then(stop => { if (active) unlisten = stop; else stop(); })
      .catch(() => { /* best-effort */ });
    return () => { active = false; unlisten?.(); };
  }, [ready]);
}
