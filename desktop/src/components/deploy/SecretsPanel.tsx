/**
 * Deployments → Secrets: V19 Secrets day to day. Each secret's scope, current version and fingerprint, when
 * it's due for rotation, any change waiting for approval, and which deployments, hosting apps, batch flows and
 * test jobs still run an older version. Same reader as the cockpit (lib/secrets/secretsHttp.ts). Values are
 * never shown; setting, rotating and restoring happen in the cockpit's Secrets page, linked here.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import { desktopClient, type SecretsOverview, type SecretView } from "../../lib/desktopClient";
import { openCockpitPage } from "../../lib/cockpitLinks";
import { CraftEmpty } from "../CraftEmpty";
import { Notice } from "../Notice";
import { blockedText, consumerKindLabel, formatWhen, requestActionLabel, requestStatusLabel, rotationLabel, secretsErrorText } from "../../../../lib/secrets/secretsPresentation";
import { attentionItems, freshnessLabel, latestBlocked, orderSecrets, versionRail } from "../../../../lib/secrets/secretsAttention";

const REFRESH_MS = 30_000;

/** One status word per secret, most urgent first. */
function stateOf(s: SecretView): { tone: "red" | "attention" | "ok"; text: string } {
  if (s.leak?.status === "live") return { tone: "red", text: "Leaked value still live" };
  if (s.leak?.status === "running") return { tone: "red", text: "Workloads still run the leaked value" };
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
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(async () => {
    const r = await desktopClient.getSecrets();
    if (r.ok) { setData(r.data); setError(undefined); setLoadedAt(Date.now()); } else { setError(secretsErrorText(r.error)); setData((current) => current ?? null); }
  }, []);
  useEffect(() => {
    if (!active) return;
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => { window.clearInterval(timer); window.clearInterval(tick); };
  }, [active, load]);
  const items = useMemo(() => attentionItems(data?.secrets ?? [], latestBlocked(data?.requests ?? [], loadedAt ?? 0, blockedText)), [data, loadedAt]);
  const ordered = useMemo(() => orderSecrets(data?.secrets ?? [], items), [data, items]);

  return <section aria-label="Secrets" className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <p className="max-w-2xl text-[12px] leading-5 text-zinc-400">Secrets V19 hands to your deployments, apps, batch flows and test jobs. Each one records the version it received, so you can see what still runs an old value after a rotation. Values are never shown, not even to owners.</p>
      <button type="button" className="btn-secondary btn-quiet" onClick={() => void openCockpitPage("/control/secrets")}>{data?.canManage ? "Set, rotate or restore in the cockpit" : "Open in the cockpit"}<ExternalLink aria-hidden="true" size={13} /></button>
    </div>
    {error && !data && <Notice onRetry={() => void load()}>{error}</Notice>}
    {data === undefined && !error && <p role="status" className="craft-loading">Loading secrets…</p>}
    {data && !data.enabled && <p role="status" className="text-[12px] text-zinc-400">V19 Secrets is switched off on this V19 server. Secrets still reach deployments, without versions or approvals.</p>}
    {data && <>
      <p className="text-[12px] text-zinc-500" aria-live="polite">{data.counts.secrets} secret{data.counts.secrets === 1 ? "" : "s"} · {freshnessLabel(loadedAt, now)}</p>
      {data.secrets.length > 0 && (items.length === 0
        ? <p className="rounded-[12px] border border-white/10 px-4 py-2.5 text-[12px] text-zinc-400"><i aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-emerald-400 align-middle" />Nothing needs you. Every workload runs the current version and no rotation is due this week.</p>
        : <section aria-label="Needs you" className="rounded-[12px] border border-white/10">
          <h3 className="px-4 pt-2.5 text-[12px] font-medium text-zinc-100">Needs you ({items.length})</h3>
          <ol className="divide-y divide-white/[0.07]">
            {items.map((item) => <li key={`${item.secretId}:${item.kind}`} className="flex flex-wrap items-start justify-between gap-2 px-4 py-2.5">
              <span className="min-w-0">
                <span className="block text-[12px] text-zinc-100"><i aria-hidden="true" className={`mr-1.5 inline-block size-1.5 rounded-full align-middle ${item.severity === "urgent" ? "bg-red-400" : "bg-sky-300"}`} />{item.title}</span>
                <span className="block text-[12px] text-zinc-500"><span className="font-mono text-zinc-300">{item.name}</span> · {item.scope}{item.detail ? ` · ${item.detail}` : ""}</span>
              </span>
              <button type="button" className="btn-secondary btn-quiet" onClick={() => void openCockpitPage(item.next.kind === "open" ? item.next.href : "/control/secrets")}>{item.next.kind === "open" ? item.next.label : item.kind === "reused" ? "Set a production value" : item.next.kind === "delete" ? "Delete in the cockpit" : "Rotate in the cockpit"}<ExternalLink aria-hidden="true" size={13} /></button>
            </li>)}
          </ol>
        </section>)}
      {data.secrets.length === 0 ? <CraftEmpty figure="changes" title="No V19 secrets yet">{data.canManage ? "Save one in the cockpit, then point a variable at it as secret://v19/<name>." : "An owner or admin saves them in the cockpit."} Secrets kept in Vault or a cloud secret manager keep working through their own secret:// references.</CraftEmpty>
        : <ul className="divide-y divide-white/[0.07] rounded-[12px] border border-white/10">
          {ordered.map((s) => {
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
                {s.leak && <p className="text-zinc-300">Marked as leaked {formatWhen(s.leak.at)}{s.leak.note ? `: ${s.leak.note}` : ""}. {s.leak.status === "live" ? "The leaked value is still the current one." : s.leak.status === "running" ? "A new value is set, but workloads still run the leaked one." : "A new value is set and no workload seen in the last 30 days runs the leaked one."}</p>}
                <ol className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:gap-x-2" aria-label={`Versions of ${s.name} and the workloads running each`}>
                  {versionRail(s).map((stop, n) => <li key={stop.version} className="flex items-start gap-2">
                    {n > 0 && <span aria-hidden="true" className="mt-3 hidden h-px w-5 bg-white/15 sm:block" />}
                    <div className={`min-w-0 flex-1 break-words rounded-[6px] border px-2 py-1 sm:min-w-24 sm:max-w-64 sm:flex-none ${stop.leaked ? "border-red-400/40" : stop.current ? "border-emerald-400/40" : "border-white/10"}`}>
                      <p className="text-zinc-100">v{stop.version}{stop.current ? " · current" : ""}{stop.leaked ? <span className="text-red-300"> · leaked</span> : null}</p>
                      {stop.consumers.map((c) => <p key={`${c.kind}:${c.key}`} className={stop.current ? "" : "text-zinc-100"}>{consumerKindLabel(c.kind)} {c.label}{stop.current ? "" : " · still here"} · {formatWhen(c.lastUsedAt)}</p>)}
                    </div>
                  </li>)}
                </ol>
                <p>{s.consumers.length === 0 ? "No deployment, app, batch flow or test job has received it in the last 30 days." : s.rotationComplete ? "Every workload runs the current version." : "Workloads under an older version get the current one when they redeploy or run again."}</p>
              </div>}
            </li>;
          })}
        </ul>}
    </>}
  </section>;
}
