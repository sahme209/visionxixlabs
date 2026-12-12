"use client";
/**
 * Hosting → Backups off the servers: copy every new disk and database backup into the workspace's own S3 bucket,
 * so losing a server never loses its backups. V19 signs in as the customer's role; no AWS key is stored.
 */
import { useCallback, useEffect, useState } from "react";
import { api, errorText, timeAgo } from "./hostingUi";

interface Copy { id: string; source: string; name: string; file: string; objectKey: string; status: string; sizeBytes: number | null; error: string | null; copiedAt: string | null; createdAt: string }
interface Data {
  target: { region: string; bucket: string; prefix: string; roleArn: string } | null;
  subject: string; issuerHost: string; sentence: string;
  policies: { trustPolicy: string; permissionPolicy: string } | null;
  copies: Copy[]; canEdit: boolean;
}
const ERRORS: Record<string, string> = {
  region_invalid: "Use an AWS region such as us-east-1.",
  bucket_invalid: "Use the bucket's name only, such as acme-backups.",
  prefix_invalid: "Use a folder such as v19-backups/ (letters, numbers, - _ . /).",
  role_arn_invalid: "Use a role ARN such as arn:aws:iam::123456789012:role/v19-backups.",
  role_sign_in_failed: "V19 could not sign in as that role. Check its trust policy names V19's issuer and the subject shown here.",
};

export function OffsiteBackupsSection() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<{ region: string; bucket: string; prefix: string; roleArn: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    const r = await api<Data>("/api/control/hosting/offsite-backups");
    if (r.ok) { setData(r.data); setFailed(false); } else setFailed(true);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const post = async (body: Record<string, unknown>, done: string) => {
    setBusy(true); setMessage(null);
    const r = await api("/api/control/hosting/offsite-backups", { method: "POST", json: body });
    setBusy(false);
    if (r.ok) { setMessage({ ok: true, text: done }); setDraft(null); await load(); return; }
    setMessage({ ok: false, text: ERRORS[r.error] ?? errorText(r.error) });
  };
  return (
    <section id="offsite-backups" aria-labelledby="hosting-offsite-heading">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <h2 id="hosting-offsite-heading" className="text-base font-medium">Backups off the servers</h2>
          <p className="mt-1 text-xs text-zinc-400">{data?.sentence ?? "Copy each new disk and database backup into your own S3 bucket."}</p>
        </div>
        {data?.canEdit && !draft && <button type="button" className="hosting-btn ml-auto" onClick={() => { setMessage(null); setDraft(data.target ?? { region: "us-east-1", bucket: "", prefix: "v19-backups/", roleArn: "" }); }}>{data.target ? "Change bucket" : "Add your bucket"}</button>}
        {data?.canEdit && data.target && !draft && <button type="button" className="hosting-btn hosting-btn-quiet" disabled={busy} onClick={() => void post({ action: "remove" }, "Backups now stay on each server only. Copies already in your bucket stay there.")}>Stop copying</button>}
      </div>
      {message && <p role="status" className={`mt-2 text-xs ${message.ok ? "text-zinc-300" : "text-rose-300"}`}>{message.text}</p>}
      {failed && !data && <p className="cockpit-empty-line mt-2">This couldn&apos;t be read just now.</p>}
      {draft && data && (
        <form className="hosting-card mt-3 space-y-3 p-4" onSubmit={(e) => { e.preventDefault(); void post({ action: "save", ...draft }, `Each new backup will be copied to s3://${draft.bucket}/${draft.prefix}.`); }}>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="hosting-field">Region<input className="hosting-input hosting-mono" value={draft.region} onChange={(e) => setDraft({ ...draft, region: e.target.value.trim() })} /></label>
            <label className="hosting-field">Bucket<input className="hosting-input hosting-mono" value={draft.bucket} placeholder="acme-backups" onChange={(e) => setDraft({ ...draft, bucket: e.target.value.trim() })} /></label>
            <label className="hosting-field">Folder<input className="hosting-input hosting-mono" value={draft.prefix} onChange={(e) => setDraft({ ...draft, prefix: e.target.value.trim() })} /></label>
            <label className="hosting-field">Role ARN<input className="hosting-input hosting-mono" value={draft.roleArn} placeholder="arn:aws:iam::123456789012:role/v19-backups" onChange={(e) => setDraft({ ...draft, roleArn: e.target.value.trim() })} /></label>
          </div>
          <p className="text-xs text-zinc-400">Make the role trust V19&apos;s issuer <span className="hosting-mono">{data.issuerHost}</span> for subject <span className="hosting-mono">{data.subject}</span>, and allow only <span className="hosting-mono">s3:PutObject</span> on that folder. V19 checks it can sign in before saving.</p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy || !draft.bucket || !draft.roleArn} className="hosting-btn hosting-btn-primary">Save</button>
            <button type="button" disabled={busy} className="hosting-btn hosting-btn-quiet" onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </form>
      )}
      {data?.policies && (
        <details className="mt-3 text-xs text-zinc-400">
          <summary>Role policies</summary>
          <pre className="hosting-terminal hosting-mono mt-2 overflow-auto p-3 text-zinc-200">{data.policies.trustPolicy}</pre>
          <pre className="hosting-terminal hosting-mono mt-2 overflow-auto p-3 text-zinc-200">{data.policies.permissionPolicy}</pre>
        </details>
      )}
      {data && data.copies.length > 0 && (
        <table className="hosting-table mt-3">
          <thead><tr><th scope="col">Backup</th><th scope="col">From</th><th scope="col">Status</th><th scope="col">When</th></tr></thead>
          <tbody>
            {data.copies.map((c) => (
              <tr key={c.id}>
                <td className="hosting-mono">{c.file}</td>
                <td>{c.source === "disk" ? "Disk" : "Database"} <span className="hosting-mono">{c.name}</span></td>
                <td>{c.status === "copied" ? "Copied" : c.status === "failed" ? `Failed: ${c.error ?? "unknown"}` : c.error ? `Retrying: ${c.error}` : "Copying"}</td>
                <td>{timeAgo(c.copiedAt ?? c.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
