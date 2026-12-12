import { useEffect, useRef } from "react";
import type { NavigationIntent } from "./navigationIntent";
import { needsYouKnown, type NeedsYouCounts, type NeedsYouItem } from "./needsYouCounts";
import { notifyResult } from "./notifications";

/** Per-device switch for "alert me" banners; on unless turned off. */
export const NEEDS_YOU_ALERTS_KEY = "v19.alerts.needsYou";
/** A click on a banner brings the app forward; we open the item if that happens within this window. */
export const ALERT_OPEN_WINDOW_MS = 10 * 60 * 1000;

export function readNeedsYouAlertsEnabled(): boolean {
  try { return localStorage.getItem(NEEDS_YOU_ALERTS_KEY) !== "0"; } catch { return true; }
}
export function writeNeedsYouAlertsEnabled(enabled: boolean) {
  try { localStorage.setItem(NEEDS_YOU_ALERTS_KEY, enabled ? "1" : "0"); } catch { /* per-device convenience only */ }
}

/** Where a production guard gap opens: On-call when only a rotation is missing, otherwise Deploy, where the guard line says what holds it. */
export function guardIntent(id: string): NavigationIntent {
  const rules = id.split(":").pop() ?? "";
  return rules === "someone_on_call" ? { view: "tickets", filter: "on_call" } : { view: "deployment-requests", filter: "deploy" };
}

/** Where a decision another V19 service asks for opens: Settings → Privileged access, Change requests, Batches → Run on V19 or Deployments → Approvals (a paused release). */
export function decisionIntent(item: Pick<NeedsYouItem, "queue">): NavigationIntent {
  if (item.queue === "access") return { view: "settings", filter: "access" };
  if (item.queue === "batch") return { view: "airflow-automation", filter: "v19_batch" };
  // A paused release is answered at the top of Deployments → Approvals.
  if (item.queue === "release_pause") return { view: "deployment-requests", filter: "approvals_waiting" };
  return { view: "deployment-requests", filter: "change_requests" };
}

export function alertIntent(item: NeedsYouItem): NavigationIntent {
  if (item.kind === "decision") return decisionIntent(item);
  if (item.kind === "failed_run") return { view: "deployment-requests", filter: "failed_runs" };
  if (item.kind === "ticket") return { view: "tickets", filter: "assigned_to_me" };
  if (item.kind === "change") return { view: "changes", filter: "review" };
  if (item.kind === "page") return { view: "tickets", filter: "on_call" };
  if (item.kind === "watch") return { view: "deployment-requests", filter: "runs" };
  if (item.kind === "guard") return guardIntent(item.id);
  if (item.kind === "coverage") return { view: "tickets", filter: "on_call" };
  if (item.kind === "health") return { view: "settings", filter: "audit" };
  return { view: "deployment-requests", filter: "approvals_waiting" };
}

