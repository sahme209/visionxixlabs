"use client";
/**
 * "Needs you" at the top of Hosting: what to act on, most urgent first, each with its one next action right beside
 * it. Gradual-rollout steps happen in place with instant feedback; everything else opens the exact tab or server.
 */
import Link from "next/link";
import { useState } from "react";
import type { AttentionItem } from "@/lib/hosting/hostingAttention";
import { api, errorText } from "./hostingUi";

const LEVEL_LABEL: Record<AttentionItem["level"], string> = { now: "Now", you: "Waiting on you", soon: "Worth a look" };
const SHOWN = 4;

/** `onLink` may handle a link in place (an app page switching its own tab) and return true; otherwise it navigates. */
export function AttentionStrip({ items, onChanged, onLink }: { items: AttentionItem[]; onChanged: () => Promise<void> | void; onLink?: (href: string) => boolean }) {
  const [all, setAll] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  if (!items.length && !Object.keys(done).length) return null;
  const shown = all ? items : items.slice(0, SHOWN);

  async function step(item: AttentionItem) {
    if (item.action.kind !== "canary") return;
    const a = item.action;
    if (a.step === "promote" && !window.confirm("Send all traffic to the new version now? The previous version stops.")) return;
    setWorking(item.key); setFailed((f) => { const n = { ...f }; delete n[item.key]; return n; });
    const r = await api<{ percent: number }>(`/api/control/hosting/apps/${a.appId}/canary`, { method: "POST", json: { rolloutId: a.rolloutId, action: a.step } });
    setWorking(null);
    if (!r.ok) { setFailed((f) => ({ ...f, [item.key]: r.message ?? errorText(r.error) })); return; }
    setDone((d) => ({ ...d, [item.key]: a.step === "promote" ? "Done. It now gets all traffic; the server switches within seconds." : `Done. It now gets ${r.data.percent}% of traffic.` }));
    setTimeout(() => setDone((d) => { const n = { ...d }; delete n[item.key]; return n; }), 8000);
    await onChanged();
  }

  // A step just taken stays visible with its confirmation until the next refresh shows the new state.
  const finished = Object.entries(done).filter(([key]) => !items.some((i) => i.key === key));
  return (
    <section className="hosting-attention" aria-labelledby="hosting-attention-heading">
      <h2 id="hosting-attention-heading" className="hosting-eyebrow">Needs you</h2>
      <ol>
        {shown.map((item) => (
          <li key={item.key} data-level={item.level} aria-busy={working === item.key}>
            <span className="hosting-attention-level">{LEVEL_LABEL[item.level]}</span>
            <span className="min-w-0">
              <span className="hosting-attention-title">{item.title}</span>
              <span className="hosting-attention-detail">{done[item.key] ?? failed[item.key] ?? item.detail}</span>
            </span>
            {done[item.key] ? <span className="hosting-attention-done">✓</span>
              : item.action.kind === "link"
                ? (item.action.href.startsWith("#") ? <a className="hosting-btn text-xs" href={item.action.href}>{item.action.label}</a> : <Link className="hosting-btn text-xs" href={item.action.href} onClick={(e) => { if (item.action.kind === "link" && onLink?.(item.action.href)) e.preventDefault(); }}>{item.action.label}</Link>)
                : <button type="button" className="hosting-btn hosting-btn-primary text-xs" disabled={working !== null} onClick={() => void step(item)}>{working === item.key ? (item.action.step === "promote" ? "Switching…" : `Moving to ${item.action.percent}%…`) : item.action.label}</button>}
          </li>
        ))}
        {finished.map(([key, text]) => (
          <li key={key} data-level="done"><span className="hosting-attention-level">Done</span><span className="hosting-attention-detail">{text}</span><span className="hosting-attention-done">✓</span></li>
        ))}
      </ol>
      {items.length > SHOWN && <button type="button" className="hosting-attention-more" onClick={() => setAll((v) => !v)} aria-expanded={all}>{all ? "Show fewer" : `Show ${items.length - SHOWN} more`}</button>}
    </section>
  );
}
