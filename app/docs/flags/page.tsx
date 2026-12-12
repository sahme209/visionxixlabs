import type { Metadata } from "next";
import Link from "next/link";
import { Callout, CodeBlock, DocFigure, DocFooterNav, DocGlance, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "V19 Flags — V19 Documentation",
 description: "Feature flags where turning a flag on in production is a governed change: approvals, freezes, staged rollout and an automatic turn-back when V19 Watch sees it failing.",
 alternates: { canonical: "/docs/flags" },
};

const M = "/docs/whats-new/2026-12-07";
const a = "underline underline-offset-2";

export default function FlagsDocsPage() {
 return <>
  <DocHeader kicker="Ship changes" title="V19 Flags: a flag flip is a production change"
   summary="Turning a flag on in production changes what customers see, the same as a deploy. In V19 Flags it goes through the same gates: approvals, freezes, change windows and a staged rollout. If V19 Watch sees the service failing, the flag turns itself back off." />
  <DocGlance items={[
   { label: "Where", text: <>Create flags in the cockpit under Flags. Turn them on or off in the desktop app, Changes → Flags.</> },
   { label: "Who", text: "Owners, admins and operators, or an API key with flags:flip. A production change waits for someone other than the requester." },
   { label: "Never", text: "A freeze or a closed change window holds the next step. Turning a flag off is never held by a freeze." },
   { label: "Cost", text: "Included. Apps read flags through OpenFeature." },
  ]} />
  <Callout variant="info" title="Beside LaunchDarkly and Unleash">Those integrations stay the default. V19 Flags is for teams that want flags and governance in one place.</Callout>
  <DocFigure src={`${M}/flags.webp`} width={1600} height={1068} alt="Desktop Changes, Flags tab: New checkout flow rolling out at 10% in Production with the next step in 9 minutes, Instant card freeze turned back by V19 Watch, FX rate cache waiting for approval" caption="Changes → Flags in the desktop app. One flag is rolling out in steps, one was turned back by V19 Watch, one waits for approval. Sample data." />

  <DocSection id="change" kicker="01" title="Turn a flag on, in steps">
   <p>Choose the environment, on or off, and the rollout steps, for example 10%, then 50%, then 100%, 15 minutes apart. Add a reason and, if you like, a start time. Each step is a governed change for that flag, with its share as the blast radius, so every gate that applies to a deployment applies here. In production the first step is at most 10% and each step bakes for 15 minutes unless the environment&apos;s rules say otherwise.</p>
   <p>One approval covers every step of the plan it was given for. Later steps still check freezes and change windows; if one is closed, the step waits and does not fail. <strong>Stop</strong> ends a rollout where it is.</p>
  </DocSection>

  <DocSection id="revert" kicker="02" title="Turned back when the service fails">
   <p>Leave <strong>automatic revert</strong> on and V19 watches the change while it rolls out and for an hour after the last step. If a <Link href="/docs/watch" className={a}>V19 Watch</Link> service in that environment turns <strong>Failing</strong> because of it, the flag goes back to what it served before, the change is halted so it can&apos;t widen again, and the reason names who decided, for example &quot;V19 Watch: Card API: 2 checks have failed the last two runs.&quot;</p>
   <p>It only blames the flag when that is fair: a deploy that went out after the flag change is Watch&apos;s to judge, a service that was already failing is skipped, and Degraded or &quot;not enough data yet&quot; never reverts. Your own monitoring can send the same signal to <code>POST /api/v1/flags/signals</code>.</p>
  </DocSection>

  <DocSection id="read" kicker="03" title="Read flags from your app">
   <p>V19 serves flags over OpenFeature&apos;s OFREP. Use an <Link href="/docs/api-keys" className={a}>API key</Link> with <code>flags:read</code> and name the environment in a header. In TypeScript, <code>V19FlagsProvider</code> in the SDK fits the OpenFeature server provider; other languages use their OpenFeature OFREP provider.</p>
   <CodeBlock language="bash">{`curl -X POST https://visionxixlabs.com/ofrep/v1/evaluate/flags/new-checkout-flow \\
  -H "Authorization: Bearer $V19_FLAGS_KEY" \\
  -H "X-V19-Environment: production" \\
  -d '{"context":{"targetingKey":"customer-1042"}}'`}</CodeBlock>
   <p>A partial rollout needs a <code>targetingKey</code>; without one V19 answers <code>TARGETING_KEY_MISSING</code> and your app uses its code default. Widening from 10% to 50% keeps the first 10%.</p>
  </DocSection>

  <DocSection id="audience" kicker="04" title="Choose who gets it">
   <p>When you turn a flag on, open <strong>Who gets it</strong>. <strong>Never for</strong> lists keys that always get the off variant. <strong>Always for</strong> lists keys that get it at any step, even 10%. <strong>Only where</strong> limits everyone else to contexts whose attribute matches, for example <code>plan</code> is one of <code>enterprise</code>; the rollout percentage then decides among them. Never wins over Always.</p>
   <p>The audience is part of the change, so it is approved, audited and turned back with it. To change who gets a flag that is already on, press <strong>Who gets it…</strong>: that is a new governed change. Answers decided by the audience come back with reason <code>TARGETING_MATCH</code>.</p>
  </DocSection>

  <DocSection id="limits" kicker="05" title="Limits in this version">
   <p>The cockpit creates on/off flags; string and number flags are created through the API. Audiences are key lists and up to five attribute rules; there are no reusable segments yet.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}
