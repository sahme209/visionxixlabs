/**
 * The card the Agent shows in the chat when a step stops for money: not enough AI credit, the
 * workspace's monthly AI limit, or an unpaid invoice. It replaces the old amber "request
 * failure" card, which made the first paid moment look like a breakage and sent people away.
 *
 * The work stays where it is: the request is kept, the price is a dollar figure on the button,
 * paying opens Stripe's page in the browser, and once the credit arrives one tap continues the
 * same request. The cheaper way (an own key) sits beside it. Wording and the pack choice come
 * from lib/billing/agentCreditStop.ts; prices come from the server's pack list.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-shell";
import { creditArrived, creditStopOffer, usdCents, type CreditStopCode } from "../../../lib/billing/agentCreditStop";
import type { DesktopUsageSummary } from "../../../lib/desktop/desktopBillingSummary";
import { cockpitOrigin } from "../lib/cockpitOrigin";
import { desktopClient } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";
import { Notice } from "./Notice";

const POLL_MS = 6_000;
/** Cockpit → AI agents holds "Bring your own key" (owners and admins). */
const OWN_KEY_HREF = "/control/ai-agents";
const POLL_FOR_MS = 15 * 60_000;

const stripeHosted = (value: string): string | null => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "stripe.com" || url.hostname.endsWith(".stripe.com")) ? url.toString() : null;
  } catch { return null; }
};

const paidTopUps = (usage: DesktopUsageSummary | null) => {
  const allowance = usage?.billingSnapshot?.allowance;
  return allowance?.available ? { addOnCents: allowance.addOnCents } : null;
};

