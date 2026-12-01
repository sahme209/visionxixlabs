import type { CheckState, SecurityPosture } from "@/lib/founder/securityPosture";

const STATE_TEXT: Record<CheckState, string> = { pass: "Passing", fail: "Failing", error: "Could not run", stale: "Not run recently" };
const STATE_TONE: Record<CheckState, string> = { pass: "bg-emerald-400/15 text-emerald-200", fail: "bg-rose-400/15 text-rose-100", error: "bg-amber-300/15 text-amber-100", stale: "bg-amber-300/15 text-amber-100" };
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The automatic security checks V19 runs on itself, and whether its signing and encryption keys are set. */
export function SecurityChecks({ data }: { data: SecurityPosture }) {
  const s = data.sealing;
  const sealText = s.state === "unsigned" ? "The newest seal has no signature."
    : s.state === "behind" ? `${s.workspacesBehind === 1 ? "1 workspace has" : `${s.workspacesBehind} workspaces have`} activity older than 3 hours that is not sealed yet.`
    : s.state === "ok" ? "Up to date." : "No seals yet. Sealing starts once a workspace records activity.";
  return (
    <div className="mt-3 space-y-4 text-sm">
      <div>
        <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-500">Daily configuration checks</h3>
        {data.controls.length === 0 ? <p className="mt-1.5 text-amber-300">No check results in the last 7 days. The daily check may not be running.</p> : (
          <ul className="mt-1.5 space-y-1.5">{data.controls.map((c) => (
            <li key={c.controlId} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-white/8 bg-black/20 px-3 py-2 text-xs">
              <div className="min-w-0"><p className="text-zinc-100">{c.title}</p><p className="mt-0.5 text-zinc-500">{c.detail} · checked {when(c.checkedAt)}</p></div>
              <span className={`shrink-0 rounded px-1.5 py-0.5 ${STATE_TONE[c.state]}`}>{STATE_TEXT[c.state]}</span>
            </li>
          ))}</ul>
        )}
      </div>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-white/8 bg-black/20 px-3 py-2"><dt className="text-xs text-zinc-500">Audit sealing (hourly)</dt><dd className={`mt-0.5 ${s.state === "ok" || s.state === "idle" ? "text-zinc-100" : s.state === "unsigned" ? "text-rose-200" : "text-amber-200"}`}>{sealText}</dd><dd className="mt-0.5 text-xs text-zinc-500">{s.seals7} seals in 7 days{s.lastSealAt ? `, last ${when(s.lastSealAt)}` : ""}{s.unsigned7 > 0 ? `; ${s.unsigned7} without a signature` : ""}</dd></div>
        <div className="rounded-lg border border-white/8 bg-black/20 px-3 py-2"><dt className="text-xs text-zinc-500">Audit signing key</dt><dd className={`mt-0.5 ${data.keys.auditSigning ? "text-zinc-100" : "text-rose-200"}`}>{data.keys.auditSigning ? "Set" : "Not set"}</dd></div>
        <div className="rounded-lg border border-white/8 bg-black/20 px-3 py-2"><dt className="text-xs text-zinc-500">Field encryption key</dt><dd className={`mt-0.5 ${data.keys.fieldEncryption ? "text-zinc-100" : "text-rose-200"}`}>{data.keys.fieldEncryption ? "Set" : "Not set"}</dd></div>
      </dl>
      <p className="text-[11px] text-zinc-500">These are V19&apos;s own automatic checks. They show whether the checks ran and passed; they are not an outside audit or certification. Key values are never shown.</p>
    </div>
  );
}
