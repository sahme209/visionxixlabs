"use client";

import { useEffect, useState } from "react";

interface Loaded {
  available: boolean;
  configured: boolean;
  status: "active" | "unreachable" | null;
  region: string | null;
  keyArn: string | null;
  roleArn: string | null;
  lastUsedAt: string | null;
  lastError: string | null;
  subject: string;
  issuerHost: string;
  sentence: string;
  canEdit: boolean;
  /** Key use log (round 27); null when it couldn't be read. */
  keyUse: { uses: KeyUseRow[]; summary: string; explainer: string } | null;
}
interface KeyUseRow { operation: "generate" | "decrypt"; outcome: "ok" | "failed"; error: string | null; awsRequestId: string | null; at: string }
const OPERATION: Record<KeyUseRow["operation"], string> = { generate: "Made the data key", decrypt: "Unwrapped the data key" };
interface Policies { trustPolicy: string; keyPolicyStatement: string }

const ERRORS: Record<string, string> = {
  owner_required: "Only a workspace owner can change this.",
  not_available: "Your own encryption key isn't available on this V19 server yet.",
  already_configured: "A key is already set. Remove it first.",
  key_check_failed: "V19 couldn't use the key. Check the role's trust policy, the key policy statement, and that the key is enabled.",
  nothing_configured: "No key is set.",
  key_unreachable: "V19 can't reach your key, so your secrets can't be moved back. Fix access and try again, or remove it and lose the secrets only it can open.",
  values_not_moved: "Some secrets couldn't be moved back, so the key was kept. Try again.",
};