export function AgentCreditStop({ code, busy, onContinue, onRestoreDraft, subject = "request" }: {
  code: CreditStopCode;
  /** True while the Agent is busy; Continue waits. */
  busy: boolean;
  /** Sends the same request again, once (or sets a background goal going again). */
  onContinue: () => void;
  /** Puts the stopped request back in the composer. Not offered for a background goal. */
  onRestoreDraft?: () => void;
  /** A chat request, or a background goal waiting in Agent → Details → Goals. */
  subject?: "request" | "goal";
}) {
  const goal = subject === "goal";
  const continueLabel = goal ? "Keep going" : "Continue where I stopped";
  const [usage, setUsage] = useState<DesktopUsageSummary | null>(null);
  const [read, setRead] = useState<"loading" | "ready" | "failed">("loading");
  const [pay, setPay] = useState<"idle" | "starting" | "in_browser" | "arrived">("idle");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [arrivedCents, setArrivedCents] = useState<number | null>(null);
  const before = useRef<{ addOnCents: number } | null>(null);
  const purchaseKey = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    void desktopClient.usageSummary().then((result) => {
      if (!live) return;
      if (result.ok) { setUsage(result.data); before.current = paidTopUps(result.data); setRead("ready"); }
      else setRead("failed");
    }).catch(() => { if (live) setRead("failed"); });
    return () => { live = false; };
  }, []);

  const offer = useMemo(() => {
    const snapshot = usage?.billingSnapshot;
    const allowance = snapshot?.allowance;
    const budget = snapshot?.budget;
    return creditStopOffer({
      code,
      balance: allowance?.available ? { leftCents: allowance.includedRemainingCents, usedCents: allowance.usedCents } : null,
      monthlyLimitCents: budget?.available && budget.limit ? budget.limit.monthlyLimitCents : null,
      packs: usage?.statement?.credit.packs ?? [],
      canManageBilling: Boolean(snapshot?.canManageBilling),
      purchasesOpen: Boolean(usage?.statement?.credit.open),
      now: new Date(),
      work: subject,
    });
  }, [code, usage, subject]);

  async function check(): Promise<boolean> {
    setChecking(true);
    try {
      const result = await desktopClient.usageSummary();
      if (!result.ok) return false;
      const after = paidTopUps(result.data);
      if (creditArrived(before.current, after)) {
        setArrivedCents(after && before.current ? after.addOnCents - before.current.addOnCents : null);
        setUsage(result.data); setPay("arrived"); return true;
      }
      return false;
    } catch { return false; } finally { setChecking(false); }
  }

  // While Stripe's page is open, look for the credit every few seconds for a while.
  useEffect(() => {
    if (pay !== "in_browser") return;
    let live = true;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (!live || Date.now() - startedAt > POLL_FOR_MS) { window.clearInterval(timer); return; }
      void check().then((arrived) => { if (arrived) window.clearInterval(timer); });
    }, POLL_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [pay]);

  async function buy(sku: string) {
    setPay("starting"); setError(null);
    try {
      // One purchase key per card, so a second click never starts a second purchase.
      purchaseKey.current ??= `desktop-agent${goal ? "-goal" : ""}-${crypto.randomUUID()}`;
      const result = await desktopClient.creditCheckout(sku, purchaseKey.current);
      if (!result.ok) throw new Error(humanError(result.error, "Checkout could not be started. Nothing was charged."));
      const destination = stripeHosted(result.data.url);
      if (!destination) throw new Error("The billing service returned an unexpected destination. Nothing was charged.");
      await open(destination);
      setPay("in_browser");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checkout could not be started. Nothing was charged.");
      setPay("idle");
    }
  }

  function openCockpit(href: string) {
    setError(null);
    void open(`${cockpitOrigin()}${href}`).catch(() => setError("Couldn't open the cockpit."));
  }

  const { action } = offer;

  return (
    <section aria-label={offer.title} data-testid="agent-credit-stop" className="rounded-xl border border-white/10 bg-white/4 p-4">
      <p className="flex items-center gap-2 text-sm font-medium text-zinc-100">
        <span aria-hidden="true" className={`inline-block size-1.5 rounded-full ${pay === "arrived" ? "bg-emerald-400" : "bg-zinc-400"}`} />
        {pay === "arrived" ? "Credit added" : offer.title}
      </p>
      {pay === "arrived"
        ? <p className="mt-2 text-xs leading-5 text-zinc-300" role="status">{arrivedCents && arrivedCents > 0 ? `${usdCents(arrivedCents)} arrived.` : "Your credit arrived."} {goal ? "The goal is ready to keep going from its to-do list." : "Your request is ready to run again from the step where I stopped."}</p>
        : <p className="mt-2 text-xs leading-5 text-zinc-300">{offer.lead}</p>}

      {pay === "arrived" ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button data-help-id="agent.workspace.credit-continue" type="button" disabled={busy} onClick={onContinue} className="recovery-primary disabled:opacity-40">{continueLabel}</button>
        </div>
      ) : read === "loading" ? (
        <p role="status" className="mt-3 text-xs text-zinc-500">Reading your balance…</p>
      ) : (
        <>
          {read === "failed" && <p className="mt-2 text-xs text-zinc-500">Your balance couldn&apos;t be read just now, so no figure is shown.</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {action.kind === "buy" && pay !== "in_browser" && <button data-help-id="agent.workspace.credit-add" type="button" disabled={pay === "starting"} onClick={() => void buy(action.sku)} className="recovery-primary disabled:opacity-40">{pay === "starting" ? "Opening Stripe…" : action.label}</button>}
            {action.kind === "buy" && pay === "in_browser" && <>
              <button data-help-id="agent.workspace.credit-check" type="button" disabled={checking} onClick={() => void check()} className="recovery-primary disabled:opacity-40">{checking ? "Checking…" : "I've paid, check now"}</button>
              <button type="button" disabled={pay !== "in_browser"} onClick={() => void buy(action.sku)} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-zinc-300">Open Stripe again</button>
            </>}
            {action.kind === "cockpit" && <button data-help-id="agent.workspace.credit-cockpit" type="button" onClick={() => openCockpit(action.href)} className="recovery-primary">{action.label}</button>}
            {action.kind === "cockpit" && <button data-help-id="agent.workspace.credit-continue-after" type="button" disabled={busy} onClick={onContinue} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-zinc-300 disabled:opacity-40">{continueLabel}</button>}
            {onRestoreDraft && <button data-help-id="agent.workspace.restore-failed-request" type="button" onClick={onRestoreDraft} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-zinc-300">Edit the request</button>}
          </div>
          {action.kind === "buy" && pay === "in_browser" && <p role="status" className="mt-2 text-xs leading-5 text-zinc-400">Finish paying on Stripe&apos;s page in your browser. I&apos;ll notice the credit here on my own, then you can {goal ? "set the goal going again" : "continue"}.</p>}
          {action.kind === "buy" && pay !== "in_browser" && <p className="mt-2 text-xs leading-5 text-zinc-400">{action.why} Opens Stripe&apos;s secure page in your browser; card details never enter this app.</p>}
          {action.kind === "ask" && <p className="mt-2 text-xs leading-5 text-zinc-400">{action.text}</p>}
          {offer.assurance && <p className="mt-2 text-xs leading-5 text-zinc-500">{offer.assurance}</p>}
          {offer.otherWay && <p className="mt-2 text-xs leading-5 text-zinc-500">
            {offer.otherWay}
            {usage?.billingSnapshot?.canManageBilling && code === "workspace_ai_credit_pool_exhausted" && <> <button data-help-id="agent.workspace.credit-own-key" type="button" onClick={() => openCockpit(OWN_KEY_HREF)} className="underline underline-offset-2 hover:text-zinc-300">Add your key in cockpit</button></>}
          </p>}
        </>
      )}
      {error && <Notice className="mt-3">{error}</Notice>}
    </section>
  );
}
