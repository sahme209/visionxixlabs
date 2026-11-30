import { configuredPublicBillingIdentity, configuredPublicWebhookApiVersion, publicBillingPolicyEnabled } from "@/lib/billing/publicBillingConfig";
import { publicBillingRuntime } from "@/lib/billing/publicBillingRuntime";
import { ownedWebhookPost } from "@/lib/billing/ownedCheckoutBridge/http";
import { automaticTopUpPurpose, recordAutomaticTopUpTestRefund, type AutomaticTopUpRefundCharge } from "@/lib/billing/automaticAICreditTopUpRefund";
import { automaticTopUpModeAllowed } from "@/lib/billing/automaticTopUpMode";
/**
 * POST /api/billing/stripe-webhook
 *
 * Stripe webhook receiver. Verifies the signature against
 * STRIPE_WEBHOOK_SECRET, parses the event, then atomically records the event in StripeBillingEvent and updates
 * TenantBillingPlan. Distinct-event ordering is not inferred from event IDs.
 *
 * Hard rules:
 *   - Reads the raw body for signature verification — Next.js
 *     gives us req.text() unparsed.
 *   - Returns 200 on idempotent re-receive (never tells Stripe to
 *     retry on a duplicate event).
 *   - Returns 401 on signature failure (Stripe will retry the
 *     legitimate originals).
 *   - Returns 503 honestly when STRIPE_WEBHOOK_SECRET is unset.
 */

import { applyCreditInvoiceEvent } from "@/lib/billing/creditInvoice";
import { CREDIT_INVOICE, invoiceEventStatus } from "@/lib/billing/creditInvoiceTerms";
import { NextResponse, type NextRequest } from "next/server";
import { verifyWebhookSignature, isStripeWebhookConfigured, creditCheckoutMode } from "@/lib/billing/stripeHelper";
import { reconcileSubscriptionEvent } from "@/lib/billing/reconcileSubscriptionEvent";
import {
  isPaidPublicPlanId,
  isSelfServiceBillingEnabled,
} from "@/lib/billing/publicPlanCatalog";
import { resolveCorrelationId } from "@/lib/api";
import {
  fulfillAICreditCheckout,
  recordAICreditCheckoutFailure,
  reverseAICreditRefund,
} from "@/lib/billing/aiCreditFulfillment";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface StripeWebhookEvent {
  id?: string;
  type?: string;
  livemode?: boolean;
  account?: string | null;
  api_version?: string | null;
  data?: {
    object?: AutomaticTopUpRefundCharge & {
      id?: string;
      customer?: string;
      metadata?: {
        organizationId?: string;
        planId?: string;
        purpose?: string;
        addOnPurchaseId?: string;
        sku?: string;
      };
      payment_status?: string;
      payment_intent?: string | { id?: string } | null;
      amount_total?: number | null;
      amount_refunded?: number | null;
      currency?: string | null;
      status?: string;
      cancel_at_period_end?: boolean;
      current_period_end?: number;
      items?: { data?: Array<{ quantity?: number }> };
    };
  };
}

