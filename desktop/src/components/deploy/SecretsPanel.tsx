/**
 * Deployments → Secrets: V19 Secrets day to day. Each secret's scope, current version and fingerprint, when
 * it's due for rotation, any change waiting for approval, and which deployments, hosting apps, batch flows and
 * test jobs still run an older version. Same reader as the cockpit (lib/secrets/secretsHttp.ts). Values are
 * never shown; setting, rotating and restoring happen in the cockpit's Secrets page, linked here.
 */
import { useCallback, useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { desktopClient, type SecretsOverview, type SecretView } from "../../lib/desktopClient";
import { openCockpitPage } from "../../lib/cockpitLinks";
import { CraftEmpty } from "../CraftEmpty";
import { Notice } from "../Notice";
import { consumerKindLabel, formatWhen, requestActionLabel, requestStatusLabel, rotationLabel, secretsErrorText } from "../../../../lib/secrets/secretsPresentation";

const REFRESH_MS = 60_000;

/** One status word per secret, most urgent first. */
function stateOf(s: SecretView): { tone: "red" | "attention" | "ok"; text: string } {
  if (s.reusedInNonProduction) return { tone: "red", text: "Same value as non-production" };
  if (s.rotation.status === "overdue") return { tone: "red", text: rotationLabel(s.rotation) };
  if (s.pending) return { tone: "attention", text: `${requestActionLabel(s.pending.action, s.pending.rollbackToVersion)}: ${requestStatusLabel(s.pending.status).toLowerCase()}` };
  if (!s.rotationComplete) return { tone: "attention", text: `${s.consumers.filter((c) => !c.current).length} still on an old version` };
  if (s.rotation.status === "due_soon") return { tone: "attention", text: rotationLabel(s.rotation) };
  return { tone: "ok", text: s.rotation.status === "no_policy" ? "Current" : rotationLabel(s.rotation) };
}

export function SecretsPanel({ active = true }: { active?: boolean }) {
  const [data, setData] = useState<SecretsOverview | null>();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await desktopClient.getSecrets();
    if (r.ok) { setData(r.data); setError(undefined); } else { setError(secretsErrorText(r.error)); setData((current) => current ?? null); }
  }, []);
  useEffect(() => {
    if (!active) return;
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [active, load]);

  return <section aria-label="Secrets" className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <p className="max-w-2xl text-[12px] leading-5 text-zinc-400">Secrets V19 hands to your deployments, apps, batch flows and test jobs. Each one records the version it received, so you can see what still runs an old value after a rotation. Values are never shown, not even to owners.</p>
      <button type="button" className="btn-secondary btn-quiet" onClick={() => void openCockpitPage("/control/secrets")}>{data?.canManage ? "Set, rotate or restore in the cockpit" : "Open in the cockpit"}<ExternalLink aria-hidden="true" size={13} /></button>
    </div>
    {error && !data && <Notice onRetry={() => void load()}>{error}</Notice>}
    {data === undefined && !error && <p role="status" className="craft-loading">Loading secrets…</p>}
    {data && !data.enabled && <p role="status" className="text-[12px] text-zinc-400">V19 Secrets is switched off on this V19 server. Secrets still reach deployments, without versions or approvals.</p>}
    {data && <>
      <dl className="studio-secrets-counts grid grid-cols-2 gap-2 sm:grid-cols-4">
        {([["Rotation overdue", data.counts.overdue], ["Due within 7 days", data.counts.dueSoon], ["Workloads on an old version", data.counts.staleConsumers], ["Waiting for approval", data.counts.awaitingApproval]] as const).map(([label, n]) => (
          <div key={label} className="rounded-[12px] border border-white/10 px-3 py-2"><dt className="text-[12px] text-zinc-500">{label}</dt><dd className="mt-0.5 text-[18px] tabular-nums text-zinc-100">{n}</dd></div>
        ))}
      </dl>
      {data.secrets.length === 0 ? <CraftEmpty figure="changes" title="No V19 secrets yet">{data.canManage ? "Save one in the cockpit, then point a variable at it as secret://v19/<name>." : "An owner or admin saves them in the cockpit."} Secrets kept in Vault or a cloud secret manager keep working through their own secret:// references.</CraftEmpty>
        : <ul className="divide-y divide-white/[0.07] rounded-[12px] border border-white/10">
          {data.secrets.map((s) => {
            const state = stateOf(s);
            const expanded = open === s.id;
            return <li key={s.id}>
              <button type="button" aria-expanded={expanded} className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-white/[0.03]" onClick={() => setOpen(expanded ? null : s.id)}>
                <span className="min-w-0">
                  <span className="block truncate font-mono text-[12px] text-zinc-100">{s.name}</span>
                  <span className="block text-[12px] text-zinc-500">{s.scope}{s.tier === "prod" ? " · production" : ""} · v{s.version}{s.fingerprint ? ` · ${s.fingerprint}` : ""}</span>
                </span>
                <span className={`text-[12px] ${state.tone === "red" ? "text-red-300" : state.tone === "attention" ? "text-zinc-100" : "text-zinc-400"}`}><i aria-hidden="true" className={`mr-1.5 inline-block size-1.5 rounded-full align-middle ${state.tone === "red" ? "bg-red-400" : state.tone === "attention" ? "bg-sky-300" : "bg-emerald-400"}`} />{state.text}</span>
              </button>
              {expanded && <div className="space-y-2 px-4 pb-3 text-[12px] text-zinc-400">
                {s.description && <p>{s.description}</p>}
                <p>Set {formatWhen(s.updatedAt)} · {s.lastReadAt ? `last read ${formatWhen(s.lastReadAt)}` : "not read yet"} · {rotationLabel(s.rotation)}</p>
                {s.pending && <p className="text-zinc-300">{requestActionLabel(s.pending.action, s.pending.rollbackToVersion)} waiting{s.pending.governedBy ? ` under ${s.pending.governedBy}'s rules` : ""}: {s.pending.reason}. Approvers decide it under Approvals.</p>}
                {s.consumers.length === 0 ? <p>No deployment, app, batch flow or test job has received it in the last 30 days.</p> : <>
                  <p>{s.rotationComplete ? "Every workload runs the current version." : "These still run an older version until they redeploy or run again:"}</p>
                  <ul className="space-y-0.5">{s.consumers.map((c) => <li key={`${c.kind}:${c.key}`} className={c.current ? "" : "text-zinc-100"}>{consumerKindLabel(c.kind)} · {c.label} · v{c.version}{c.current ? "" : " (old)"} · {formatWhen(c.lastUsedAt)}</li>)}</ul>
                </>}
                {s.versions.length > 1 && <p>Versions: {s.versions.map((v) => `v${v.version}${v.current ? " (current)" : ""} ${v.source === "rollback" ? "restored" : "set"} ${formatWhen(v.createdAt)}`).join(" · ")}</p>}
              </div>}
            </li>;
          })}
        </ul>}
    </>}
  </section>;
}