/** Banner text for new items: on-call pages, unhealthy live releases, production guard gaps, on-call coverage gaps, workspace health problems, approvals, other decisions (access, change tickets, batch flow changes), failed deploys and unexplained production changes. Tickets stay in the tab count. */
export function alertsFor(items: readonly NeedsYouItem[]): Array<{ title: string; body: string; intent: NavigationIntent; urgent?: boolean }> {
  const approvals = items.filter(item => item.kind === "approval");
  const failed = items.filter(item => item.kind === "failed_run");
  const changes = items.filter(item => item.kind === "change");
  const pages = items.filter(item => item.kind === "page");
  const watch = items.filter(item => item.kind === "watch");
  const guard = items.filter(item => item.kind === "guard");
  const decisions = items.filter(item => item.kind === "decision");
  const coverage = items.filter(item => item.kind === "coverage");
  const health = items.filter(item => item.kind === "health");
  const alerts: Array<{ title: string; body: string; intent: NavigationIntent; urgent?: boolean }> = [];
  if (pages.length) alerts.push({ title: pages.length === 1 ? "You're being paged" : `You're being paged for ${pages.length} incidents`,
    body: pages.length === 1 ? `${pages[0].title}${pages[0].detail ? ` · ${pages[0].detail}` : ""}` : pages.slice(0, 2).map(item => item.title).join(" · ") + (pages.length > 2 ? " · …" : ""), intent: alertIntent(pages[0]), urgent: true });
  if (watch.length) alerts.push({ title: watch.length === 1 ? "A live release looks unhealthy" : `${watch.length} live releases look unhealthy`,
    body: watch.length === 1 ? `${watch[0].title}${watch[0].detail ? ` · ${watch[0].detail}` : ""}` : watch.slice(0, 2).map(item => item.title).join(" · ") + (watch.length > 2 ? " · …" : ""), intent: alertIntent(watch[0]), urgent: true });
  if (guard.length) alerts.push({ title: guard.length === 1 ? "Production guard is holding deploys" : `Production guard is holding deploys to ${guard.length} environments`,
    body: guard.length === 1 ? `${guard[0].title}${guard[0].detail ? ` · ${guard[0].detail}` : ""}` : guard.slice(0, 2).map(item => item.title).join(" · ") + (guard.length > 2 ? " · …" : ""), intent: alertIntent(guard[0]) });
  if (coverage.length) alerts.push({ title: "On-call has a gap ahead", body: coverage[0].title, intent: alertIntent(coverage[0]) });
  if (health.length) alerts.push({ title: health.length === 1 ? "Workspace health needs you" : `${health.length} workspace health areas need you`,
    body: health.length === 1 ? health[0].title : health.slice(0, 2).map(item => item.title).join(" · ") + (health.length > 2 ? " · …" : ""), intent: alertIntent(health[0]) });
  if (approvals.length) alerts.push({ title: approvals.length === 1 ? "Approval waiting on you" : `${approvals.length} approvals waiting on you`,
    body: approvals.length === 1 ? approvals[0].title : approvals.slice(0, 2).map(item => item.title).join(" · ") + (approvals.length > 2 ? " · …" : ""), intent: alertIntent(approvals[0]) });
  if (decisions.length) alerts.push({ title: decisions.length === 1 ? "A decision is waiting on you" : `${decisions.length} decisions waiting on you`,
    body: decisions.length === 1 ? decisions[0].title : decisions.slice(0, 2).map(item => item.title).join(" · ") + (decisions.length > 2 ? " · …" : ""), intent: alertIntent(decisions[0]) });
  if (failed.length) alerts.push({ title: failed.length === 1 ? "Deploy failed" : `${failed.length} deploys failed`,
    body: failed.length === 1 ? failed[0].title : failed.slice(0, 2).map(item => item.title).join(" · ") + (failed.length > 2 ? " · …" : ""), intent: alertIntent(failed[0]) });
  if (changes.length) alerts.push({ title: changes.length === 1 ? "Production change nobody approved" : `${changes.length} production changes nobody approved`,
    body: changes.length === 1 ? changes[0].title : changes.slice(0, 2).map(item => item.title).join(" · ") + (changes.length > 2 ? " · …" : ""), intent: alertIntent(changes[0]) });
  return alerts;
}

function appInBackground() {
  return typeof document !== "undefined" && (document.hidden || !document.hasFocus());
}

/**
 * Shows a macOS / Windows notification when a new approval, failed deploy or unexplained production change
 * arrives while V19 is in the background. The first read after sign-in is only a
 * baseline, so existing items never alert. Returning to the app soon after an
 * alert opens what it was about.
 */
export function useNeedsYouAlerts(counts: NeedsYouCounts, scope: string, onOpen: (intent: NavigationIntent) => void) {
  const seen = useRef<{ scope: string; ids: Set<string> } | null>(null);
  const lastAlert = useRef<{ intent: NavigationIntent; at: number } | null>(null);
  const open = useRef(onOpen);
  open.current = onOpen;

  useEffect(() => {
    const ids = counts.items.map(item => item.id);
    if (!seen.current || seen.current.scope !== scope) {
      // Wait for the first read that returned anything before taking the baseline.
      if (!needsYouKnown(counts)) return;
      seen.current = { scope, ids: new Set(ids) };
      return;
    }
    const fresh = counts.items.filter(item => !seen.current!.ids.has(item.id));
    ids.forEach(id => seen.current!.ids.add(id));
    if (!fresh.length || !readNeedsYouAlertsEnabled()) return;
    // An on-call page alerts even while V19 is in front; everything else only from the background.
    const background = appInBackground();
    for (const alert of alertsFor(fresh)) {
      if (!alert.urgent && !background) continue;
      void notifyResult({ title: alert.title, body: alert.body }).then(result => {
        if (result === "requested") lastAlert.current = { intent: alert.intent, at: Date.now() };
      });
    }
  }, [counts, scope]);

  useEffect(() => {
    const focused = () => {
      const alert = lastAlert.current;
      lastAlert.current = null;
      if (alert && Date.now() - alert.at <= ALERT_OPEN_WINDOW_MS) open.current(alert.intent);
    };
    window.addEventListener("focus", focused);
    return () => window.removeEventListener("focus", focused);
  }, []);
}