export async function POST(req: NextRequest) {
  const owned = await ownedWebhookPost(req);
  if (owned) return owned;
  const correlationId = resolveCorrelationId(req.headers);

  if (!isSelfServiceBillingEnabled() && !publicBillingPolicyEnabled()) {
    return NextResponse.json(
      { ok: false, error: { code: "billing.disabled", userMessage: "Self-service billing is not active." }, meta: { correlationId, generatedAt: new Date().toISOString() } },
      { status: 503 },
    );
  }

  if (!isStripeWebhookConfigured()) {
    return NextResponse.json(
      { ok: false, error: { code: "stripe.not_configured", userMessage: "STRIPE_WEBHOOK_SECRET is not set." }, meta: { correlationId, generatedAt: new Date().toISOString() } },
      { status: 503 },
    );
  }

  const rawBody = await req.text();
  const signature = req.headers.get("stripe-signature");
  const verdict = verifyWebhookSignature({ rawBody, signatureHeader: signature });
  if (!verdict.ok) {
    return NextResponse.json(
      { ok: false, error: { code: "stripe.signature_invalid", userMessage: verdict.reason }, meta: { correlationId, generatedAt: new Date().toISOString() } },
      { status: 401 },
    );
  }

  let event: StripeWebhookEvent;
  try {
    event = JSON.parse(rawBody) as StripeWebhookEvent;
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: "stripe.body_invalid", userMessage: "Webhook body is not valid JSON." }, meta: { correlationId, generatedAt: new Date().toISOString() } },
      { status: 400 },
    );
  }

  const obj = event.data?.object;
  const creditCheckout = isAICreditCheckoutEvent(event.type, obj?.metadata?.purpose);
  const creditRefund = event.type === "charge.refunded" && obj?.metadata?.purpose === "axiom_ai_credit_add_on";
  const taggedCreditEvent = creditCheckout || creditRefund;
  const usesPublicPolicy = publicBillingPolicyEnabled();

  if (event.type === "charge.refunded" && obj?.metadata?.purpose === automaticTopUpPurpose) {
    if (!usesPublicPolicy) return NextResponse.json({ok:false,error:{code:"billing.disabled"}},{status:503});
    try {
      const identity = configuredPublicBillingIdentity();
      if (!automaticTopUpModeAllowed(identity.livemode) || event.livemode !== identity.livemode || !event.id
          || (event.account != null && event.account !== identity.accountId)
          || event.api_version !== configuredPublicWebhookApiVersion()) {
        return NextResponse.json({ok:false,error:{code:"stripe.credit_event_invalid"}},{status:400});
      }
      const { prisma } = await import("@/lib/db");
      const result = await recordAutomaticTopUpTestRefund(prisma, identity, event.id, obj);
      if (result === "invalid") return NextResponse.json({ok:false,error:{code:"stripe.credit_event_invalid"}},{status:400});
      if (result !== "payment_unbound") return NextResponse.json({ok:true,outcome:result},{status:200});
    } catch {
      // No acknowledgement until the signed evidence has been committed.
    }
    return NextResponse.json({ok:false,error:{code:"billing.verification_unavailable"}},{status:503});
  }

  if (obj?.metadata?.purpose === CREDIT_INVOICE.purpose && invoiceEventStatus(event.type)) {
    // Pay-by-invoice credit: signed invoice lifecycle from the mode credit sales are open in.
    if (!event.id || event.livemode !== (creditCheckoutMode() === "live")) {
      return NextResponse.json({ ok: false, error: { code: "stripe.credit_event_invalid" } }, { status: 400 });
    }
    try {
      const outcome = await applyCreditInvoiceEvent(event, obj);
      if (outcome === "invalid") return NextResponse.json({ ok: false, error: { code: "stripe.credit_event_invalid" } }, { status: 400 });
      return NextResponse.json({ ok: true, outcome }, { status: 200 });
    } catch {
      return NextResponse.json({ ok: false, error: { code: "billing.write_failed" } }, { status: 500 });
    }
  }

  if (taggedCreditEvent) {
    // Credit events must come from the Stripe mode credit checkout is open in (live only after the owner's switch).
    const expectLive = creditCheckoutMode() === "live";
    if (event.livemode !== expectLive || !event.id || !/^evt_[A-Za-z0-9_]{1,180}$/.test(event.id) || !obj?.id) {
      return NextResponse.json({ok:false,error:{code:"stripe.credit_event_invalid"}},{status:400});
    }
    if (usesPublicPolicy) {
      try {
        const identity = configuredPublicBillingIdentity();
        if (identity.livemode !== expectLive || event.account != null && event.account !== identity.accountId ||
            event.api_version !== configuredPublicWebhookApiVersion()) {
          return NextResponse.json({ok:false,error:{code:"stripe.credit_event_invalid"}},{status:400});
        }
      } catch {
        return NextResponse.json({ok:false,error:{code:"billing.verification_unavailable"}},{status:503});
      }
    }
  } else if (usesPublicPolicy) {
    try {
      const result = await (await publicBillingRuntime()).webhook(event);
      if(result.handled) return NextResponse.json({ok:true,outcome:result.outcome},{status:200});
    } catch {
      return NextResponse.json({ok:false,error:{code:"billing.verification_unavailable",userMessage:"Subscription evidence or storage could not be confirmed. Retry this event."}},{status:503});
    }
  }

  if (event.id && obj && creditCheckout) {
    try {
      if (event.type === "checkout.session.completed" && obj.payment_status === "unpaid") {
        // Bank payments complete checkout before the money arrives. Acknowledge and wait for
        // checkout.session.async_payment_succeeded (or _failed); the purchase stays pending.
        return NextResponse.json({ ok: true, outcome: "awaiting_async_payment" }, { status: 200 });
      }
      if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
        await fulfillAICreditCheckout({ id: event.id, type: event.type! }, obj);
      } else {
        await recordAICreditCheckoutFailure({ id: event.id, type: event.type! }, obj);
      }
      return NextResponse.json({ ok: true }, { status: 200 });
    } catch (error) {
      if (isReplay(error)) return NextResponse.json({ ok: true, replay: true }, { status: 200 });
      const invalid = error instanceof Error && error.message.startsWith("ai_credit_");
      return NextResponse.json(
        { ok: false, error: { code: invalid ? error.message : "billing.write_failed", userMessage: invalid ? "The signed credit event did not match its purchase." : "Credit fulfillment failed." } },
        { status: invalid ? 400 : 500 },
      );
    }
  }

  if (event.id && event.type === "charge.refunded" && obj) {
    try {
      await reverseAICreditRefund({ id: event.id, type: event.type! }, obj);
      return NextResponse.json({ ok: true }, { status: 200 });
    } catch (error) {
      if (isReplay(error)) return NextResponse.json({ ok: true, replay: true }, { status: 200 });
      const invalid = error instanceof Error && error.message === "ai_credit_refund_invalid";
      return NextResponse.json({ ok: false, error: { code: invalid ? "ai_credit_refund_invalid" : "billing.write_failed" } }, { status: invalid ? 400 : 500 });
    }
  }

  const organizationId = obj?.metadata?.organizationId;
  const planId = obj?.metadata?.planId;

  if (!organizationId || !planId || !isPaidPublicPlanId(planId)) {
    // We accept the event but can't act on it without metadata.
    return NextResponse.json({ ok: true, ignored: "missing_metadata" }, { status: 200 });
  }

  if (!isSubscriptionEvent(event.type)) {
    // Checkout completion is not entitlement authority. Stripe's signed
    // subscription lifecycle event carries the authoritative status.
    return NextResponse.json({ ok: true, ignored: "awaiting_subscription_event" }, { status: 200 });
  }

  if (!event.id || !obj?.id || !obj.customer || typeof event.livemode !== "boolean") {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "stripe.event_incomplete",
          userMessage: "The signed subscription event is missing its event, subscription, or customer identifier.",
        },
        meta: { correlationId, generatedAt: new Date().toISOString() },
      },
      { status: 400 },
    );
  }

  try {
    const outcome = await reconcileSubscriptionEvent({
      id: event.id, type: event.type!, organizationId,
      customerId: obj.customer, subscriptionId: obj.id, livemode: event.livemode,
    });
    if (outcome === "replacement_required") {
      return NextResponse.json({ ok: false, error: { code: "stripe.replacement_requires_reconciliation", userMessage: "This event does not match the workspace's established subscription. Reconciliation is required." } }, { status: 409 });
    }
    if (outcome === "replay") return NextResponse.json({ ok: true, replay: true }, { status: 200 });
    if (outcome === "ownership_conflict") {
      return NextResponse.json({ ok: false, error: { code: "stripe.ownership_conflict", userMessage: "This Stripe customer or subscription is already assigned to another workspace." }, meta: { correlationId, generatedAt: new Date().toISOString() } }, { status: 409 });
    }
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "billing.verification_unavailable",
          userMessage: "Subscription verification or storage could not be confirmed. Please retry this event.",
        },
        meta: { correlationId, generatedAt: new Date().toISOString() },
      },
      { status: 503 },
    );
  }
}

function isSubscriptionEvent(type: string | undefined): boolean {
  return type === "customer.subscription.created"
    || type === "customer.subscription.updated"
    || type === "customer.subscription.deleted";
}

function isAICreditCheckoutEvent(type: string | undefined, purpose: string | undefined): boolean {
  return purpose === "axiom_ai_credit_add_on" && (
    type === "checkout.session.completed"
    || type === "checkout.session.async_payment_succeeded"
    || type === "checkout.session.expired"
    || type === "checkout.session.async_payment_failed"
  );
}

function isReplay(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const violation = error as { code?: string; meta?: { modelName?: string } };
  return violation.code === "P2002" && violation.meta?.modelName === "StripeBillingEvent";
}
