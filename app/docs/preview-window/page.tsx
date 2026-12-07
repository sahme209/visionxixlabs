import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocGlance, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Preview window — V19 Documentation",
 description: "Look at a release, a pull request or an agent's change running before you decide, see whether the address serves the commit under review, and keep the look as evidence.",
 alternates: { canonical: "/docs/preview-window" },
};

const M = "/docs/whats-new/2026-12-07";
const a = "underline underline-offset-2";

export default function PreviewWindowDocsPage() {
 return <>
  <DocHeader kicker="Ship changes" title="Preview window: look at it running before you approve"
   summary="See it running opens your own staging or preview address in a separate V19 window, says whether it is serving the commit you are asked to approve, and records the look on the approval. After a bad release, &quot;did anyone look at this first?&quot; has an answer." />
  <DocGlance items={[
   { label: "Where", text: "Desktop app: on a waiting deploy or merge approval, a pull request, or an agent's request. Set it up in the cockpit, Governance → Preview window." },
   { label: "Who", text: "Anyone deciding or reviewing. Owners and admins choose the addresses and whether pictures are kept." },
   { label: "Never", text: "Looking never approves, and an approval never requires a look. The window opens nothing but your registered addresses." },
   { label: "Cost", text: "Included." },
  ]} />
  <DocFigure src={`${M}/preview.webp`} width={1600} height={1068} alt="Desktop Deployments, Approvals: approving Checkout fix v2.14.1 shows Priya Shah's recorded look at the staging address, serving this commit, and a See it running button" caption="Approving a deploy. Priya&apos;s earlier look is already on the approval: which address, how long, how many pages, and that it was serving this commit. Sample data." />

  <DocSection id="look" kicker="01" title="Look before you decide">
   <p>In the desktop app, open <strong>Deployments → Approvals</strong> and press <strong>Approve…</strong> on a waiting request. <strong>See it running</strong> offers the addresses of that change&apos;s repository, the ones serving the commit first. Before the window opens, V19 says whether the address serves the commit under review, a different commit, or a build V19 can&apos;t know (an address V19 Hosting doesn&apos;t deploy).</p>
   <p>The same button is on a pull request (<strong>Repositories → Pull requests</strong>, beside the merge check) and on an agent&apos;s request that names one of your environments. For agent requests approved in the last 24 hours, <strong>Agent changes to check</strong> lists them with who looked and when: before the decision, after approval, or after the agent reported its result.</p>
  </DocSection>

  <DocSection id="recorded" kicker="02" title="What is recorded">
   <p>When you press <strong>Done looking</strong>, the look is stored on the approval, pull request or request: who, which address, how long, the pages by path only, the commit that was live, and anything the window refused. If your workspace chose <strong>Keep pictures</strong> (off by default), a picture of each different page is kept too, up to 6 per visit, and you are told before the window opens.</p>
   <p>Looks on a commit, and their pictures, go into that commit&apos;s release evidence pack (see <Link href="/docs/audit-logs" className={a}>Audit evidence</Link>). A commit nobody looked at is not a gap. A look that saw a different commit is listed as one, because that evidence is weaker than it seems.</p>
  </DocSection>

  <DocSection id="addresses" kicker="03" title="Which addresses it opens">
   <p>Only addresses your workspace registered: <Link href="/docs/hosting" className={a}>V19 Hosting</Link> apps and pull request previews, <Link href="/docs/watch" className={a}>V19 Watch</Link> checks, and up to 25 hosts an owner or admin adds in the cockpit. Each must be https on the standard port with a plain DNS name. Links elsewhere, new windows, pop-ups and downloads are refused and counted on the visit. Nothing is kept between visits, so sign in to your staging site each time.</p>
  </DocSection>

  <Callout variant="warning" title="Honest limits">Build match needs V19 Hosting; for other addresses V19 says it doesn&apos;t know. A look at an agent&apos;s request records that someone opened that environment, not that the page was produced by the agent&apos;s change. Pictures were checked end to end on Linux; on macOS and Windows they compile and pass CI and were first used on real machines with this release.</Callout>
  <DocFooterNav />
 </>;
}
