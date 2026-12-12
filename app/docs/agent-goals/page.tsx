import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { Callout, DocFooterNav, DocGlance, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Agent goals and sandbox runs — V19 Documentation",
 description: "Let the V19 Agent keep working toward a goal after you leave, and run tests, type checks and builds on its own branches in a locked-down sandbox.",
 alternates: { canonical: "/docs/agent-goals" },
};

const M = "/docs/whats-new/2026-12-07";
const a = "underline underline-offset-2";

export default function AgentGoalsDocsPage() {
 return <>
  <DocHeader kicker="AI agents" title="Agent goals: it keeps working after you leave"
   summary="Ask the Agent to keep going until something is done, for example &quot;get the failing tests on this branch green and open a pull request&quot;. It works in short legs in the background, checks its own work in a sandbox, and emails you when it is done or needs you." />
  <DocGlance items={[
   { label: "Where", text: "Start a goal in a Build mode chat. Follow it in the desktop app, Agent → Details → Goals, or type /goals." },
   { label: "Who", text: "Anyone whose role may write to repositories, once an owner or admin switches background goals on." },
   { label: "Never", text: "A goal never merges or deploys. CI/CD file changes wait for your approval in the goal's chat." },
   { label: "Cost", text: "Each leg is an ordinary Agent request and uses AI credits, or your own key. Admins can pick a cheaper approved model." },
  ]} />
  <Callout variant="warning" title="New, and only run in tests so far">Background goals and sandbox runs have passed V19&apos;s tests but have not yet been seen finishing real work for a customer. Read the evidence on the pull request before you merge.</Callout>

  <div className="my-6 grid items-start gap-6 md:grid-cols-[1fr_260px]">
   <div className="space-y-4 text-zinc-300">
    <p>Each goal row shows its status (Working, Needs you, Says it is done, Stopped, Ran out of time, Failed), how many legs have run, the time left, its to-do list and the last thing the Agent said. One quiet line shows what it has used so far: model calls and tokens, not a price.</p>
    <p>When a goal waits for you, write an answer and press <strong>Keep going</strong>. Only the person who started a goal can set it going again; they, or an owner or admin, can stop it. &quot;Says it is done&quot; is the Agent&apos;s own claim.</p>
   </div>
   <figure>
    <Image src={`${M}/goals.webp`} width={590} height={1708} sizes="260px" className="h-auto w-full rounded-lg border border-white/10" alt="Goals panel in the Agent's Details: one goal working with 2 of 4 steps done and its usage line, one goal that needs you with an answer box and Keep going" />
    <figcaption className="mt-2 text-xs text-zinc-400">Agent → Details → Goals. Sample data.</figcaption>
   </figure>
  </div>

  <DocSection id="switch-on" kicker="01" title="Switch it on">
   <ol className="list-decimal space-y-1 pl-5">
    <li>An owner or admin turns on <strong>Let the Agent keep working in the background</strong> in the cockpit, AI agents, Agent identity. It is off by default. Beside it, <strong>Model for background work</strong> picks a faster, cheaper model from the ones already approved under Models.</li>
    <li>Build mode is on for the workspace, and the chat is in Build mode when the goal starts.</li>
    <li>Your role may write to repositories.</li>
   </ol>
   <p>All of this is checked again before every leg. If something is no longer true, the goal waits for you and you get an email saying why.</p>
  </DocSection>

  <DocSection id="how" kicker="02" title="How a goal runs">
   <p>A goal has a title, what done means, an optional repository and a time limit (2 hours by default, 8 at most). It runs in legs of up to 6 steps, about every 5 minutes, as you, in its own conversation. Between legs it keeps its to-do list and a hand-off note. Each leg ends with done (you get an email with the evidence), blocked (it waits for you) or continue.</p>
   <p>Limits: one open goal per person and three per workspace, at most 40 legs, and three failed legs in a row end it. Out of AI credits makes it wait instead of retrying. Every tool call and write is in the Agent&apos;s history and the <Link href="/docs/audit-logs" className={a}>audit log</Link>, marked as background work.</p>
  </DocSection>

  <DocSection id="sandbox" kicker="03" title="Sandbox runs: tests on its own branches">
   <p>The Agent can run up to 8 commands (install, tests, type check, lint, build) on one of its own <code>v19/</code> branches, in the same locked-down container <Link href="/docs/runners" className={a}>V19 Runner</Link> uses for test jobs, on a server your workspace owns. It reads the result and the end of the log, fixes what failed and runs again.</p>
   <ul className="list-disc space-y-1 pl-5">
    <li>Switch it on twice: the tools for the Agent (cockpit, AI agents, &quot;Let the Agent run commands&quot;) and the server (cockpit, Runners, &quot;Allow Agent runs&quot;). Both are off by default.</li>
    <li>It gets no secrets, no GitHub token and no deploy credentials. Test jobs always go first.</li>
    <li>A sandbox run is not your repository&apos;s tests. It never posts a commit status and never feeds the merge check.</li>
    <li>Limits: 15 minutes per run by default (30 at most), 2 at once per person, 40 a day per workspace. Cockpit → Runners → Agent runs lists them with Cancel.</li>
   </ul>
  </DocSection>
  <DocSection id="ai-agents-page" kicker="04" title="The AI agents page in the cockpit">
   <p>Owners and admins set the Agent up in the cockpit under <a href="/control/ai-agents">AI agents</a>:</p>
   <ul className="list-disc space-y-1 pl-5">
    <li><strong>Agent identity</strong>: switch the Agent on, Build mode (its own v19/ branches and pull requests without an approval each time; merges, deploys, CI/CD files and production always need one), background goals and the model for background work.</li>
    <li><strong>Approved model routing</strong>: which models people can pick in the Agent and the default. Use is paid from workspace credits, or from your own key under <strong>Bring your own key</strong>.</li>
    <li><strong>Organization spending limit</strong>: the most one Agent run may cost, alongside prepaid credits.</li>
    <li><strong>How much the Agent does on its own</strong>: from observe and recommend up to running authorized workflows. Approvals and environment rules always apply.</li>
    <li><strong>Tool access</strong>: which tools the Agent may use. Write tools need an approval, except Build mode work on its own branches.</li>
   </ul>
   <p>What the Agent did is in the audit log (cockpit Audit &amp; security) and, for each chat, in the desktop Agent&apos;s Details panel.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}
