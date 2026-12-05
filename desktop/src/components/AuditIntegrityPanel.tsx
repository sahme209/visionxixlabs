import { useCallback, useEffect, useState } from "react";
import { desktopClient, type AuditIntegrityView } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";

/**
 * The tamper-evident audit log: check that recorded events haven't been edited since they were
 * sealed, and (owners and admins) seal the newest events. Read-only apart from adding a seal.
 */
/** Events from the last two minutes always wait for the next seal (a seal stops just short of now, so
 * its own record and this check's activity land there); say so instead of calling them a gap. */
export function unsealedSummary(view: Pick<AuditIntegrityView, "allSealed" | "unsealedCount" | "unsealedRecordCount" | "recentUnsealedCount">): string {
  if (view.allSealed) return "Every recorded event is sealed.";
  const total = view.unsealedCount + (view.unsealedRecordCount ?? 0);
  const recent = Math.min(view.recentUnsealedCount ?? 0, total);
  const older = total - recent;
  const plural = (n: number) => `${n} event${n === 1 ? "" : "s"}`;
  const recentText = `${plural(recent)} from the last two minutes, including the activity of sealing and checking, ${recent === 1 ? "is" : "are"} sealed on the next run.`;
  if (older === 0) return `Everything up to two minutes ago is sealed. ${recentText}`;
  return `${plural(older)} ${older === 1 ? "isn't" : "aren't"} sealed yet; ${older === 1 ? "it's" : "they're"} sealed automatically on the next run.${recent ? ` ${recentText}` : ""}`;
}

export function AuditIntegrityPanel() {
  const [view, setView] = useState<AuditIntegrityView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const verify = useCallback(async () => {
    setBusy(true); setError(null);
    const r = await desktopClient.verifyAuditIntegrity();
    setBusy(false);
    if (r.ok) setView(r.data); else setError(humanError(r.error, "The audit log couldn't be checked. Try again shortly."));
  }, []);
  useEffect(() => { void verify(); }, [verify]);

  async function seal() {
    setBusy(true); setNote(null);
    const r = await desktopClient.sealAudit();
    setBusy(false);
    if (!r.ok) { setNote(humanError(r.error, "The newest events couldn't be sealed. Try again.")); return; }
    setNote(r.data.sealed ? `Sealed ${r.data.sealed.eventCount} event${r.data.sealed.eventCount === 1 ? "" : "s"} as seal ${r.data.sealed.sequence}.` : "Nothing new to seal: events from the last few minutes are sealed on the next run.");
    void verify();
  }

  const failed = view?.verdicts?.filter((v) => v.status !== "intact" && v.status !== "purged") ?? [];
  return (
    <section aria-label="Audit log integrity" className="mb-6 rounded-lg border border-white/8 p-4 text-[12px]">
      <h3 className="text-[13px] text-zinc-200">Audit log integrity</h3>
      <p className="mt-1 text-zinc-500">V19 seals audit events in a chain of hashes, so any later edit shows up here. Download the anchor from Trust tools in the cockpit to keep a copy outside V19.</p>
      {error && <p role="alert" className="mt-2 text-amber-300">{error}</p>}
      {view && (
        <div role="status" className="mt-2 space-y-1">
          <p className={view.intact ? "text-zinc-200" : "text-rose-300"}>
            {view.intact ? `Intact: ${view.sealCount} seal${view.sealCount === 1 ? "" : "s"} check out.` : `Altered: ${failed.length} seal${failed.length === 1 ? "" : "s"} no longer match (${failed.slice(0, 5).map((f) => `#${f.sequence} ${f.status.replaceAll("_", " ")}`).join(", ")}).`}
          </p>
          <p className="text-zinc-400">{unsealedSummary(view)}</p>
          {(view.purgedSealCount ?? 0) > 0 && <p className="text-zinc-500">{view.purgedSealCount} older window{view.purgedSealCount === 1 ? "" : "s"} removed under the retention policy; their signed seals still check out.</p>}
          {!view.signingKeyConfigured && <p className="text-zinc-500">Seals are hashed but not signed on this service, so they prove the chain wasn&apos;t edited, not who sealed it.</p>}
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy} onClick={() => void verify()} className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/6 disabled:opacity-50">{busy ? "Checking…" : "Check again"}</button>
        {view?.canSeal && <button type="button" disabled={busy} onClick={() => void seal()} className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/6 disabled:opacity-50">Seal newest events</button>}
      </div>
      {note && <p role="status" className="mt-2 text-zinc-300">{note}</p>}
    </section>
  );
}
