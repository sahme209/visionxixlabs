"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BlastField } from "@/components/cockpit/BlastField";
import { GroundTruth } from "@/components/cockpit/GroundTruth";
import { SectionTabs } from "./SectionTabs";
import { CHANGE_PROVIDER_LABEL, GOVERNED_CHANGE_STATUS_LABEL, changesErrorText, needsReview } from "@/lib/changes/changesShared";

interface Governed { id: string; environment: string; kind: string; target: string; summary: string; blastRadiusPercent: number; risk: string; riskReasons: unknown; status: string; blockedReason: string | null; emergency: boolean; agentId: string | null; createdAt: string; appliedAt?: string | null; rollout?: string | null; stagePolicy?: { staged: boolean; firstStageMaxPercent: number; bakeMinutes: number } | null }
interface Observed { id: string; provider: string; environment: string; actor: string; action: string; resource: string; occurredAt: string; explained: boolean; explainedBy: string | null; explainedById?: string | null; reason: string; acknowledgedNote: string | null; acknowledgedAt: string | null }
interface Watch { environmentId: string; environment: string; accounts: string[]; lastSeenAt: string | null; state: "receiving" | "quiet" | "never" }
interface Data { canAcknowledge: boolean; workspaceId?: string; counts: { unexplained30d: number; observed30d: number; halted30d: number; blocked30d: number; watchedEnvironments: number }; watches?: Watch[]; changes: Governed[]; observed: Observed[] }

const PROVIDER = CHANGE_PROVIDER_LABEL;
const STATUS = GOVERNED_CHANGE_STATUS_LABEL;
const RISK_DOT: Record<string, "amber" | "red" | undefined> = { high: "amber", critical: "red" };

/** Scrolls to an observed change and puts the cursor in its review note. */
function focusObserved(id: string, smooth = true) {
  const row = document.getElementById(`observed-${id}`);
  row?.scrollIntoView?.({ behavior: smooth ? "smooth" : "auto", block: "center" });
  row?.querySelector("input")?.focus({ preventScroll: true });
}

function focusGoverned(id: string) {
  const row = document.getElementById(`governed-change-${id}`);
  row?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  row?.focus({ preventScroll: true });
}

