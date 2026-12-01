import Link from "next/link";
import type { Metadata } from "next";
import { Callout, DocFooterNav, DocHeader, DocSection, DocFigure } from "@/components/docs/DocPrimitives";
export const metadata: Metadata = {
 title: "Members and roles — V19 Documentation",
 description: "Invite teammates, change roles, remove members and answer access requests on Control → Members.",
 alternates: { canonical: "/docs/members" },
};
export default function MembersDocsPage() {
 return <>
  <DocHeader kicker="Workspace · People" title="Invite people and manage roles."
   summary="Owners and admins manage members on Control → Members. Every change is recorded in the audit log." />
  <DocFigure src="/docs/cockpit/members.webp" alt="The Members page in the V19 cockpit in a browser" caption="Members in the cockpit (browser), shown for a new synthetic workspace. Your workspace shows its own records and the controls your role allows." width={1600} height={1000} />
  <DocSection id="roles" kicker="01" title="Roles">
   <p><strong>Owner</strong>: full control, one per workspace; ownership moves only through an explicit handoff. <strong>Admin</strong>: manages members, billing, integrations and every engineer setting. <strong>Operator</strong>: runs scans, approves engineer actions and configures the workforce, but cannot manage billing or members. <strong>Security reviewer</strong>: reads findings, approvals and the audit trail, and can vote on approvals but not start engineer actions. <strong>Finance viewer</strong>: reads cost recommendations and panels, with no write access. <strong>Read-only</strong>: reads dashboards; no vote, run or manage.</p>
  </DocSection>
  <DocSection id="invite" kicker="02" title="Invite a teammate">
   <p>Enter an email address, choose a role (Operator by default) and choose <em>Create invitation link</em>. V19 does not email the link: copy it and send it yourself. The owner role cannot be given by invitation.</p>
   <p>Starting in the paired app? See <a href="/docs/settings#desktop-workspace-access">workspace access in desktop Settings</a> for the account and workspace checks on the browser shortcut.</p>
   <Callout variant="info" title="Links expire">Invitation links expire after 7 days. Removing a member also voids every earlier invitation for that email.</Callout>
  </DocSection>
  <DocSection id="change" kicker="03" title="Change a role or remove someone">
   <p>Use <em>Update</em> or <em>Remove</em> on a member&apos;s row. You cannot change your own role or the owner&apos;s. If V19 cannot confirm the audit record for a change, it says so; check the member list before trying again, because the change may already have happened.</p>
   <p>If your workspace is enrolled in Governance, promotions and new invitations wait until membership changes have reviewed Governance coverage. Demoting and removing members always work, so you can reduce access at any time.</p>
  </DocSection>
  <DocSection id="requests" kicker="04" title="Access requests">
   <p>Members can ask for a higher role through Ask V19. Owners and admins see requests from the last 30 days under <em>Access requests</em>, with the reason given. A request never changes anything by itself: if you agree, change the role in the member list.</p>
  </DocSection>
  <DocSection id="scim" kicker="05" title="Provision people from your identity provider (SCIM)">
   <p>Microsoft Entra ID, Okta and other SCIM 2.0 directories can keep your V19 workspace in step with your company directory. Create an API key with the <code>scim:provision</code> scope under API keys, then in your identity provider&apos;s provisioning settings enter:</p>
   <ul className="list-disc space-y-1 pl-5 text-zinc-400">
    <li>Tenant or base URL: <code>https://visionxixlabs.com/api/scim/v2</code></li>
    <li>Secret token: the API key (sent as a bearer token)</li>
    <li>Matching attribute: <code>userName</code> (the person&apos;s email). Groups are optional; see below.</li>
   </ul>
   <p>When the directory adds someone, V19 records them as provisioned but grants nothing: they still join through an invite, and their role comes from the workspace. When the directory deactivates or removes someone, V19 signs them out of every desktop session in this workspace straight away and suspends their membership. The record and the audit trail are kept. The workspace owner is never suspended by SCIM, so a directory mistake cannot lock you out. Reactivating someone in the directory does not restore access by itself: an admin re-admits them. Every change appears in the audit log with the API key that made it. API keys expire after at most 90 days, so put a reminder in your directory to replace the token.</p>
   <p>Groups work too. Turn on group provisioning in your identity provider and V19 receives each group and its members. A group grants nothing until the workspace owner maps it to a role under Settings, Security, <em>Roles from your identity provider</em>. Then members of that group who already belong to the workspace get that role, and changes in the directory follow automatically. Someone in several mapped groups gets the highest of their roles. Mapping never adds anyone, never changes the owner, and while Governance enrollment is active it can lower roles but not raise them. When the directory removes someone, the API keys they made stop working too.</p>
  </DocSection>
  <DocSection id="sso" kicker="06" title="Company sign-in (single sign-on with OIDC or SAML)">
   <p>People at your company can sign in to V19 through your own identity provider, such as Microsoft Entra ID, Okta or Google Workspace, using OpenID Connect or SAML. For provider-by-provider steps, see <Link href="/docs/sso-setup" className="underline underline-offset-2">Set up company sign-in</Link>. Set it up in four steps; until all four pass, nobody can sign in this way.</p>
   <ol className="list-decimal space-y-1 pl-5 text-zinc-400">
    <li>In your identity provider, register a web application with the redirect URI <code>https://visionxixlabs.com/api/sso/oidc/callback</code>. Add the connection in V19 with your issuer URL, your email domains and a role rule for each group (no default role is ever given). Then enter the client ID and client secret. The secret is stored encrypted and never shown again.</li>
    <li>Prove you own each email domain: publish the TXT record V19 shows (at <code>_v19-verification.yourdomain.com</code>) and choose Verify domains. Public mail domains such as gmail.com can never be used.</li>
    <li>Run a test sign-in with a work account. A test never signs anyone in; it only confirms the round trip works.</li>
    <li>Activate the connection within 24 hours of a passing test.</li>
   </ol>
   <p><strong>Require company sign-in.</strong> Once a connection is active, a workspace owner can choose <strong>Require company sign-in</strong>. From then on, anyone whose email is on one of your verified domains can sign in only through your identity provider: password, Google, GitHub, GitLab and Cognito sign-in are refused, and the sign-in page tells them to use company sign-in. That keeps your identity provider&apos;s MFA and offboarding in force. Workspace owners can still use their usual sign-in so a broken identity provider can&apos;t lock you out. Each change is in the audit log.</p>
   <p><strong>Session length.</strong> Under Control &rarr; Settings &rarr; Security, a workspace owner can choose how long a browser sign-in lasts in this workspace: 8, 12 or 24 hours, 3 or 7 days, or the default 30 days. When a sign-in is older than that, the person is asked to sign in again, in the browser and in the desktop app. The owner can also sign people out after 15, 30, 60 or 120 minutes without activity in the browser; clicking, typing and scrolling count as activity, and an open tab nobody touches doesn&apos;t. Desktop app sessions are listed and revoked under Sessions.</p>
   <p><strong>Two-step sign-in.</strong> Anyone with a password account can turn on two-step sign-in under Control &rarr; Settings &rarr; Security: add the key to an authenticator app, enter a code, and save the ten recovery codes. After that, signing in with a password also asks for the app&apos;s current code (or one unused recovery code); each code works once. A workspace owner can require it for the workspace: people who signed in with only a password are then asked to sign in again with a code. Google, GitHub and company sign-in rely on your provider&apos;s own MFA. Turn it on for yourself first; V19 won&apos;t let an owner require it while their own sign-in would be refused.</p>
   <p>For SAML, add the connection with your IdP&apos;s metadata XML instead of a client secret. In your identity provider, use V19&apos;s service provider metadata at <code>https://visionxixlabs.com/api/sso/saml/CONNECTION-ID/metadata</code> (V19 Settings shows the exact address), the reply URL <code>https://visionxixlabs.com/api/sso/saml/acs</code>, the email address as the NameID, and a signed assertion. V19 accepts only answers to a sign-in it started, so IdP-initiated sign-in from an app tile is not supported. Group claims arrive under the attribute name your IdP sends; use that name in your role rules. Turn off &quot;Require an MFA claim&quot; for SAML connections and enforce MFA in your identity provider.</p>
   <p>After that, people choose the SSO button on the sign-in page and enter their work email. Their role comes from your rules each time they sign in. A company sign-in can create a new account, but it never takes over an existing V19 account that is not already in your workspace. Anyone your directory deprovisioned through SCIM is refused. Microsoft Entra ID does not include an MFA claim by default; if you enforce MFA with Conditional Access, turn off &quot;Require an MFA claim&quot; on the connection. Changing the client secret pauses the connection until a new test passes.</p>
  </DocSection>
  <DocSection id="enterprise" kicker="07" title="Manage several workspaces as one enterprise">
   <p>Large companies often run several V19 workspaces, one per business unit or team. An enterprise groups them under one set of enterprise admins. In the desktop app, under Settings &rarr; Identity &rarr; Enterprise, the owner of a workspace can create an enterprise and becomes its owner. To add another workspace, an enterprise admin creates a one-time link code (valid for 7 days, shown once) and the owner of the other workspace enters it there. Both sides have to agree, and a workspace can belong to only one enterprise.</p>
   <p>Enterprise admins see a read-only summary of every linked workspace: its owner, how many members it has, whether company sign-in is set up, SCIM-provisioned and removed people, and deployments and failures in the last 30 days. They get no access to a workspace&apos;s records, credentials or actions. The enterprise owner can make other members of linked workspaces enterprise admins. A workspace&apos;s owner can leave at any time, and an enterprise admin can remove a workspace. Every change is recorded in the audit log.</p>
   <p>Enterprise admins also see each workspace&apos;s AI spend for the month against its budget, and can set or remove that workspace&apos;s monthly AI budget from the same screen. AI work in a workspace stops when it reaches its budget, and a warning shows at 80%. The change is the same budget a workspace owner can set in Usage &amp; billing and is recorded in that workspace&apos;s audit log. <strong>Copy chargeback CSV</strong> gives spend by workspace and by person (scheduled and automated runs show as Automated) for finance to bill each team. AI credits are prepaid and never expire.</p>
  </DocSection>
  <DocFooterNav prev={{href:"/docs/workspaces",label:"Workspaces"}} next={{href:"/docs/sso-setup",label:"Set up company sign-in"}} />
 </>;
}
