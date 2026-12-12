"use client";

import type { ReactNode } from "react";
import { DocumentTextIcon } from "@heroicons/react/24/outline";
import { Navigation } from "../../components/Navigation";
import { Footer } from "../../components/Footer";
import { ReadingContents } from "@/components/marketing/ReadingContents";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="mb-8" id={id}>
      <h2 className="text-2xl font-bold mb-4">{title}</h2>
      {children}
    </section>
  );
}
const P = ({ children }: { children: ReactNode }) => <p className="text-zinc-300 leading-relaxed mb-3">{children}</p>;
const UL = ({ children }: { children: ReactNode }) => <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4 mb-3">{children}</ul>;

export default function TermsOfServicePage() {
  return (
    <div className="axiom-canvas public-reading-page min-h-screen text-white relative overflow-hidden">
      <div className="absolute -top-40 left-0 w-96 h-96 rounded-full bg-white/2.5 blur-[120px] pointer-events-none" aria-hidden />
      <Navigation />

      <main className="max-w-6xl mx-auto px-6 md:px-10 pt-32 pb-16">
        <div className="public-reading-content">
          <div className="public-reading-heading mb-12">
            <DocumentTextIcon className="h-8 w-8 text-slate-400 mb-5" />
            <h1 className="text-4xl md:text-5xl font-bold mb-4">Terms of Service</h1>
            <p className="text-lg text-zinc-400 mb-2">Last Updated: November 30, 2026</p>
            <p className="text-sm text-zinc-400">A software subscription agreement between Vision XIX Labs LLC, a Georgia limited liability company, and the organization that uses V19.</p>
          </div>

          <Section id="agreement" title="1. The agreement">
            <P>These Terms of Service (the &ldquo;Terms&rdquo;) are an agreement between Vision XIX Labs LLC (&ldquo;Vision XIX Labs,&rdquo; &ldquo;we,&rdquo; &ldquo;us&rdquo;) and the company or other organization that creates or uses a V19 workspace (the &ldquo;Customer,&rdquo; &ldquo;you&rdquo;). The person who accepts these Terms, by creating an account, accepting an invitation, checking a box at purchase or using the Services, confirms that they are authorized to bind the Customer.</P>
            <P>If the Customer has signed a separate written agreement with us for V19 or for consulting work (for example a master agreement, order form or statement of work), that agreement controls where it conflicts with these Terms. Otherwise these Terms, the pages they refer to (the plans page, the Privacy Policy and any data processing agreement we sign with you) and the prices shown at purchase are the whole agreement.</P>
          </Section>

          <Section id="services" title="2. The Services">
            <P>The &ldquo;Services&rdquo; are V19: the desktop app, the web workspace (cockpit), the V19 API and SDKs, the agent governance gateway, the Ask V19 support chat, documentation and related features we make available, as updated from time to time. Consulting work is provided only under a separate signed statement of work.</P>
            <P>We may add, change or remove features. If we remove a feature you pay for in a way that materially reduces the Services, we will tell you at least 30 days before, and you may ask for a refund of unused prepaid credit.</P>
            <P>Previews, scripted demonstrations and items labelled &ldquo;planned&rdquo; or &ldquo;preview&rdquo; describe intent, not released functionality, and are provided without any commitment. The installed release and its release notes are the authority on what is available.</P>
          </Section>

          <Section id="eligibility" title="3. Accounts and workspaces">
            <P>V19 is a business product. Each user must be at least 18 years old and use the Services on behalf of the Customer. The Services are not directed to children, and we do not knowingly collect personal information from anyone under 16; if you believe a child has given us personal information, contact us and we will delete it.</P>
            <UL>
              <li>Workspace owners and admins control who is a member, what roles they have, which identity provider is required and how long sessions last. The Customer is responsible for its members&apos; use of the Services.</li>
              <li>Keep passwords, passkeys, desktop pairings and API keys confidential. API keys are secrets: do not share them, and revoke any key that may have been exposed. Tell us promptly at support@visionxixlabs.com if you believe an account is compromised.</li>
              <li>Information you give us for the account and billing must be accurate.</li>
            </UL>
          </Section>

          <Section id="license" title="4. Your subscription">
            <P>While these Terms are in effect and your account is in good standing, we grant the Customer a non-exclusive, non-transferable, non-sublicensable right for its members to use the Services for the Customer&apos;s internal business purposes, including installing the desktop app on devices the Customer controls.</P>
            <P>The Customer will not, and will not let anyone: (a) sell, resell, rent or offer the Services to third parties as a service, except as part of the Customer&apos;s own products where no V19 interface is exposed; (b) copy, modify or reverse engineer the Services except where the law allows it despite this restriction; (c) bypass usage limits, approvals, access controls or security features; (d) use the Services to break the law, infringe others&apos; rights, send malware or attack any system; or (e) use the Services in a way that harms them or other customers. Open-source components are licensed under their own licenses.</P>
          </Section>

          <Section id="fees" title="5. Fees, credits and billing">
            <UL>
              <li><strong>Free to explore.</strong> V19 does not charge per deployment through your own runner. Your CI and cloud providers may bill you separately. Workspace permissions, approvals, and provider limits apply.</li>
              <li><strong>Prepaid AI credits.</strong> AI usage is paid from a prepaid balance. The estimated cost is shown before an AI action, a hold is placed, and you are charged only the final price, never more than the hold. Unused credit is refundable on request within 30 days of purchase. Bonus credit included with larger packs, and promotional credit such as the switch credit, has no cash value, is used before paid credit and expires 12 months after it is added; bonus credit is removed if its pack is refunded. Credit purchases may not yet be available.</li>
              <li><strong>Invoices and your own provider keys.</strong> Eligible companies may add credit billed on an invoice payable within 30 days. While an invoice is past due, AI features are paused (deployments are not), and credit from a voided or uncollectible invoice is removed. If you use your own AI provider key, your provider bills you for that usage under your agreement with them, and V19 charges a platform fee of 10% of the provider&apos;s list price from your prepaid balance, except that the first $50 of that usage (at the provider&apos;s list price) in each calendar month (UTC) carries no fee.</li>
              <li><strong>Automatic top-up.</strong> If an owner or admin switches on automatic top-up, you authorize V19 to charge the saved card for the chosen pack whenever the balance falls below the trigger you set, up to the monthly maximum you set. You can switch it off at any time; charges already made follow the refund rule above.</li>
              <li><strong>Annual commitments.</strong> An annual commitment is a one-time prepayment for 12 months. The amount paid is credit for AI and production services that does not expire while the account is active; any bonus credit expires 12 months after purchase and has no cash value. Unused paid credit from a commitment is refundable on request within 30 days of purchase, like other credit. A commitment does not oblige you to pay anything further.</li>
              <li><strong>Auditor Room.</strong> An Auditor Room is paid once by card for one audit period and does not renew. If your auditor never opens the room, an owner or admin can get the full price back, until 30 days after the room ends; the room then closes.</li>
              <li><strong>Production services.</strong> From 1 July 2027, production services above your free allowance are charged monthly from your prepaid balance at the prices published on the plans page (currently $15 per service per month above 10, and $10 above 100). Workspaces created before 1 July 2027 keep 25 services free for as long as the workspace exists. Nothing is charged for services before that date. A workspace&apos;s first qualifying Harness or Octopus import waives these charges for 6 months, counted from the import or from 1 July 2027, whichever is later.</li>
              <li><strong>Founding Supporter purchases</strong> are voluntary one-time purchases that support development. They are not tax-deductible charitable gifts and do not change product billing, AI credits or controls.</li>
              <li><strong>Your responsibility for actions.</strong> V19 proposes, records and gates actions, but you and your workspace remain responsible for the changes you approve and run in your own repositories and cloud accounts. Review proposals before approving them.</li>
              <li><strong>Agent governance gateway.</strong> External AI agents report their own actions to the gateway. It is a cooperative control point, not a sandbox, and cannot stop an agent that ignores it.</li>
              <li><strong>API keys</strong> are confidential. Do not share them, and revoke any key that may have been exposed.</li>
              <li><strong>Previews and labels.</strong> Scripted demonstrations, previews and &ldquo;planned&rdquo; items describe intent, not released functionality. The installed release and its release notes are the authority on what is available.</li>
            </UL>
            <P>Prices are those shown on the plans page or at checkout when you buy. Payments are processed by Stripe. Fees exclude taxes; the Customer pays applicable sales, use, value-added and similar taxes, excluding taxes on our income. Except for the refunds described above or required by law, fees and credit are non-refundable. We may change prices for future purchases with at least 30 days&apos; notice; a change never affects credit already bought.</P>
            <P>Invoices are due 30 days from issue. If an invoice is past due we may pause paid features as described above after notifying the workspace owner; we will not delete Customer Data because of non-payment without at least 30 days&apos; further written notice.</P>
          </Section>

          <Section id="customer-data" title="6. Customer Data and AI">
            <P>&ldquo;Customer Data&rdquo; means the data the Customer or its members put into the Services or connect to them, such as repository metadata, deployment records, approvals, audit records and prompts. The Customer owns its Customer Data. The Customer grants us the right to host, process, transmit and display Customer Data only to provide, secure and support the Services, and as the Customer instructs.</P>
            <UL>
              <li><strong>AI.</strong> AI features send the relevant prompt and context to the AI provider the workspace uses (through Vercel AI Gateway, or the Customer&apos;s own provider key). We do not use Customer Data to train AI models. The provider&apos;s own terms govern its retention; our subprocessors are listed on the Trust page. Owners can restrict providers or turn workspace AI off.</li>
              <li><strong>Usage data.</strong> We may use aggregated, de-identified information about how the Services perform and are used to operate and improve them. It will not identify the Customer or any person.</li>
              <li><strong>Export and deletion.</strong> Workspace owners can export the workspace&apos;s data at any time. After termination we keep Customer Data for 30 days so it can be exported, then delete it from active systems within a further 60 days, except records we must keep by law or for billing and security.</li>
              <li><strong>Feedback.</strong> If you send us suggestions, we may use them without obligation to you.</li>
            </UL>
          </Section>

          <Section id="customer-responsibilities" title="7. Your responsibilities">
            <UL>
              <li>V19 proposes, records and gates actions, but the Customer remains responsible for the changes it approves and runs in its own repositories, cloud accounts and systems. Review proposals before approving them.</li>
              <li>The agent governance gateway is a cooperative control point: external AI agents report their own actions to it. It is not a sandbox and cannot stop an agent that ignores it.</li>
              <li>The Customer must have the rights needed to connect the repositories, cloud accounts and tools it connects, and to give us the Customer Data it gives us.</li>
              <li>Third-party services you connect (for example GitHub, AWS, Slack, Microsoft Teams, AI providers or your CI system) are governed by your agreements with them, and they may bill you separately. We are not responsible for them.</li>
            </UL>
          </Section>

          <Section id="confidentiality" title="8. Confidentiality">
            <P>Each party may receive non-public information from the other that is marked confidential or that a reasonable person would treat as confidential, including Customer Data and our non-public product, security and pricing information (&ldquo;Confidential Information&rdquo;). The receiving party will use it only to perform under these Terms, protect it with at least reasonable care, and share it only with its employees, contractors and subprocessors who need it and are bound by similar obligations, or as the law requires (with notice where allowed). This does not cover information that is or becomes public through no fault of the receiving party, was already known to it, is independently developed, or is lawfully received from someone else.</P>
          </Section>

          <Section id="security-privacy" title="9. Security and privacy">
            <P>We maintain administrative, technical and physical safeguards designed to protect Customer Data, described on our Security and Trust pages. We process personal data as described in our Privacy Policy. Where the Customer needs one, we will sign a data processing agreement under which we act as the Customer&apos;s processor. We will notify the Customer without undue delay after becoming aware of a breach of security that leads to unauthorized access to its Customer Data.</P>
          </Section>

          <Section id="availability" title="10. Availability and support">
            <P>We work to keep the Services available and to fix problems promptly, and we publish current status at /status. We do not promise any particular uptime, response time or resolution time, and no service credits apply. We may perform maintenance, which may interrupt the Services; where practical we schedule it to limit disruption. Support is provided by email at support@visionxixlabs.com and through Ask V19.</P>
          </Section>

          <Section id="warranties" title="11. Warranties and disclaimers">
            <P>Each party warrants that it has the authority to enter into these Terms. We warrant that we will not materially reduce the security of the Services during a paid period.</P>
            <P>EXCEPT AS EXPRESSLY STATED IN THESE TERMS, THE SERVICES ARE PROVIDED &ldquo;AS IS&rdquo; AND &ldquo;AS AVAILABLE.&rdquo; TO THE EXTENT THE LAW ALLOWS, WE DISCLAIM ALL OTHER WARRANTIES, EXPRESS OR IMPLIED, INCLUDING WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT, AND ANY WARRANTY THAT THE SERVICES WILL BE UNINTERRUPTED OR ERROR-FREE, OR THAT AI OUTPUT WILL BE ACCURATE. AI OUTPUT MAY BE WRONG; REVIEW IT BEFORE RELYING ON IT.</P>
          </Section>

          <Section id="liability" title="12. Limitation of liability">
            <P>TO THE EXTENT THE LAW ALLOWS: (A) NEITHER PARTY IS LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL OR PUNITIVE DAMAGES, OR FOR LOST PROFITS, REVENUE, DATA OR GOODWILL, ARISING OUT OF OR RELATING TO THESE TERMS, EVEN IF ADVISED THEY WERE POSSIBLE; AND (B) EACH PARTY&apos;S TOTAL LIABILITY ARISING OUT OF OR RELATING TO THESE TERMS IS LIMITED TO THE AMOUNTS THE CUSTOMER PAID US UNDER THESE TERMS IN THE 12 MONTHS BEFORE THE EVENT GIVING RISE TO THE CLAIM, OR US$100 IF THAT AMOUNT IS LOWER.</P>
            <P>These limits do not apply to the Customer&apos;s obligation to pay fees, to either party&apos;s indemnification obligations, or to liability that cannot be limited by law.</P>
          </Section>

          <Section id="indemnification" title="13. Indemnification">
            <P>We will defend the Customer against any third-party claim that the Services, as we provide them, infringe that party&apos;s intellectual property rights, and pay the resulting damages and costs finally awarded or agreed in settlement. This does not apply to claims caused by Customer Data, third-party services, open-source components, or use of the Services in breach of these Terms or combined with things we did not provide. If such a claim is made or likely, we may modify the Services, get the Customer the right to keep using them, or end the affected Services and refund unused prepaid credit.</P>
            <P>The Customer will defend us against any third-party claim arising from Customer Data, the Customer&apos;s use of the Services in breach of these Terms or the law, or the changes the Customer approves and runs, and pay the resulting damages and costs finally awarded or agreed in settlement.</P>
            <P>The party seeking defense must promptly notify the other, give it control of the defense and settlement, and cooperate reasonably. A settlement may not impose obligations on the defended party without its consent.</P>
          </Section>

          <Section id="term" title="14. Term, suspension and termination">
            <UL>
              <li>These Terms apply from first use until the account is closed. The Customer may close its workspace at any time. Annual commitments run for the 12 months stated at purchase.</li>
              <li>Either party may terminate these Terms by written notice if the other materially breaches them and does not cure the breach within 30 days after notice, or immediately if the other becomes insolvent.</li>
              <li>We may suspend access immediately and without prior notice if needed to prevent harm to the Services, other customers or third parties, or if required by law; we will restore access once the cause is resolved and tell the workspace owner what happened.</li>
              <li>On termination the Customer&apos;s right to use the Services ends, and section 6 governs export and deletion. If we terminate for convenience or because of our breach, we refund unused paid credit. Sections 5 (for amounts owed), 6, 8, 11, 12, 13, 15, 16 and 17 survive.</li>
            </UL>
          </Section>

          <Section id="changes" title="15. Changes to these Terms">
            <P>We may update these Terms. We will post the updated Terms here with a new &ldquo;Last Updated&rdquo; date and, for changes that materially reduce the Customer&apos;s rights, notify workspace owners at least 30 days before they apply. Purchases are made under the version accepted at checkout. Continued use after the effective date means acceptance; if the Customer does not agree, it may close its workspace and request a refund of unused paid credit.</P>
          </Section>

          <Section id="governing-law" title="16. Governing law and disputes">
            <P>These Terms are governed by the laws of the State of Georgia, United States, without regard to its conflict-of-laws rules. The United Nations Convention on Contracts for the International Sale of Goods does not apply.</P>
            <P>Before starting a lawsuit, a party will send the other a written description of the dispute, and the parties will try in good faith to resolve it for 30 days. After that, any lawsuit arising out of or relating to these Terms must be brought exclusively in the state or federal courts located in Gwinnett County, Georgia, and each party consents to their jurisdiction and venue. Either party may seek temporary injunctive relief in any court to protect its intellectual property or Confidential Information.</P>
          </Section>

          <Section id="general" title="17. General">
            <UL>
              <li><strong>Export and sanctions.</strong> Each party will comply with U.S. and other applicable export control and sanctions laws. The Customer represents that it and its members are not on a government denied-party list or located in a comprehensively sanctioned country.</li>
              <li><strong>Assignment.</strong> Neither party may assign these Terms without the other&apos;s consent, except to an affiliate or a successor in a merger, acquisition or sale of substantially all relevant assets, with notice.</li>
              <li><strong>Subprocessors.</strong> We may use subprocessors to provide the Services and remain responsible for them; the current list is on the Trust page.</li>
              <li><strong>Force majeure.</strong> Neither party is liable for delays caused by events beyond its reasonable control, such as natural disasters, war, labor disputes, government action or failures of internet or cloud providers. This does not excuse payment obligations.</li>
              <li><strong>Notices.</strong> We send notices to the workspace owner&apos;s email address or in the Services. The Customer sends notices to support@visionxixlabs.com with &ldquo;Legal notice&rdquo; in the subject, or by mail to the address below.</li>
              <li><strong>Publicity.</strong> We will not use the Customer&apos;s name or logo in marketing without its permission.</li>
              <li><strong>Independent parties; no third-party beneficiaries.</strong> The parties are independent contractors, and these Terms create no rights for anyone else.</li>
              <li><strong>Severability and waiver.</strong> If any provision is unenforceable, it is modified to the minimum extent needed and the rest remains in effect. Not enforcing a provision is not a waiver.</li>
              <li><strong>U.S. Government users.</strong> The Services are commercial computer software and documentation, provided to government users with the same rights as all other customers.</li>
              <li><strong>Other apps.</strong> Other Vision XIX Labs apps, such as our mobile apps, may have their own terms shown where you install them.</li>
            </UL>
          </Section>

          <section className="mb-8" id="copyright">
            <h2 className="text-2xl font-bold mb-4">Copyright Complaints (DMCA)</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">We respect intellectual property rights. If you believe material stored or shared through the Services infringes your copyright, send a written notice to our designated copyright agent at <a href="mailto:support@visionxixlabs.com?subject=Copyright%20notice" className="text-zinc-300 underline underline-offset-4 hover:text-zinc-300">support@visionxixlabs.com</a> with the subject &ldquo;Copyright notice&rdquo;, or by mail to the address below, and include:</p>
            <address className="not-italic text-zinc-300 leading-relaxed mb-3 ml-4">Designated agent: Samir Ahmed, Vision XIX Labs<br />262 Quay Dr, Lawrenceville, GA 30044, United States<br />support@visionxixlabs.com<br />U.S. Copyright Office DMCA designated agent registration DMCA-1087791</address>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li>Your physical or electronic signature</li>
              <li>Identification of the copyrighted work you claim is infringed</li>
              <li>Identification of the material you claim is infringing and where it is located in the Services</li>
              <li>Your address, telephone number and email address</li>
              <li>A statement that you have a good faith belief that the use is not authorized by the copyright owner, its agent or the law</li>
              <li>A statement, under penalty of perjury, that the information in your notice is accurate and that you are the copyright owner or authorized to act on the owner&apos;s behalf</li>
            </ul>
            <p className="text-zinc-300 leading-relaxed mt-3">We will remove or disable access to material that is the subject of a valid notice, notify the person who provided it, and accept counter-notices as the law provides. We terminate, in appropriate circumstances, the accounts of repeat infringers.</p>
          </section>

          <Section id="contact" title="Contact">
            <div className="bg-white/2 border border-white/6 rounded-lg p-4">
              <p className="text-white font-semibold mb-2">Vision XIX Labs LLC</p>
              <p className="text-zinc-300 mb-1">262 Quay Dr, Lawrenceville, GA 30044, United States</p>
              <p className="text-zinc-300 mb-1">Email: <a href="mailto:support@visionxixlabs.com" className="text-zinc-300 hover:text-zinc-300">support@visionxixlabs.com</a></p>
              <p className="text-zinc-400 text-sm mt-2">For legal notices or contract questions, include &ldquo;Legal notice&rdquo; or &ldquo;Terms of Service&rdquo; in the subject line.</p>
            </div>
          </Section>
        </div>
        <ReadingContents />
      </main>
      <Footer />
    </div>
  );
}
