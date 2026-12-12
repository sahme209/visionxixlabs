import type { Metadata } from "next";
import { Callout, DocFooterNav, DocHeader, DocSection, DocFigure } from "@/components/docs/DocPrimitives";
export const metadata: Metadata = {
 title: "Ask V19 — V19 Documentation",
 description: "How the Ask V19 support chat answers, what it can see, and what it can do for you.",
 alternates: { canonical: "/docs/ask-v19" },
};
export default function AskAxiomDocsPage() {
 return <>
  <DocHeader kicker="Support" title="Ask V19."
   summary="The support chat answers from V19's public docs with sources, and can help with your own workspace when you are signed in." />
  <Callout variant="warning" title="Never share secrets">Do not paste passwords, API keys or tokens into the chat. Messages that look like secrets are refused and removed from the chat history in your browser. If you shared a real secret, rotate it.</Callout>
  <DocFigure src="/docs/website-ask-v19.webp" alt="The Ask V19 assistant open on a documentation page" caption="Ask V19 answers from public documentation with sources. It does not see your workspace, and you should never share passwords or keys." width={1600} height={1000} />
  <DocSection id="answers" kicker="01" title="Answers from the docs">
   <p>Answers come from the public FAQ, documentation and reviewed product facts, and always list their sources. No AI model is used for these answers. When Ask V19 is not confident, it shows the closest guides and offers to open a support request for you to review.</p>
   <p>Follow a source link to open the guide or page. The chat closes and keyboard focus moves to the cited section or to the page heading. Open Ask V19 again to return to the conversation.</p>
   <p>Try a plain question such as <em>How do I set up GCP?</em> or <em>How do I block a GitHub Actions deploy until someone approves?</em> The GCP answer explains preview availability; it does not enable a live connection. CI guidance explains a cooperative workflow check, not an approval, deployment or change to GitHub or AWS permissions.</p>
  </DocSection>
  <DocSection id="ai" kicker="02" title="Fuller AI answers">
   <p>Signed-in members of a workspace with AI turned on can choose <strong>Get a fuller AI answer</strong>. It uses prepaid AI credits and the same governed AI path as the Agent. The model sees only the retrieved public passages and must cite them; otherwise the docs answer is kept.</p>
  </DocSection>
  <DocSection id="workspace" kicker="03" title="Help with your workspace">
   <p>When you are signed in, Ask V19 can tell you what is waiting for approval, which agent requests are pending, which connections are active, when the audit log was last sealed and what happened recently. Every answer is read-only and comes from your current workspace only.</p>
   <p>Say <em>something is broken</em> or <em>run a health check</em> for a saved-state diagnostic with links to fix each finding. It does not test providers live.</p>
  </DocSection>
  <DocSection id="actions" kicker="04" title="What it can do for you">
   <p>Choose <strong>Review a support request</strong> to carry the question to the contact form in the same tab. Review and edit it before you send. The question stays out of the page address, and opening the form does not submit a request. Ask V19 can also record an access request for a workspace admin to review in Members. Keep the reference to help an admin locate the request. Roles and approvals remain separate decisions.</p>
   <p>It can also run three fixed actions, governed like any other agent: <em>seal the audit log</em> (owners and admins), <em>verify the audit log</em> (any member) and <em>list API keys expiring soon</em> (owners and admins; it shows names, prefixes and dates, never secrets). Each shows exactly what it will do and runs only after you confirm that action. The server checks your role again, and every run is recorded in the audit log under your name. Sealing adds a record and never edits or deletes events; the other two are read-only.</p>
  </DocSection>
  <DocSection id="dictation" kicker="05" title="Speak instead of type">
   <p>Choose the microphone next to the question box to dictate. Each finished phrase is added to the box for you to review; nothing is sent until you send it. Choose the microphone again to stop. The same button is in the desktop Agent request box.</p>
   <p>The button appears only where your browser or system offers speech recognition. Your browser may send audio to its own speech service. If the button is missing or reports a problem, use your system dictation instead: press Fn twice on a Mac, or Windows key + H on Windows.</p>
   <p>In the desktop Agent, words appear in the box while you speak and settle at the end of each phrase; saying &quot;new line&quot; or &quot;new paragraph&quot; starts one. Typing, sending or pressing Esc stops dictation, and it switches itself off after a minute with no speech or when you leave the window. While the microphone is open, &quot;Mic on&quot; shows beside the button. Where your system has no speech service, the Agent records in short pieces at each pause and adds each piece&apos;s text in order. Each piece is one AI call on your workspace&apos;s AI credits, under its AI policy, and the audio isn&apos;t stored.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}