export function ChangesPanel() {
  const router = useRouter();
  const landed = useRef(false);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string>();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    const res = await fetch("/api/control/changes", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: Data } | null : null;
    if (body?.ok && body.data) { setData(body.data); setError(undefined); } else setError("Changes could not be read.");
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Opened from the bell, a tab count or ⌘K ("#review"): land on the first change still waiting for a review.
  useEffect(() => {
    if (!data || landed.current || window.location.hash !== "#review") return;
    landed.current = true;
    const first = data.observed.find(needsReview);
    if (first) focusObserved(first.id, false);
    else document.getElementById("seen-in-audit-logs-heading")?.scrollIntoView?.({ block: "start" });
  }, [data]);

  async function acknowledge(id: string) {
    const res = await fetch("/api/control/changes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ observedChangeId: id, note: notes[id] ?? "" }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setError(body?.ok ? undefined : body?.error === "note_required" || body?.error === "observed_change_not_open" ? changesErrorText(body.error) : "The review could not be saved.");
    await load();
    // The bell and the Changes tab count are read by the cockpit layout, so refresh it after a review.
    if (body?.ok) router.refresh();
  }

  if (error && !data) return <p className="mt-6 text-sm text-red-300">{error}</p>;
  if (!data) return <p role="status" className="cockpit-loading mt-6">Loading…</p>;
  const c = data.counts;
  const review = data.observed.filter(needsReview);
  const waiting = data.changes.filter((g) => g.status === "awaiting_approval").length;
  const silent = (data.watches ?? []).filter((w) => w.state !== "receiving").length;
  const cards: Array<{ label: string; value: number; tone?: "red" | "amber"; href: string }> = [
    { label: "Unexplained production changes", value: c.unexplained30d, tone: "red", href: "#seen-in-audit-logs-heading" },
    { label: "Changes seen in audit logs", value: c.observed30d, href: "#seen-in-audit-logs-heading" },
    { label: "Changes refused at a gate", value: c.blocked30d, tone: "amber", href: "#changes-governed" },
    { label: "Changes halted by a health check", value: c.halted30d, tone: "amber", href: "#changes-governed" },
  ];
  return (
    <section className="mt-6">
      {error && <p className="mb-4 text-sm text-red-300">{error}</p>}
      <nav aria-label="Change summary, last 30 days" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <a key={card.label} href={card.href} className="cockpit-card cockpit-card-link" data-tone={card.value > 0 ? card.tone : undefined}>
            <span className="cockpit-card-title block">{card.label}</span>
            <span className="cockpit-card-value block">{card.value}<small>last 30 days</small></span>
          </a>
        ))}
      </nav>
      <div className="mt-6">
      {(data.observed.length > 0 || data.changes.length > 0 || (data.watches?.length ?? 0) > 0) && (
        <GroundTruth observed={data.observed} changes={data.changes} watches={data.watches} observed30d={c.observed30d}
          onReview={(id) => focusObserved(id)} />
      )}
      </div>
      <div className="mt-6">
      <SectionTabs label="Changes sections" keepMounted items={[
        { id: "audit", label: "Seen in audit logs", count: review.length, tone: "red", content: <>
      <div>
        <h2 id="seen-in-audit-logs-heading" className="sr-only">Seen in audit logs</h2>
        {data.observed.length === 0 ? <p className="cockpit-empty-line mt-2">Nothing yet.</p> : (
          <ul className="mt-3 space-y-2">
            {review.concat(data.observed.filter((o) => !review.includes(o))).map((o) => (
              <li key={o.id} id={`observed-${o.id}`} className={`rounded-xl border p-4 text-sm ${o.explained ? "border-white/10" : o.acknowledgedAt ? "border-white/20" : "border-white/10"}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium"><i aria-hidden="true" className="cockpit-state-dot" data-tone={o.explained ? "green" : o.acknowledgedAt ? undefined : "red"} />{o.explained ? "Explained" : o.acknowledgedAt ? "Unexplained, reviewed" : "Unexplained"} · {o.environment}</span>
                  <span className="text-xs text-zinc-500">{PROVIDER[o.provider] ?? o.provider} · {new Date(o.occurredAt).toLocaleString()}</span>
                </div>
                <p className="mt-1 break-all font-mono text-xs text-zinc-300">{o.actor} → {o.action} → {o.resource}</p>
                <p className="mt-1 text-xs text-zinc-400">{o.reason}</p>
                {o.acknowledgedNote && <p className="mt-1 text-xs text-zinc-400">Review: {o.acknowledgedNote}</p>}
                {!o.explained && !o.acknowledgedAt && data.canAcknowledge && (
                  <form onSubmit={(e) => { e.preventDefault(); void acknowledge(o.id); }} className="mt-3 flex gap-2">
                    <input aria-label="What you found" value={notes[o.id] ?? ""} onChange={(e) => setNotes({ ...notes, [o.id]: e.target.value })} placeholder="What you found, e.g. approved hotfix INC-412" className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-zinc-100" />
                    <button type="submit" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">Mark reviewed</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
        </> },
        { id: "governed", label: "Governed changes", count: waiting, content: <>
      <div>
        <h2 id="changes-governed" className="sr-only">Governed changes</h2>
        {data.changes.length > 0 && <div className="mt-3"><BlastField changes={data.changes} onOpenStage={focusGoverned} /></div>}
        {data.changes.length === 0 ? <p className="cockpit-empty-line mt-2">No changes submitted yet. Your automation submits them with <code>POST /api/v1/changes</code> before applying them.</p> : (
          <ul className="mt-3 space-y-2">
            {data.changes.map((g) => (
              <li key={g.id} id={`governed-change-${g.id}`} tabIndex={-1} className="scroll-mt-28 rounded-xl border border-white/10 p-4 text-sm outline-none focus:border-white/30">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{g.kind.replace("_", " ")} · {g.target}</span>
                  <span className="text-xs text-zinc-500">{g.environment} · {new Date(g.createdAt).toLocaleString()}</span>
                </div>
                <p className="mt-1 text-xs text-zinc-300">{g.summary}</p>
                <p className="mt-1 text-xs"><span className="text-zinc-200"><i aria-hidden="true" className="cockpit-state-dot" data-tone={RISK_DOT[g.risk]} />{g.risk} risk</span> · {g.blastRadiusPercent}% of the fleet · {STATUS[g.status] ?? g.status}{g.blockedReason ? ` (${g.blockedReason.replaceAll("_", " ")})` : ""}{g.emergency ? " · emergency" : ""}{g.agentId ? ` · AI agent ${g.agentId}` : ""}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
        </> },
        { id: "watched", label: "Watched accounts", count: silent, tone: "amber", content: <>
      {c.watchedEnvironments === 0 && <p className="text-sm leading-6 text-zinc-400">No environment watches a cloud account yet. Tag an environment with the account it owns (for example <code>cloud:aws-123456789012</code>) and its deployment role (<code>deployer:v19-deploy</code>), then send its audit log to V19. On AWS, deploy the <a href="/aws/v19-change-watch.yaml" className="underline underline-offset-4 hover:text-zinc-200">change watch CloudFormation template</a>; on Azure, the <a href="/azure/v19-change-watch.json" className="underline underline-offset-4 hover:text-zinc-200">change watch ARM template</a>; on Google Cloud, run the <a href="/gcp/v19-change-watch.sh" className="underline underline-offset-4 hover:text-zinc-200">change watch script</a> in Cloud Shell with your project ID and this workspace ID{data.workspaceId ? <> (<code className="break-all">{data.workspaceId}</code>)</> : null}; for Kubernetes, see <a href="/docs/audit-logs#changes-outside-v19" className="underline underline-offset-4 hover:text-zinc-200">Find production changes made outside V19</a>.</p>}
      {(data.watches?.length ?? 0) > 0 && (
        <div>
          <h2 id="changes-watched" className="sr-only">Watched accounts</h2>
          <p className="text-sm text-zinc-400">A watch that sends nothing looks just like a safe account, so check any account marked below. Quiet can be normal for an idle account.</p>
          <ul className="mt-3 space-y-2">
            {data.watches!.map((w) => (
              <li key={w.environmentId} className={`rounded-xl border p-4 text-sm ${w.state === "receiving" ? "border-white/10" : "border-white/10"}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium"><i aria-hidden="true" className="cockpit-state-dot" data-tone={w.state === "receiving" ? "green" : "amber"} />{w.environment}</span>
                  <span className="text-xs text-zinc-500">{w.state === "never" ? "Nothing received yet" : w.state === "quiet" ? `Quiet since ${new Date(w.lastSeenAt!).toLocaleDateString()}` : `Last change ${new Date(w.lastSeenAt!).toLocaleString()}`}</span>
                </div>
                <p className="mt-1 break-all font-mono text-xs text-zinc-300">{w.accounts.join(", ")}</p>
                {w.state !== "receiving" && <p className="mt-1 text-xs text-zinc-400">{w.state === "never" ? "V19 has not received a single change for this account." : "V19 has received no changes for this account in 7 days."} If changes do happen here, check the feed: on AWS a CloudTrail trail must be logging in that Region, on Azure the Event Grid subscription must be active, and on Google Cloud the v19-change-watch push subscription must exist. <a href="/docs/audit-logs#changes-outside-v19" className="underline underline-offset-4 hover:text-zinc-200">How to set it up</a></p>}
              </li>
            ))}
          </ul>
        </div>
      )}
        </> },
      ]} />
      </div>
    </section>
  );
}
