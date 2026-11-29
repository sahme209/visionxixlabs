import type { Metadata } from "next";
import { Callout, DocFooterNav, DocHeader, DocSection, DocFigure } from "@/components/docs/DocPrimitives";
export const metadata: Metadata = {
 title: "Usage and billing — V19 Documentation",
 description: "Read AI usage, allowances, credit records and invoices on Control → Usage & billing.",
 alternates: { canonical: "/docs/usage-billing" },
};
export default function UsageBillingDocsPage() {
 return <>
  <DocHeader kicker="Workspace · Billing" title="See what you used and what it cost."
   summary="Control → Usage & billing has three tabs: Overview, Usage and Invoices. Missing records are shown as unavailable, never estimated." />
  <DocFigure src="/docs/cockpit/usage-billing.webp" alt="The Usage & billing page in the V19 cockpit in a browser" caption="Usage & billing in the cockpit (browser), shown for a new synthetic workspace. Your workspace shows its own records and the controls your role allows." width={1600} height={1000} />
  <DocSection id="overview" kicker="01" title="Overview">
   <p>Shows your plan, the AI allowance remaining, seats, counted deployments and gateway calls, plus AI usage for the current UTC month. AI cost is settled from the gateway&apos;s generation cost; calls still awaiting settlement are counted as pending, never as free. Credits increase only from payment records verified by Stripe.</p>
   <p><strong>Automatic top-up.</strong> Owners and admins can choose <strong>Set up automatic top-up</strong>: save a card once, pick a pack, the balance that triggers a top-up and a required monthly maximum. V19 then buys that pack automatically when the balance falls below the trigger, never more than the monthly maximum, and you can switch it off at any time. If a bank asks for extra verification, V19 asks you to confirm instead of retrying.</p>
   <p><strong>Switch credit.</strong> Each month a workspace runs 5 or more production services, V19 adds $500 of AI credit at the start of the next month, up to 5 times ($2,500). It is automatic: the workspace owner&apos;s verified email must be on a company domain (not personal mail), and a company domain earns it in one workspace only. Switch credit expires 12 months after it is added and is used before paid credit.</p>
   <p><strong>Annual commitment.</strong> Companies can prepay for the year under <strong>Annual commitment</strong>: $5,000, $25,000 (plus $2,500 bonus credit) or $100,000 (plus $20,000 bonus credit). The full amount is credit for AI and production services and never expires while the account is active; bonus credit expires after 12 months. Buying a commitment means accepting the standard <a href="/terms">Terms</a> for your company with a checkbox; there is no separate contract to negotiate. The page then shows the commitment as active for 12 months.</p>
   <p><strong>Production services.</strong> Users, projects and deployments are never charged. A production service is a repository V19 deployed to a production environment in a month; the page shows this month&apos;s count, your free allowance and the list price. The first 10 are free forever, then $15 per service per month up to 100 and $10 above 100, from your prepaid balance. Charging starts on 1 July 2027, and workspaces created before then keep 25 services free for life.</p>
   <p>AI credits are prepaid, like API credits from model providers. Workspace owners and admins buy a pack under <strong>Buy AI credits</strong> ($10, $40, $150, $500, $2,000 or $10,000); each pack shows about how many input or output tokens it covers on the default model. Payment runs once through Stripe Checkout, no subscription is created, and the credit is added only after Stripe confirms the payment. Paid credits never expire. The $500, $2,000 and $10,000 packs add bonus credit (+$25, +$200 and +$1,500) that is used before paid credit and expires 12 months after payment; refunding a pack removes its remaining bonus. Each month your plan allowance is used first; purchased credits cover usage beyond it and are not refilled. When the balance cannot cover an AI action, the action is refused instead of billed later.</p>
   <p><strong>Bring your own key.</strong> A company with its own Anthropic or OpenAI contract can use it. In <strong>AI &amp; Agents</strong>, an owner or admin pastes a key under <strong>Bring your own key</strong>. V19 stores it encrypted, shows only its last four characters and never writes it to the audit log. Calls on that provider&apos;s models then run on your key, your provider bills you directly, and V19 charges 10% of the provider&apos;s list price from your prepaid balance. Your balance still has to cover a call at the normal rate before it starts. If your provider rejects the key, the call runs on V19&apos;s keys and is billed at the normal credit rate. Remove the key at any time to go back to V19 credits.</p>
   <p>Owners and admins can also set a monthly AI budget for the workspace (enterprise admins can set it for every linked workspace). AI work stops when the month&apos;s spend reaches the budget. V19 records an alert at 70%, 90% and 100% of the budget in the audit log and sends the <code>billing.threshold_crossed</code> webhook event with dimension <code>workspace_ai_budget</code>, so your chat or paging tool can tell the team before AI work pauses.</p>
   <Callout variant="info" title="When purchases are not open">If the page says credit purchases are not open yet, no charge can start. Live card payments open only when the workspace operator turns them on.</Callout>
  </DocSection>
  <DocSection id="usage" kicker="02" title="Usage records">
   <p>Every member can browse AI usage records for the last 12 months, 50 per page, filter by settled or pending, and export the current page. Times are in UTC.</p>
  </DocSection>
  <DocSection id="invoices" kicker="03" title="Invoices and payment details">
   <p>Owners and admins see invoices and can open the secure Stripe billing portal with <em>Manage billing</em> when billing is enabled for the workspace. Other members see who manages billing instead.</p>
  </DocSection>
  <DocFooterNav prev={{href:"/docs/governance-approvals",label:"Governance approvals"}} next={{href:"/docs/settings",label:"Settings and sessions"}} />
 </>;
}
