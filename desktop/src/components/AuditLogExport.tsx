/**
 * Export audit log (CSV / NDJSON): the same export as the cockpit's Audit & Security page, for owners
 * and admins. The file is saved through a Blob download link: the app's only native save command is
 * specific to the tickets export, so this uses the web view's own download.
 */
import { Notice } from "./Notice";
import { useState } from "react";
import { Download } from "lucide-react";
import { desktopClient } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";

/** Saves text as a file through a temporary Blob link. */
export function saveTextDownload(filename: string, text: string, contentType: string, doc: Document = document): void {
  const url = URL.createObjectURL(new Blob([text], { type: contentType }));
  try {
    const link = doc.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    link.style.display = "none";
    doc.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function AuditLogExport({ canExport }: { canExport: boolean }) {
  const [busy, setBusy] = useState<"csv" | "ndjson" | null>(null);
  const [days, setDays] = useState<1 | 7 | 30 | 90>(30);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  if (!canExport) return null;
  async function run(format: "csv" | "ndjson") {
    setBusy(format); setNote(null);
    try {
      const result = await desktopClient.exportAuditLog(format, days);
      if (!result.ok) { setNote({ tone: "error", text: humanError(result.error, "The audit log couldn't be exported. Try again shortly.") }); return; }
      saveTextDownload(result.data.filename, result.data.body, result.data.contentType);
      setNote({ tone: "ok", text: `Saved ${result.data.filename}${result.data.truncated ? " (the newest 10,000 records; choose fewer days for the rest)" : ""}. The export is recorded in the audit log.` });
    } catch {
      setNote({ tone: "error", text: "The audit log couldn't be exported. Try again shortly." });
    } finally {
      setBusy(null);
    }
  }
  return <div className="studio-settings-audit-export flex flex-wrap items-center gap-2" role="group" aria-label="Export audit log">
    <label className="text-xs text-zinc-400">Export audit log
      <select aria-label="Audit log period" value={days} onChange={(e) => setDays(Number(e.target.value) as 1 | 7 | 30 | 90)} className="ml-2 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-200">
        <option value={1}>Last day</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
      </select>
    </label>
    <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void run("csv")}><Download size={14} aria-hidden="true" />{busy === "csv" ? "Exporting…" : "Export CSV"}</button>
    <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void run("ndjson")}><Download size={14} aria-hidden="true" />{busy === "ndjson" ? "Exporting…" : "Export NDJSON"}</button>
    {note && (note.tone === "error" ? <Notice className="basis-full">{note.text}</Notice> : <span role="status" className="text-xs text-zinc-400">{note.text}</span>)}
  </div>;
}
