import { NextResponse, type NextRequest } from "next/server";

import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { TERMS_VERSION } from "@/lib/legal/termsVersion";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { creditCheckoutMode } from "@/lib/billing/stripeHelper";
import { isSelfServiceBillingEnabled } from "@/lib/billing/publicPlanCatalog";
import { issueCreditInvoice, issuePrepayInvoice, readCreditInvoiceState } from "@/lib/billing/creditInvoice";
import { purchaseOrderNumber } from "@/lib/billing/creditInvoiceTerms";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Pay by invoice. Owners and admins either add AI credit now and pay a net-30 Stripe invoice (after 3 paid
 * months), or (kind "after_payment", any company workspace) get a Stripe invoice first and the credit when it is paid.
 */
async function owner() {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId) return { error: NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 }) } as const;
  if (!isAdminOrOwner({ email: ctx.email, roles: ctx.roles })) return { error: NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 }) } as const;
  return { ctx: { organizationId: ctx.organizationId, userId: ctx.userId, email: ctx.email ?? null } } as const;
}

export async function GET() {
  const o = await owner();
  if ("error" in o) return o.error;
  try {
    const state = await readCreditInvoiceState(o.ctx.organizationId);
    return NextResponse.json({ ok: true, data: { ...state, open: isSelfServiceBillingEnabled() && creditCheckoutMode() !== null, termsVersion: TERMS_VERSION } }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "credit_invoices_unavailable" }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const o = await owner();
  if ("error" in o) return o.error;
  if (!isSelfServiceBillingEnabled() || !creditCheckoutMode()) return NextResponse.json({ ok: false, error: "credit_sales_closed" }, { status: 503 });
  if (!o.ctx.email) return NextResponse.json({ ok: false, error: "billing_email_required" }, { status: 400 });
  const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey)) return NextResponse.json({ ok: false, error: "idempotency_key_required" }, { status: 400 });
  const body = await request.json().catch(() => null) as { amountCents?: unknown; acceptedTermsVersion?: unknown; kind?: unknown; poNumber?: unknown } | null;
  if (body?.acceptedTermsVersion !== TERMS_VERSION) return NextResponse.json({ ok: false, error: "terms_acceptance_required", termsVersion: TERMS_VERSION }, { status: 400 });
  if (typeof body?.amountCents !== "number") return NextResponse.json({ ok: false, error: "amount_invalid" }, { status: 400 });
  const afterPayment = body.kind === "after_payment";
  if (body.kind !== undefined && !afterPayment && body.kind !== "net30") return NextResponse.json({ ok: false, error: "kind_invalid" }, { status: 400 });
  const poNumber = purchaseOrderNumber(body.poNumber);
  if (poNumber === "invalid") return NextResponse.json({ ok: false, error: "po_number_invalid" }, { status: 400 });
  try {
    const common = {
      organizationId: o.ctx.organizationId, actorId: o.ctx.userId, email: o.ctx.email, companyName: o.ctx.email.slice(o.ctx.email.lastIndexOf("@") + 1),
      amountCents: body.amountCents, idempotencyKey,
    };
    const result = afterPayment ? await issuePrepayInvoice({ ...common, poNumber }) : await issueCreditInvoice(common);
    if (!result.ok) {
      const status = result.error === "invoice_unconfirmed" ? 502 : result.error === "invoicing_closed" ? 503 : 400;
      return NextResponse.json({ ok: false, error: result.error, reason: result.reason }, { status });
    }
    await recordAudit({
      organizationId: idFactory.organization(o.ctx.organizationId),
      actorUserId: idFactory.user(o.ctx.userId),
      actorKind: "user",
      action: afterPayment ? "billing.prepay_invoice_issued" : "billing.credit_invoice_issued",
      outcome: "success",
      entityRef: `credit_invoice:${result.invoiceId}`,
      correlationId: idFactory.correlation(`credit_invoice_${Date.now().toString(36)}`),
      source: "live",
      detail: { amountCents: result.amountCents, dueAt: result.dueAt, termsVersion: TERMS_VERSION, ...(afterPayment ? { kind: "after_payment", purchaseOrder: poNumber !== null } : {}) },
    }).catch(() => undefined);
    return NextResponse.json({ ok: true, data: result });
  } catch {
    return NextResponse.json({ ok: false, error: "credit_invoices_unavailable" }, { status: 503 });
  }
}
