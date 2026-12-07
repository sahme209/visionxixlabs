/**
 * Download the signed release evidence pack for one commit: the same zip as the cockpit (evidence.json,
 * VERIFY.md, CSV views, V19's signature and an offline verifier). Any workspace member can export; the
 * export is recorded in the audit log. Used on a recorded deployment run and in Settings → Audit.
 */
import { Notice } from "./Notice";
import { useState } from "react";
import { Download } from "lucide-react";
import { desktopClient } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";
import { ReleaseRecordButton } from "./ReleaseRecord";

/** Saves base64 bytes as a file through a temporary Blob link. */
export function saveBase64Download(filename: string, base64: string, contentType: string, doc: Document = document): void {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: contentType }));
  try {
    const link = doc.createElement("a");
    link.href = url; link.download = filename; link.rel = "noopener"; link.style.display = "none";
    doc.body.appendChild(link); link.click(); link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const SHA = /^[0-9a-fA-F]{40}$/;

async function download(repository: string, commit: string): Promise<{ tone: "ok" | "error"; text: string }> {
  const r = await desktopClient.releaseEvidencePack(repository, commit);
  if (!r.ok) return { tone: "error", text: humanError(r.error, "The evidence pack couldn't be exported. Try again shortly.") };
  saveBase64Download(r.data.filename, r.data.base64, r.data.contentType);
  const gaps = r.data.gaps.length ? ` ${r.data.gaps.length} gap${r.data.gaps.length === 1 ? "" : "s"} listed.` : "";
  return { tone: "ok", text: `Saved ${r.data.filename} (${r.data.signed ? "signed by V19" : "not signed: no signing key was available"}).${gaps} The export is recorded in the audit log.` };
}

/** A one-click button for a deployment that recorded its repository and exact commit. */
export function EvidencePackButton({ repository, commit }: { repository: string; commit: string | null }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  if (!commit || !SHA.test(commit) || !REPO.test(repository)) return null;
  return <div className="flex flex-col items-end gap-1">
    <button type="button" className="text-[12px] font-medium text-zinc-300 hover:text-white disabled:opacity-50" disabled={busy} onClick={async () => { setBusy(true); setNote(null); try { setNote(await download(repository, commit)); } catch { setNote({ tone: "error", text: "The evidence pack couldn't be exported. Try again shortly." }); } finally { setBusy(false); } }}>
      {busy ? "Preparing evidence…" : "Download evidence pack"}
    </button>
    <ReleaseRecordButton repository={repository} commit={commit} />
    {note && (note.tone === "error" ? <Notice className="max-w-xs">{note.text}</Notice> : <span role="status" className="max-w-xs text-right text-[12px] text-zinc-400">{note.text}</span>)}
  </div>;
}

/** Settings → Audit: export the pack for any repository and commit. */
export function EvidencePackForm() {
  const [repository, setRepository] = useState("");
  const [commit, setCommit] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  return <form aria-labelledby="desktop-evidence-pack" className="rounded-xl border border-white/8 p-4" onSubmit={async (e) => {
    e.preventDefault();
    if (!REPO.test(repository.trim()) || !SHA.test(commit.trim())) { setNote({ tone: "error", text: "Enter the repository as owner/name and the full 40-character commit SHA." }); return; }
    setBusy(true); setNote(null);
    try { setNote(await download(repository.trim(), commit.trim())); } catch { setNote({ tone: "error", text: "The evidence pack couldn't be exported. Try again shortly." }); } finally { setBusy(false); }
  }}>
    <h3 id="desktop-evidence-pack" className="text-sm font-medium text-zinc-100">Release evidence pack</h3>
    <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">One zip per commit for an auditor: approvals, deployments, checks (including SBOM, provenance and signing checks), artifact digests, change tickets, audit events, a combined timeline, the audit seal, V19&apos;s signature and an offline verifier.</p>
    <details className="craft-how"><summary>How it works</summary><p>Missing evidence is listed as a gap.</p></details>
    <div className="mt-3 flex flex-wrap items-end gap-2">
      <label className="text-xs text-zinc-400">Repository<input className="mt-1 block w-44 rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-xs text-zinc-100" value={repository} placeholder="owner/name" spellCheck={false} onChange={(e) => setRepository(e.target.value)} /></label>
      <label className="text-xs text-zinc-400">Full commit SHA<input className="mt-1 block w-80 max-w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-xs text-zinc-100" value={commit} placeholder="40 hexadecimal characters" spellCheck={false} onChange={(e) => setCommit(e.target.value)} /></label>
      <button type="submit" className="btn-secondary" disabled={busy}><Download size={14} aria-hidden="true" />{busy ? "Preparing…" : "Download evidence pack"}</button>
    </div>
    {note && (note.tone === "error" ? <Notice className="mt-2">{note.text}</Notice> : <p role="status" className="mt-2 text-xs text-zinc-400">{note.text}</p>)}
  </form>;
}
