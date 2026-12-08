"use client";
import { useState } from "react";

export function ChangeRecordChoice({ token }: { token: string }) {
  const [state, setState] = useState<"idle" | "busy" | "stopped" | "resumed" | "error">("idle");
  async function choose(resume: boolean) {
    setState("busy");
    const r = await fetch(`/api/change-record/unsubscribe?t=${encodeURIComponent(token)}${resume ? "&resume=1" : ""}`, { method: "POST" }).catch(() => null);
    setState(r?.ok ? (resume ? "resumed" : "stopped") : "error");
  }
  return (
    <div className="mt-6 space-y-3">
      {state === "stopped" ? (
        <>
          <p role="status" className="text-sm text-zinc-100">Stopped. You won&apos;t get the Monday change record any more.</p>
          <button type="button" onClick={() => void choose(true)} className="min-h-11 rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Turn it back on</button>
        </>
      ) : state === "resumed" ? (
        <p role="status" className="text-sm text-zinc-100">It&apos;s back on. The next one comes on Monday.</p>
      ) : (
        <button type="button" disabled={state === "busy"} onClick={() => void choose(false)} className="min-h-11 rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white disabled:opacity-60">{state === "busy" ? "Stopping…" : "Stop these emails"}</button>
      )}
      {state === "error" && <p role="alert" className="text-sm text-zinc-200">That didn&apos;t work. The link may be broken; try the one in the latest email.</p>}
    </div>
  );
}
