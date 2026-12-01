import type {Metadata} from 'next';
import {Callout,DocFooterNav,DocHeader,DocSection, DocFigure } from '@/components/docs/DocPrimitives';
import {DataBoundaryDiagram} from '@/components/docs/DataBoundaryDiagram';
export const metadata:Metadata={title:'Offline AI — V19 Documentation',description:'Customer-hosted model boundaries, operator token budgets and offline operation limits.',alternates:{canonical:'/docs/offline-ai'}};
export default function OfflineAIGuide(){return <>
 <DocHeader kicker="Agents · Offline AI" title="Keep model calls inside your private environment." summary="Offline customer-hosted AI uses an operator-configured model and a workspace token budget. It is a separate path, with no automatic cloud fallback." />
 <Callout variant="warning" title="Preview, not yet available">This guide describes offline AI as it is being built. It is not yet available for production use: setup, model testing and fully disconnected installations are still in progress. Don&apos;t enable it on a live installation based on this guide.</Callout>
 <DocFigure src="/docs/cockpit/ai-agents.webp" alt="The AI and Agents page in the V19 cockpit" caption="AI & Agents in the cockpit, shown for a new sample workspace." width={1600} height={1000} />
 <DataBoundaryDiagram />
 <DocSection id="operations" kicker="01" title="Offline AI operations and cloud fallback">
  <p>The v1 model path supports structured Agent decisions through the OpenAI-compatible chat-completions APIs of vLLM, Ollama and LM Studio. V19 does not bundle, install or run a model server. Native server-specific APIs are outside v1.</p>
  <ul><li><strong>Agent decisions:</strong> locally implemented with current membership and policy checks, token reservation, one dispatch and recorded outcomes. It still needs testing against a real model server.</li><li><strong>Bot AI, generic cloud text/coding calls and image generation:</strong> unavailable offline in this v1 path. Older local adapters cannot skip the token budget check.</li><li><strong>Cloud fallback and Gateway discovery:</strong> refused offline. Online installations cannot select customer-hosted models.</li><li><strong>Tools and deployments:</strong> retain their own connections, permissions and approval gates. The offline AI setting does not make external tools local or certify that the entire application has no external network traffic.</li></ul>
 </DocSection>
 <DocSection id="budgets" kicker="02" title="Offline customer-hosted models and operator token budgets">
  <p>The deployment operator sets each workspace&apos;s token cap and explicit start/end window. There is no automatic token allowance; a missing, unreadable, expired or not-yet-started budget blocks calls. A workspace role named Operator cannot edit the installation&apos;s cap.</p>
  <p>Before dispatch, V19 reserves the full accepted input limit plus output limit, not a guess based on text bytes. Concurrent requests share the durable workspace ledger. Verified usage settles the reservation. Pending, uncertain and overrun liabilities survive configuration and budget-window changes; changing a window does not erase them.</p>
  <p>Usage is marked <code>customer_hosted_unpriced</code>, not a zero-dollar Gateway bill. Hardware, model licensing and operation can still cost money. If a server misreports usage or violates its accepted limits, V19 records the failure or larger liability; this is not evidence of an inviolable token cap.</p>
 </DocSection>
 <DocSection id="operator" kicker="03" title="What the deployment operator prepares">
  <p>The operator supplies <code>AXIOM_LOCAL_MODEL_CONFIG</code>: installation/revision, exact private server URL and host allowlist, approved model IDs, input/output bounds, input byte bound and explicit per-workspace budget windows. These are installation settings, never model output or workspace form fields. <code>AXIOM_OFFLINE_MODE=true</code> selects offline AI; malformed mode settings refuse instead of silently choosing online.</p>
  <p>Separate protected approval records bind the exact configuration and model to real isolated-test evidence, operator review, enforced input/output limits, verified usage and expiry. A hash or a JSON flag alone does not prove server behavior. Source tests use simulated records; no live eligible record is created automatically.</p>
  <p>The current protected-file reader has a conservative macOS root-owned, non-writable, no-ACL path profile. Other setups aren&apos;t supported yet and are refused. Don&apos;t loosen file ownership or permissions to make setup pass. Offline sign-in, licensing and enterprise custody are separate on-prem requirements.</p>
 </DocSection>
 <DocSection id="select" kicker="04" title="Choose an accepted local model">
  <p>Once an installation has been separately tested and approved, an authorized workspace owner or admin can use <a href="/control/ai-agents">AI &amp; Agents → Configuration → Customer-hosted model</a>. Choose an explicitly listed model, then <em>Save model policy</em>. No model is selected automatically. The server rechecks the current accepted model and Governance policy; an enrolled workspace cannot widen AI reach.</p>
  <p>Desktop Settings → Models offers the same accepted models. Enabling one local model replaces local selection without adding a cloud fallback. The Agent composer sends the exact selected model preference; a changed workspace policy is rechecked by the server. Endpoint and cap changes stay with the deployment operator.</p>
  <p><em>Offline · setup required</em> means no accepted model can currently be offered. Ask the deployment operator to inspect the budget, configuration and approval expiry. <em>Disable workspace AI</em> remains available to authorized administrators even if no accepted model is listed.</p>
 </DocSection>
 <DocSection id="network" kicker="05" title="Private transport and data boundaries">
  <p>Prompts and schema text are redacted and size-limited before use. Host resolution must produce only allowed private addresses; HTTP is restricted to actual loopback, and HTTPS retains hostname/certificate verification. V19 pins the selected address, checks the actual peer and rechecks that the call is still allowed before sending the prompt.</p>
  <p>Each request has a deadline and can be cancelled. Redirects, public or mixed DNS answers, unexpected models, tool-call responses, missing usage and oversized or malformed responses refuse. No automatic retry or alternate model is used. Your own model-server logging, retention and infrastructure security still need review.</p>
 </DocSection>
 <DocSection id="recovery" kicker="06" title="Inspect outcomes before recovery">
  <p>Token transitions and a content-free audit record identify the configured model, usage and outcome. Prompt content is not an accounting field. A response lost after dispatch remains uncertain and retains its allowance; a timeout is not proof that nothing happened.</p>
  <p>Do not repeatedly resend to clear an unknown result or edit a ledger row. Preserve the original history and have the deployment operator inspect server evidence and current policy. Live recovery, independently required approvals and production changes keep their separate review requirements.</p>
 </DocSection>
 <DocFooterNav prev={{href:'/docs/agent-gateway',label:'Agent gateway'}} next={{href:'/docs/governance-approvals',label:'Governance approvals'}} />
 </>}
