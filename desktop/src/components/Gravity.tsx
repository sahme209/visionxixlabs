/**
 * Desktop wrapper for the Gravity picture on Home: everything behind the bell, drawn as distance from
 * you. The layout (lib/needsYou/gravity.ts) and drawing (gravityRender.ts) are shared with the cockpit;
 * this owns the clock and turns a row into the navigation hint that opens the exact thing.
 * Hidden when nothing is waiting and every list could be read.
 */
import { createElement, useEffect, useMemo, useState } from "react";
import "../../../lib/needsYou/gravity.css";
import "../../../lib/closeUp/closeUp.css";
import { buildGravity, gvCloseUp, type GvSector } from "../../../lib/needsYou/gravity";
import { renderGravity, type GvH } from "../../../lib/needsYou/gravityRender";
import { needsYouKnown, type NeedsYouCounts, type NeedsYouItem } from "../lib/needsYouCounts";
import { decisionIntent, guardIntent } from "../lib/needsYouAlerts";
import type { NavigationIntent } from "../lib/navigationIntent";

const SECTORS: readonly GvSector[] = [
  { id: "approval", label: "Approvals and decisions", tone: "wait" },
  { id: "failed_run", label: "Failed deploys and production problems", tone: "bad" },
  { id: "ticket", label: "Your tickets and pages", tone: "run" },
  { id: "change", label: "Unapproved changes and workspace health", tone: "bad" },
];

/** What the close-up's button says for each kind: the place needsYouIntent opens, in plain words. */
export const NEEDS_YOU_ACTION: Readonly<Record<string, string>> = {
  failed_run: "Open the failed run", approval: "Go to the approvals waiting", decision: "Decide it", ticket: "Open your tickets",
  page: "Open on-call", coverage: "Open on-call", watch: "Open the runs", guard: "See what the guard needs", change: "Review this change", health: "Open the audit settings",
};

/** Where a waiting thing opens: the failed run itself, otherwise the list filtered to what needs you. */
export function needsYouIntent(item: Pick<NeedsYouItem, "id" | "kind" | "queue">): NavigationIntent {
  if (item.kind === "failed_run") return { view: "deployment-requests", filter: "run", runId: item.id.replace(/^run:/, "") };
  if (item.kind === "approval") return { view: "deployment-requests", filter: "approvals_waiting" };
  if (item.kind === "decision") return decisionIntent(item);
  if (item.kind === "ticket") return { view: "tickets", filter: "assigned_to_me" };
  if (item.kind === "page") return { view: "tickets", filter: "on_call" };
  if (item.kind === "watch") return { view: "deployment-requests", filter: "runs" };
  if (item.kind === "guard") return guardIntent(item.id);
  if (item.kind === "coverage") return { view: "tickets", filter: "on_call" };
  if (item.kind === "health") return { view: "settings", filter: "audit" };
  return { view: "changes", filter: "review" };
}

export function Gravity({ counts, onOpen }: { counts: NeedsYouCounts; onOpen: (intent: NavigationIntent) => void }) {
  const [now, setNow] = useState(() => new Date());
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const known = needsYouKnown(counts);
  const unread = useMemo(() => [
    ...(counts.approvals === undefined ? ["approval"] : []), ...(counts.failedRuns === undefined ? ["failed_run"] : []),
    ...(counts.tickets === undefined ? ["ticket"] : []), ...(counts.changes === undefined ? ["change"] : []),
  ], [counts.approvals, counts.failedRuns, counts.tickets, counts.changes]);
  if (!known || counts.items.length === 0) return null;
  const scene = buildGravity({ sectors: SECTORS, unread, now, items: counts.items.map(item => ({ action: NEEDS_YOU_ACTION[item.kind], id: item.id, sector: item.kind === "page" || item.kind === "coverage" ? "ticket" : item.kind === "watch" || item.kind === "guard" ? "failed_run" : item.kind === "decision" ? "approval" : item.kind === "health" ? "change" : item.kind, title: item.title, detail: item.detail, since: item.since, by: item.by, expiresAt: item.expiresAt, facts: item.facts })) });
  const closeUp = picked ? gvCloseUp(scene, picked, new Date()) : null;
  return renderGravity(createElement as unknown as GvH, scene, {
    centreLabel: "need you", selectedId: closeUp ? picked : null, onSelect: setPicked, closeUp,
    onOpen: id => { const item = counts.items.find(entry => entry.id === id); if (item) onOpen(needsYouIntent(item)); },
  });
}