/** Owners bring their own AWS KMS key for V19 Secrets: V19 assumes a role in their account (no access keys), and only that key unlocks the data key. */
export function CustomerKeyPanel() {
  const [data, setData] = useState<Loaded | null>(null);
  const [region, setRegion] = useState("");
  const [roleArn, setRoleArn] = useState("");
  const [keyArn, setKeyArn] = useState("");
  const [policies, setPolicies] = useState<Policies | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [confirmAbandon, setConfirmAbandon] = useState(false);

  async function read(role?: string): Promise<{ data: Loaded; policies: Policies | null } | null> {
    try {
      const q = role ? `?roleArn=${encodeURIComponent(role)}` : "";
      const res = await fetch(`/api/control/customer-key${q}`, { cache: "no-store" });
      const body = await res.json();
      return res.ok && body.ok ? { data: body.data, policies: body.data.policies ?? null } : null;
    } catch { return null; /* hidden when unavailable */ }
  }
  useEffect(() => { void (async () => { const r = await read(); if (r) setData(r.data); })(); }, []);
  if (!data) return null;

  async function showPolicies() {
    const r = await read(roleArn.trim());
    setPolicies(r?.policies ?? null);
    if (!r?.policies) setNote("Enter the role's full ARN first, such as arn:aws:iam::123456789012:role/v19-customer-key.");
  }

  async function act(body: Record<string, unknown>) {
    setBusy(true); setNote("");
    const res = await fetch("/api/control/customer-key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const out = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (res?.ok && out?.ok && body.action === "check") {
      setNote(out.sentence ?? "Checked.");
      const r = await read(); if (r) setData(r.data);
      return;
    }
    if (res?.ok && out?.ok) {
      setNote(body.action === "save" ? `Done. ${out.moved} secrets and keys now use your key${out.failed ? `; ${out.failed} couldn't be moved and still use V19's keys` : ""}.` : out.lost ? `Removed. ${out.lost} secrets and keys only your key could open were deleted.` : `Removed. ${out.moved} secrets and keys moved back to V19's keys.`);
      setConfirmAbandon(false); setPolicies(null);
      const r = await read(); if (r) setData(r.data);
      return;
    }
    if (out?.error === "key_unreachable") setConfirmAbandon(true);
    setNote(out?.message ?? ERRORS[out?.error as string] ?? "Couldn't do that. Try again.");
  }

  const input = "mt-1 w-full max-w-xl rounded-md border border-white/10 bg-black/30 px-3 py-1.5 font-mono text-sm";
  return (
    <section id="customer-key" className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="customer-key-heading">
      <h2 id="customer-key-heading" className="text-base font-medium">Your own encryption key</h2>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">Encrypt this workspace&apos;s V19 Secrets, AI provider keys, the Agent&apos;s connector sign-ins and release-signal, Batches, Airflow, self-hosted Forgejo, Linear, Microsoft Teams, Slack, Jira, ServiceNow, Outlook and GitLab connections and deploy-gate connections, audit stream tokens, webhook signing secrets, V19 Hosting alert and log drain destinations, Hosting database passwords and the signing secrets of incoming PagerDuty and Opsgenie incident webhooks, and the sign-in of connected Google Cloud projects, AWS accounts and Azure subscriptions with a key in your own AWS account. V19 keeps only a data key wrapped by your AWS KMS key and reaches it through a role you create, with no access keys stored. Turn the key off and V19 can no longer read the secrets.</p>
      <p className="mt-3 text-sm text-zinc-100">{data.sentence}</p>
      {data.configured ? (
        <div className="mt-3 text-xs text-zinc-400">
          <p className="break-all">Key <span className="font-mono text-zinc-200">{data.keyArn}</span></p>
          <p className="break-all">Role <span className="font-mono text-zinc-200">{data.roleArn}</span></p>
          {data.lastUsedAt && <p>Last used {new Date(data.lastUsedAt).toLocaleString()}</p>}
          {data.status === "unreachable" && data.lastError && <p className="text-zinc-200">Last error: {data.lastError}</p>}
          <button type="button" disabled={busy} onClick={() => void act({ action: "check" })} className="mt-3 mr-2 rounded-md border border-white/20 px-3 py-1.5 text-sm text-zinc-100 disabled:opacity-40">Check my key now</button>
          {data.canEdit && (
            confirmAbandon ? (
              <button type="button" disabled={busy} onClick={() => void act({ action: "remove", abandon: true })} className="mt-3 rounded-md border border-white/20 px-3 py-1.5 text-sm text-zinc-100 disabled:opacity-40">Remove it and delete the secrets only it can open</button>
            ) : (
              <button type="button" disabled={busy} onClick={() => void act({ action: "remove" })} className="mt-3 rounded-md border border-white/20 px-3 py-1.5 text-sm text-zinc-100 disabled:opacity-40">Stop using my key</button>
            )
          )}
        </div>
      ) : !data.available ? (
        <p className="mt-3 text-xs text-zinc-400">Not available on this V19 server yet.</p>
      ) : data.canEdit ? (
        <div className="mt-4 space-y-3 text-xs text-zinc-400">
          <ol className="list-decimal space-y-1 pl-5">
            <li>In AWS IAM, add the identity provider <span className="font-mono text-zinc-200">https://{data.issuerHost}</span> with audience <span className="font-mono text-zinc-200">sts.amazonaws.com</span>.</li>
            <li>Create a role for it. V19 signs in as <span className="break-all font-mono text-zinc-200">{data.subject}</span>.</li>
            <li>Enter the role&apos;s ARN below and copy the two policies: the trust policy on the role, the statement into your key&apos;s policy.</li>
          </ol>
          <label className="block">Role ARN<input value={roleArn} onChange={(e) => setRoleArn(e.target.value)} autoComplete="off" spellCheck={false} className={input} /></label>
          <button type="button" onClick={() => void showPolicies()} className="rounded-md border border-white/20 px-3 py-1.5 text-sm text-zinc-100">Show the policies</button>
          {policies && (
            <div className="grid gap-3 md:grid-cols-2">
              <div><p>Trust policy for the role</p><pre className="mt-1 max-h-64 overflow-auto rounded-md bg-black/40 p-3 font-mono text-xs text-zinc-200">{policies.trustPolicy}</pre></div>
              <div><p>Statement for the key policy</p><pre className="mt-1 max-h-64 overflow-auto rounded-md bg-black/40 p-3 font-mono text-xs text-zinc-200">{policies.keyPolicyStatement}</pre></div>
            </div>
          )}
          <label className="block">Key ARN<input value={keyArn} onChange={(e) => setKeyArn(e.target.value)} autoComplete="off" spellCheck={false} placeholder="arn:aws:kms:us-east-1:123456789012:key/…" className={input} /></label>
          <label className="block">Region<input value={region} onChange={(e) => setRegion(e.target.value)} autoComplete="off" spellCheck={false} placeholder="us-east-1" className={`${input} max-w-[12rem]`} /></label>
          <button type="button" disabled={busy || !roleArn || !keyArn || !region} onClick={() => void act({ action: "save", region: region.trim(), roleArn: roleArn.trim(), keyArn: keyArn.trim() })} className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50">Check the key and use it</button>
        </div>
      ) : (
        <p className="mt-3 text-xs text-zinc-400">A workspace owner can set this up.</p>
      )}
      {note && <p aria-live="polite" className="mt-2 text-xs text-zinc-300">{note}</p>}
      {(data.configured || (data.keyUse?.uses.length ?? 0) > 0 || data.keyUse === null) && (
        <details className="mt-4 text-xs text-zinc-400" id="customer-key-use">
          <summary className="cursor-pointer text-sm text-zinc-200">How V19 used your key</summary>
          {data.keyUse === null ? (
            <p className="mt-2">The key use log couldn&apos;t be read right now. Your AWS CloudTrail still has every call.</p>
          ) : (
            <>
              <p className="mt-2 text-zinc-200">{data.keyUse.summary}</p>
              <p className="mt-1 max-w-2xl leading-5">{data.keyUse.explainer}</p>
              {data.keyUse.uses.length > 0 && (
                <table className="mt-3 w-full max-w-3xl text-left">
                  <thead><tr className="text-zinc-500"><th className="py-1 pr-3 font-normal">When</th><th className="py-1 pr-3 font-normal">What</th><th className="py-1 pr-3 font-normal">Result</th><th className="py-1 font-normal">KMS request ID</th></tr></thead>
                  <tbody>
                    {data.keyUse.uses.map((u, i) => (
                      <tr key={`${u.at}-${i}`} className="border-t border-white/5">
                        <td className="py-1 pr-3 whitespace-nowrap">{new Date(u.at).toLocaleString()}</td>
                        <td className="py-1 pr-3">{OPERATION[u.operation]}</td>
                        <td className="py-1 pr-3 text-zinc-200">{u.outcome === "ok" ? "Worked" : `Failed${u.error ? ` (${u.error})` : ""}`}</td>
                        <td className="py-1 font-mono break-all">{u.awsRequestId ?? "None (KMS not reached)"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </details>
      )}
    </section>
  );
}
