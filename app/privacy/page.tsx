"use client";

import { ShieldCheckIcon } from "@heroicons/react/24/outline";
import { Navigation } from "../../components/Navigation";
import { Footer } from "../../components/Footer";

import { ReadingContents } from "@/components/marketing/ReadingContents";
export default function PrivacyPolicyPage() {
  return (
    <div className="axiom-canvas public-reading-page min-h-screen text-white relative overflow-hidden">
      <Navigation />

      <main className="max-w-6xl mx-auto px-6 md:px-10 pt-32 pb-16">
        <div className="public-reading-content">
          {/* Header */}
          <div className="public-reading-heading mb-12">
            <ShieldCheckIcon className="h-8 w-8 text-slate-400 mb-5" />
            <h1 className="text-4xl md:text-5xl font-bold mb-4">
              Privacy Policy
            </h1>
            <p className="text-lg text-zinc-400 mb-2">
              Last Updated: December 7, 2026
            </p>
            <p className="text-sm text-zinc-400">
              Covers V19 and the Vision XIX Labs website. Organizations that need one can sign our data processing agreement.
            </p>
          </div>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Introduction</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">Vision XIX Labs LLC (&ldquo;we,&rdquo; &ldquo;our,&rdquo; or &ldquo;us&rdquo;), a Georgia limited liability company in the United States, makes V19: a desktop app, a web workspace and a hosted service that let organizations review, approve and record changes before they reach production. This Privacy Policy explains what personal information we collect when you use V19 or our website, how we use it, who we share it with and the choices you have.</p>
            <p className="text-zinc-300 leading-relaxed mb-3">The organization that uses V19 (the &ldquo;Customer&rdquo;) owns its workspace data under our <a href="/terms" className="text-zinc-300 underline underline-offset-2 hover:text-zinc-300">Terms of Service</a>. For that data we act on the Customer&rsquo;s instructions, as its processor; where a Customer needs one, we sign a <a href="/trust/dpa" className="text-zinc-300 underline underline-offset-2 hover:text-zinc-300">data processing agreement</a>. For our own website, accounts, billing and support we decide how data is used, as the controller. Security details and the current list of the service providers we use are on our <a href="/trust" className="text-zinc-300 underline underline-offset-2 hover:text-zinc-300">Trust Center</a>.</p>
            <p className="text-zinc-300 leading-relaxed mb-3">Our older mobile apps, VisaNova and RecallEase, are covered in their own section near the end of this policy.</p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Information We Collect</h2>
            <h3 className="text-xl font-semibold mb-3 text-zinc-200">V19 (desktop app, web workspace and service)</h3>
            <p className="text-zinc-300 leading-relaxed mb-3">When you use V19, we may process:</p>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li>Account and workspace data: name, email, workspace membership and role, and sign-in and desktop-session records</li>
              <li>Connection metadata for the providers you connect (for example GitHub, AWS, Airflow, Control-M, Databricks, Kubernetes, Prefect, Dagster or Argo Workflows). Provider credentials are stored encrypted and bound to your workspace; they are never shown back to the browser or desktop</li>
              <li>Operational records you create: proposals, approvals, deployment and run status, agent gateway requests and outcomes, and audit events</li>
              <li>AI requests you explicitly make in a workspace that has AI turned on: the context you send, the model used, token counts and cost. Context is sent to the selected AI provider only for that request</li>
              <li>Prepaid AI credit balances, holds and debits, and payment confirmations from our payment processor (we do not store card numbers)</li>
              <li>API keys: only a hash and a short prefix are stored; the full key is shown once when created</li>
              <li>Desktop crash reports, only if you turn on &ldquo;Send crash reports&rdquo; in the desktop app (it is off by default): the error message and stack trace, app version, operating system and the name of the screen that was open. Emails, links, file paths, IDs, quoted text and credentials are removed on your device and again on our server, and no sign-in, account or workspace is attached. Reports go to our own service, not a third-party crash vendor, and are deleted after 90 days</li>
              <li>Offline copies in the desktop app: to keep working without a connection, the desktop app saves recent answers it read (for example your deployment and ticket lists) on your device for up to three days. They stay on your device, belong to the signed-in account and are erased when you sign out. Sign-in, key, pairing and billing answers are never saved</li>
              <li>Questions asked of the Ask V19 support chat on our website. Answers come from our public documentation; messages that look like secrets are refused and not stored</li>
            </ul>
            <p className="text-zinc-300 leading-relaxed mt-3">We do not sell this data or use it for advertising. We make no guarantee about an AI provider&rsquo;s own retention or model-training practices; check the selected provider&rsquo;s policy before sharing context.</p>
            <h3 className="text-xl font-semibold mb-3 text-zinc-200">Sign-in</h3>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li>Your email address and, if you use a password, a salted hash of it (never the password itself)</li>
              <li>If you sign in with Google, GitHub or your company&rsquo;s identity provider: the verified email, name and account identifier that provider shares with us</li>
              <li>Two-step sign-in settings; recovery codes are stored only as hashes</li>
            </ul>
            <h3 className="text-xl font-semibold mb-3 text-zinc-200">Paid add-ons that run on our cloud</h3>
            <p className="text-zinc-300 leading-relaxed mb-3">If your workspace buys an add-on that runs on infrastructure we rent, such as V19-run hosting servers or the sealed seven-year audit archive, the servers or archive copies are held in our Amazon Web Services account in the United States for the period you paid for. The sealed archive is locked so that nobody, including us, can change or delete it before its retention date.</p>
            <h3 className="text-xl font-semibold mb-3 text-zinc-200">Connecting an AWS account for read-only checks</h3>
            <p className="text-zinc-300 leading-relaxed mb-3">If you connect an AWS account so V19 can read what runs there, we use the following approach:</p>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li><strong>Cross-Account AssumeRole:</strong> You create an IAM role in your account that trusts our broker account. We assume this role using AWS STS with a unique External ID to prevent confused-deputy attacks.</li>
              <li><strong>Read-Only Permissions:</strong> The IAM role is scoped to three permissions: <code className="bg-white/6 px-1 rounded-sm text-xs">ec2:Describe*</code>, <code className="bg-white/6 px-1 rounded-sm text-xs">s3:ListAllMyBuckets</code>, and <code className="bg-white/6 px-1 rounded-sm text-xs">sts:GetCallerIdentity</code>. With this role we cannot modify, delete, or write to any resource in your account. V19 deployments do not use it: they run in your own GitHub Actions workflow with the OIDC role you configure, and V19 never receives those credentials.</li>
              <li><strong>Temporary Credentials Only:</strong> STS session tokens are valid for 15 minutes and are used in-memory only. We do not store AWS access keys, secret keys, or session tokens.</li>
              <li><strong>Encrypted Connector Storage:</strong> Your IAM Role ARN and External ID are encrypted at rest using AES-256-GCM. These are deleted immediately when you disconnect.</li>
              <li><strong>Scan Results:</strong> We store aggregate data only — instance counts, bucket counts, region lists, and generated insights. No raw AWS API responses or resource-level details are persisted.</li>
              <li><strong>Scan History:</strong> Up to 5 previous scan snapshots are retained for trend comparison. Older snapshots are automatically dropped.</li>
            </ul>
            <p className="text-zinc-300 leading-relaxed mb-3"><strong>Revocation:</strong> You can revoke our access at any time by deleting the IAM role from your AWS console. For full technical details, see our <a href="/security" className="text-zinc-300 underline underline-offset-2 hover:text-zinc-300">Security page</a>.</p>
            <h3 className="text-xl font-semibold mb-3 text-zinc-200">Support</h3>
            <p className="text-zinc-300 leading-relaxed mb-3">V19 Support answers our contact form, support email and in-app chat. It is an AI assistant and says so in every reply. To help you, it reads your message and may look up your own account, sign-in, plan and payment status. Conversations are kept with your account so follow-ups make sense; requests it cannot handle, and anything about privacy, legal or security, go to a person at Vision XIX Labs.</p>
            <h3 className="text-xl font-semibold mb-3 text-zinc-200">Website and contact forms</h3>
            <p className="text-zinc-300 leading-relaxed mb-3">When you visit our website or submit a form, we may collect:</p>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li><strong>Contact Information:</strong> Name, email address, company name, phone number (if provided)</li>
              <li><strong>Inquiry Data:</strong> What you tell us about your company and what you need</li>
              <li><strong>Technical Data:</strong> IP address, browser type, device information, pages visited, referral sources</li>
              <li><strong>Cookies and Measurement:</strong> Essential cookies support account and desktop-pairing flows. Optional, privacy-conscious site measurement loads only after consent. With that consent, one first-party cookie remembers for up to 90 days how you first reached our site (campaign tags, a referral code or the referring site's name, never its full address); if you create an account we record that channel so we know which channels bring customers. Choosing essential only removes it. You can change your choice at any time with "Privacy choices" at the foot of any page. If you accept an invite from another V19 team, one essential cookie keeps that invite code for up to 30 days so your new account can be linked to the team that invited you, for the referral reward. We do not use third-party advertising cookies.</li>
            </ul>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Legal Basis for Processing (GDPR/CCPA)</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">We process personal data based on the following legal bases:</p>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li><strong>Contract Performance:</strong> To provide V19 to the Customer under our Terms of Service and any agreement we sign with it</li>
              <li><strong>Legitimate Interests:</strong> To provide, maintain, and improve our Services, ensure security, and prevent fraud</li>
              <li><strong>Consent:</strong> Where you have provided explicit consent (e.g., optional site measurement, marketing communications)</li>
              <li><strong>Legal Obligations:</strong> To comply with applicable laws, regulations, and legal processes</li>
            </ul>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">How We Use Your Information</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">We use the information we collect to:</p>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li>Provide, secure and support V19, including sign-in, approvals, deployments and audit records</li>
              <li>Answer support requests</li>
              <li>Bill for paid plans, credits and add-ons, and send receipts and billing notices</li>
              <li>Send service emails, such as approval requests, status incident updates you subscribed to, and security notices</li>
              <li>Analyze aggregated, de-identified usage to improve the product</li>
              <li>Detect, prevent, and address technical issues and security threats</li>
              <li>Comply with legal obligations and respond to legal requests</li>
              <li>Tell you about product updates, with an unsubscribe link in every such email</li>
            </ul>
            <p className="text-zinc-300 leading-relaxed mb-3"><strong>AI Model Training:</strong> We do not use Customer Data to train AI models. V19 sends prompts to third-party AI providers (Anthropic and OpenAI, through Vercel AI Gateway, and DeepInfra for free starter actions). Each provider&apos;s own terms govern its retention and training, so we cannot guarantee them; see our <a href="/trust#subprocessors" className="text-zinc-300 underline underline-offset-2 hover:text-zinc-300">subprocessors</a>. A workspace can use its own provider key so its own provider contract applies, restrict providers, or turn AI off.</p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Data Storage and Security</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">V19 workspace data is stored in our managed PostgreSQL database in the United States. Credentials for the tools you connect are encrypted before they are stored and are never shown back to the browser or desktop app.</p>
            <p className="text-zinc-300 leading-relaxed mb-3">We implement technical and organizational measures to protect your information, including:</p>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li>Encryption of data in transit (TLS) and of connector credentials at rest</li>
              <li>Role-based access controls and least-privilege principles</li>
              <li>Secure development practices and code review</li>
              <li>Audit logging of access and changes</li>
            </ul>
            <p className="text-zinc-300 leading-relaxed mb-3">However, no method of transmission over the Internet or electronic storage is 100% secure. While we strive to protect your information, we cannot guarantee absolute security. Our controls, and the gaps we know about, are listed on the <a href="/trust" className="text-zinc-300 underline underline-offset-2 hover:text-zinc-300">Trust Center</a>.</p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Data Retention</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">We retain information only as long as necessary for the purposes in this policy, unless a longer period is required or permitted by law:</p>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li><strong>V19 workspace data:</strong> Kept while the workspace is in use. After a subscription ends we keep the data for 30 days so it can be exported, then delete it from active systems within a further 60 days, except records we must keep by law or for billing and security, as described in our Terms</li>
              <li><strong>Sealed archive copies:</strong> Kept until the retention date shown when the archive was bought, and cannot be deleted earlier</li>
              <li><strong>Desktop crash reports:</strong> Deleted after 90 days</li>
              <li><strong>Website Data:</strong> Contact form submissions and website analytics data are retained for up to 2 years or until you request deletion</li>
            </ul>
            <p className="text-zinc-300 leading-relaxed mb-3">Upon expiration of the retention period, we securely delete or anonymize your information unless we are required to retain it for legal, regulatory, or dispute resolution purposes.</p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Data Sharing and Subprocessors</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">We do not sell, trade, or rent your personal information to third parties. We may share your information only in the following circumstances:</p>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li><strong>Service Providers (Subprocessors):</strong> Companies that run parts of V19 for us, such as hosting, the database, payments, email and AI providers. The current list, with the data each one handles and where, is on our <a href="/trust#subprocessors" className="text-zinc-300 underline underline-offset-2 hover:text-zinc-300">Trust Center</a>, and changes are published there. A self-hosted V19 server uses only the services you connect. Subprocessors are bound to protect your information and use it only for the purposes we specify.</li>
              <li><strong>Tools you connect:</strong> When you connect GitHub, a cloud account or another tool, V19 sends that tool what is needed to do what you asked, under that tool&rsquo;s own terms</li>
              <li><strong>Legal Requirements:</strong> We may disclose information if required by law, regulation, or legal process, or to protect our rights, property, or safety, or that of others</li>
              <li><strong>Business Transfers:</strong> In the event of a merger, acquisition, or sale of assets, your information may be transferred to the acquiring entity, subject to the same privacy protections</li>
              <li><strong>With Your Consent:</strong> We may share information with your explicit consent or as directed by you</li>
            </ul>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">International Data Transfers</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">We are based in the United States, and V19 data is stored there. If you are located outside the United States, your information will be transferred to and processed in the United States and other countries where our service providers operate. Where the law requires it, we rely on Standard Contractual Clauses or another approved transfer mechanism, set out in our data processing agreement.</p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Your Rights and Choices (GDPR/CCPA)</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">Depending on your location, you may have the following rights regarding your personal information:</p>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li><strong>Access:</strong> Request access to and copies of your personal information</li>
              <li><strong>Rectification:</strong> Request correction of inaccurate or incomplete information</li>
              <li><strong>Erasure:</strong> Request deletion of your personal information (subject to legal retention requirements)</li>
              <li><strong>Restriction:</strong> Request restriction of processing in certain circumstances</li>
              <li><strong>Data Portability:</strong> Request transfer of your data to another service provider</li>
              <li><strong>Objection:</strong> Object to processing based on legitimate interests</li>
              <li><strong>Withdraw Consent:</strong> Withdraw consent where processing is based on consent</li>
              <li><strong>Opt-Out:</strong> Opt out of marketing communications and certain data uses (CCPA)</li>
            </ul>
            <p className="text-zinc-300 leading-relaxed mb-3">To exercise these rights, contact us at <a href="mailto:support@visionxixlabs.com" className="text-zinc-300 underline underline-offset-2 hover:text-zinc-300">support@visionxixlabs.com</a>. If you write from the email address on your account and ask for a copy of your data, V19 Support can send it to that address on its own. We will respond to other requests within 30 days (or as required by applicable law), and we may need to verify your identity first. Workspace owners can also export their workspace&rsquo;s data at any time.</p>
            <p className="text-zinc-300 leading-relaxed mb-3"><strong>Note:</strong> Where we hold your information as part of a Customer&rsquo;s workspace, we may refer your request to that Customer, because it decides how its workspace data is used.</p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Data Breach Notification</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">In the event of a data breach that may affect your personal information, we will:</p>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li>Investigate the breach and take immediate steps to contain and remediate it</li>
              <li>Notify affected individuals and relevant authorities as required by applicable law (typically within 72 hours for GDPR, as soon as practicable for other jurisdictions)</li>
              <li>Provide information about the nature of the breach, data affected, and steps taken to address it</li>
              <li>Notify affected Customers without undue delay, as our Terms and any data processing agreement require</li>
            </ul>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Children&apos;s Privacy</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">V19 is a business product for people 18 and older and is not directed to children. Our mobile apps are not intended for children under the age of 13 (or 16 in the EU). We do not knowingly collect personal information from children under these ages. If you are a parent or guardian and believe your child has provided us with personal information, please contact us. If we become aware that we have collected information from a child under the applicable age, we will delete it promptly.</p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Our Mobile Apps (VisaNova and RecallEase)</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">Vision XIX Labs also publishes two consumer mobile apps. They are separate from V19 and share no data with it.</p>
            <p className="text-zinc-300 leading-relaxed mb-3"><strong>VisaNova (USCIS case tracker)</strong> may collect your name, email address, date of birth and marital status; case information such as USCIS receipt number, priority date, case type, service center and NVC status; your country of origin (for processing-time estimates); device type and operating system; and usage and error data to improve the app.</p>
            <p className="text-zinc-300 leading-relaxed mb-3"><strong>RecallEase (health, routine and reminders)</strong> may collect your name and email address (if you create an account); the medication schedules, routines and reminders you enter; notification preferences; device type and operating system; and usage and error data.</p>
            <p className="text-zinc-300 leading-relaxed mb-3">Most app data, including all health and medication data in RecallEase, is stored locally on your device. You may choose to back it up with iCloud (iOS) or Google Drive (Android). The apps use Firebase Cloud Messaging for push notifications, which needs a device token. App data is kept while you use the app and for a reasonable period after you delete your account or the app, to meet legal obligations. We do not use app data to train AI models.</p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Changes to This Privacy Policy</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">We may update this Privacy Policy from time to time. We will notify you of material changes by:</p>
            <ul className="list-disc list-inside space-y-2 text-zinc-300 ml-4">
              <li>Posting the updated Privacy Policy on this page with a new &ldquo;Last Updated&rdquo; date</li>
              <li>Sending an email notification to registered users (for material changes)</li>
              <li>Giving notice to Customers as their data processing agreement requires</li>
            </ul>
            <p className="text-zinc-300 leading-relaxed mb-3">Your continued use of our Services after changes constitutes acceptance of the updated Privacy Policy. If you do not agree, please discontinue use of our Services.</p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Data Processing Agreements</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">Our <a href="/trust/dpa" className="text-zinc-300 underline underline-offset-2 hover:text-zinc-300">DPA template for the hosted V19 service</a> is published on the Trust Center. It sets out our role as processor, the purposes and categories of data, security measures, breach notification, subprocessors, international transfers and audit assistance. To have it signed, or to send us your own DPA, contact us at <a href="mailto:support@visionxixlabs.com" className="text-zinc-300 underline underline-offset-2 hover:text-zinc-300">support@visionxixlabs.com</a>.</p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-bold mb-4">Contact Us</h2>
            <p className="text-zinc-300 leading-relaxed mb-3">If you have questions, concerns, or requests regarding this Privacy Policy or our data practices, please contact us:</p>
            <div className="mb-4">
              <p className="text-zinc-300 leading-relaxed">Vision XIX Labs LLC</p>
              <p className="text-zinc-300 leading-relaxed">Email: <a href="mailto:support@visionxixlabs.com" className="text-zinc-300 underline underline-offset-2 hover:text-zinc-300">support@visionxixlabs.com</a></p>
              <p className="text-zinc-400 text-sm mt-2">For privacy-specific inquiries, please include &ldquo;Privacy Policy&rdquo; in the subject line.</p>
            </div>
            <p className="text-zinc-300 leading-relaxed mb-3"><strong>EU residents:</strong> You may also contact your local data protection authority.</p>
          </section>
        </div>
        <ReadingContents />
      </main>
      <Footer />
    </div>
  );
}
