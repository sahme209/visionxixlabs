import { useCallback, useEffect, useState } from "react";
import { parseDesktopUsageSummary, type DesktopUsageSummary } from "../../../lib/desktop/desktopBillingSummary";
import { desktopClient } from "./desktopClient";

const freshnessMs = 5 * 60 * 1000;
// Returning to the window re-reads the balance, but not more than once a minute, and the last
// verified balance stays on screen while the background read runs, so the sidebar never flickers.
const focusRefreshMinMs = 60 * 1000;

export function useDesktopUsage(
  organizationId: string,
  context: typeof desktopClient.config,
  revision: number,
  enabled = true,
) {
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{
    context: typeof context;
    revision: number;
    organizationId: string;
    attempt: number;
    data: DesktopUsageSummary | null;
    verifiedAt?: number;
  }>();
  const refresh = useCallback(() => setAttempt(value => value + 1), []);
  const ownsContext = enabled && context === desktopClient.config && revision === desktopClient.getContextRevision();
  const sameScope = ownsContext && read && read.context === context && read.revision === revision
    && read.organizationId === organizationId ? read : undefined;
  const current = sameScope && sameScope.attempt === attempt ? sameScope : undefined;
  // Stale-while-revalidate: a previous verified balance for the same workspace and sign-in stays
  // visible during a refresh until it is older than the freshness window.
  const previous = !current && sameScope?.data && sameScope.verifiedAt !== undefined
    && Date.now() - sameScope.verifiedAt < freshnessMs ? sameScope : undefined;
  const shown = current ?? previous;

  useEffect(() => {
    if (!ownsContext) return;
    let alive = true;
    let expiry: number | undefined;
    const settle = (data: DesktopUsageSummary | null) => setRead(prior => {
      // A failed or timed-out background read keeps the last verified balance (with its original
      // time) until it goes stale, instead of flashing "Balance unavailable" for a transient error.
      const keep = !data && prior?.data && prior.verifiedAt !== undefined && prior.context === context
        && prior.revision === revision && prior.organizationId === organizationId
        && Date.now() - prior.verifiedAt < freshnessMs;
      return keep
        ? { ...prior, attempt }
        : { context, revision, organizationId, attempt, data, verifiedAt: data ? Date.now() : undefined };
    });
    const timeout = window.setTimeout(() => {
      alive = false;
      settle(null);
    }, 15_000);
    async function load() {
      let data: DesktopUsageSummary | null = null;
      try {
        const result = await desktopClient.usageSummary();
        if (result.ok) data = parseDesktopUsageSummary(result.data);
      } catch {
        // A transport failure leaves the balance unavailable.
      }
      if (!alive || context !== desktopClient.config || revision !== desktopClient.getContextRevision()) return;
      window.clearTimeout(timeout);
      settle(data);
      // When the balance goes stale, read it again rather than showing "Balance unavailable" until
      // the window next regains focus.
      if (data) expiry = window.setTimeout(refresh, freshnessMs);
    }
    void load();
    const startedAt = Date.now();
    const onFocus = () => { if (Date.now() - startedAt >= focusRefreshMinMs) refresh(); };
    window.addEventListener("focus", onFocus);
    return () => {
      alive = false;
      window.clearTimeout(timeout);
      window.clearTimeout(expiry);
      window.removeEventListener("focus", onFocus);
    };
  }, [attempt, context, organizationId, ownsContext, refresh, revision]);

  return {
    usage: shown?.data ?? null,
    verifiedAt: shown?.data ? shown.verifiedAt : undefined,
    loading: ownsContext && !shown,
    refreshing: ownsContext && !current,
    error: ownsContext && !shown ? null : shown?.data ? null : "Plan and usage could not be verified. Refresh or review billing in the cockpit.",
    refresh,
  };
}

export type DesktopUsageRead = ReturnType<typeof useDesktopUsage>;
