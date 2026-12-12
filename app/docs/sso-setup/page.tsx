import type { Metadata } from "next";
import Link from "next/link";
import { DocHeader, DocSection, Callout, CodeBlock, DocFooterNav, DocFeedback } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
  title: "Set up company sign-in with your identity provider — V19 Documentation",
  description: "Step-by-step single sign-on setup for Okta, Microsoft Entra ID, Google Workspace and any other OIDC or SAML identity provider, with role rules, MFA and SCIM provisioning.",
};

const cell = "border-b border-white/6 px-3 py-2 align-top text-[12.5px] text-zinc-300";
const head = "border-b border-white/10 px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wider text-zinc-400";

function Table({ columns, rows, label }: { columns: string[]; rows: string[][]; label: string }) {
  return (
    <div className="my-4 overflow-x-auto rounded-lg border border-white/8" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full border-collapse">
        <thead><tr>{columns.map((c) => <th key={c} scope="col" className={head}>{c}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r[0]}>{r.map((v, i) => <td key={i} className={cell}>{v}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export default function SsoSetupPage() {
  return (
    <>
      <DocHeader
        kicker="Identity · Single sign-on"
        title="Set up company sign-in."
        summary="Connect V19 to Okta, Microsoft Entra ID, Google Workspace or any other OIDC or SAML identity provider, decide which groups get which role, and keep your provider's MFA and offboarding in force."
      />

      <Callout variant="safe" title="Before you start">
        You need to be a V19 workspace owner or admin, and an administrator in your identity provider. You also need to be able to add a DNS TXT record for each email domain. Setup is done in the desktop app under <strong>Settings → Identity</strong>. Nothing changes for anyone until the connection passes a test and you activate it.
      </Callout>

      <DocSection id="values" title="Values V19 gives your identity provider" kicker="01">
        <Table
          label="V19 single sign-on values"
          columns={["Setting", "OIDC", "SAML"]}
          rows={[
            ["Redirect URI / reply URL (ACS)", "https://visionxixlabs.com/api/sso/oidc/callback", "https://visionxixlabs.com/api/sso/saml/acs"],
            ["Entity ID / metadata", "Not used", "https://visionxixlabs.com/api/sso/saml/CONNECTION-ID/metadata. The entity ID is the same address; Settings shows it"],
            ["Scopes", "openid email profile", "Not used"],
            ["User identifier", "The email claim", "NameID in email format, in a signed assertion"],
            ["Sign-in started from", "V19 (the SSO button), or your portal using the initiate login URI https://visionxixlabs.com/api/sso/oidc/initiate?iss=YOUR-ISSUER", "V19, or an app tile in your portal"],
          ]}
        />
        <p>Your users choose the company sign-in (SSO) button on the sign-in page and enter their work email. V19 picks the connection from the email domain, so a user never chooses an identity provider and one company&apos;s provider can never speak for another company&apos;s users.</p>
        <p>People can also start from your provider&apos;s portal. For SAML, an app-tile sign-in is answered with a fresh signed request back to your provider, so V19 never acts on an assertion it did not ask for; the person may see the provider for a moment before landing in V19. For OIDC, enter the initiate login URI above in your provider; Settings shows the exact address for your connection. Either way, the person lands in your company workspace.</p>
      </DocSection>

      <DocSection id="roles" title="Decide which groups get which role" kicker="02">
        <p>Every connection needs at least one role rule. A rule says: when this claim contains this value, give this role. Rules are checked in order and the first match wins. Someone who matches no rule is refused; V19 never gives a default role.</p>
        <p>Roles you can give: <code>admin</code>, <code>operator</code>, <code>security_reviewer</code>, <code>finance_viewer</code> and <code>read_only</code>. The <code>owner</code> role can never come from single sign-on.</p>
        <CodeBlock language="json">{`[
  { "claimKey": "groups", "claimValue": "v19-admins",    "role": "admin" },
  { "claimKey": "groups", "claimValue": "v19-operators", "role": "operator" },
  { "claimKey": "groups", "claimValue": "v19-everyone",  "role": "read_only" }
]`}</CodeBlock>
        <p>The claim name must match exactly what your provider sends. The provider sections below give the usual names.</p>
      </DocSection>

      <DocSection id="okta" title="Okta" kicker="03">
        <p><strong>OIDC (recommended).</strong></p>
        <ol className="list-decimal space-y-1 pl-5 text-zinc-400">
          <li>In the Okta Admin Console, go to <strong>Applications → Create App Integration</strong>, choose <strong>OIDC - OpenID Connect</strong> and <strong>Web Application</strong>.</li>
          <li>Set the sign-in redirect URI to <code>https://visionxixlabs.com/api/sso/oidc/callback</code>. Leave the sign-out redirect empty. Assign the groups that should use V19.</li>
          <li>On the app&apos;s <strong>Sign On</strong> tab, edit <strong>OpenID Connect ID Token</strong>: set the groups claim type to <em>Filter</em>, name it <code>groups</code>, and match the groups V19 should see (for example, starts with <code>v19-</code>).</li>
          <li>In V19, add an OIDC connection. The issuer is your Okta org URL, such as <code>https://yourcompany.okta.com</code> (or your custom authorization server&apos;s issuer). Paste the client ID and client secret.</li>
          <li>Optional: set <strong>Initiate login URI</strong> to the address Settings shows (<code>https://visionxixlabs.com/api/sso/oidc/initiate?iss=...</code>) so people can start from the Okta dashboard.</li>
          <li>Okta sends <code>amr</code> values that show MFA, so you can leave <strong>Require an MFA claim</strong> on.</li>
        </ol>
        <p><strong>SAML.</strong> Create a SAML 2.0 app with the single sign-on URL <code>https://visionxixlabs.com/api/sso/saml/acs</code>, the audience set to V19&apos;s entity ID from Settings, the name ID format <em>EmailAddress</em> and the username set to <em>Email</em>. Add a group attribute statement named <code>groups</code>. Download the IdP metadata XML and paste it into V19.</p>
        <p><strong>Provisioning.</strong> In the app&apos;s <strong>Provisioning</strong> tab, enable SCIM. See <Link href="#scim" className="underline underline-offset-2">SCIM provisioning</Link> below.</p>
      </DocSection>

      <DocSection id="entra" title="Microsoft Entra ID" kicker="04">
        <p><strong>OIDC.</strong></p>
        <ol className="list-decimal space-y-1 pl-5 text-zinc-400">
          <li>In the Entra admin center, go to <strong>App registrations → New registration</strong>. Choose single tenant. Add a <strong>Web</strong> redirect URI <code>https://visionxixlabs.com/api/sso/oidc/callback</code>.</li>
          <li>Under <strong>Certificates &amp; secrets</strong>, create a client secret. Note when it expires: changing the secret in V19 pauses the connection until a new test passes.</li>
          <li>Under <strong>Token configuration</strong>, choose <strong>Add groups claim</strong>, select <em>Security groups</em> and the ID token. Entra sends group <em>object IDs</em> by default, so use those IDs as the <code>claimValue</code> in your V19 rules with <code>claimKey</code> set to <code>groups</code>. Also add the optional <code>email</code> claim to the ID token.</li>
          <li>In V19, add an OIDC connection with the issuer <code>https://login.microsoftonline.com/TENANT-ID/v2.0</code>, the application (client) ID and the secret.</li>
          <li>Entra does not send an MFA claim in OIDC ID tokens by default. If you enforce MFA with Conditional Access, turn off <strong>Require an MFA claim</strong> on an OIDC connection.</li>
        </ol>
        <p><strong>SAML.</strong> Under <strong>Enterprise applications → New application → Create your own application</strong>, choose a non-gallery app and set up SAML. The identifier is V19&apos;s entity ID from Settings and the reply URL is <code>https://visionxixlabs.com/api/sso/saml/acs</code>. Set the unique user identifier to <code>user.mail</code> with the email name ID format. Add a group claim; it arrives as <code>http://schemas.microsoft.com/ws/2008/06/identity/claims/groups</code>, so use that as the <code>claimKey</code>. Download the federation metadata XML for V19. Over SAML, Entra reports MFA in its authentication-methods claim (<code>multipleauthn</code>), so you can keep <strong>Require an MFA claim</strong> on when Conditional Access requires MFA for V19.</p>
        <p><strong>Provisioning.</strong> In the enterprise application, open <strong>Provisioning</strong>, set the mode to <em>Automatic</em> and enter the SCIM values below.</p>
      </DocSection>

      <DocSection id="google" title="Google Workspace" kicker="05">
        <p>Use SAML. Google&apos;s OIDC sign-in does not include group membership, so role rules could only match everyone the same way.</p>
        <ol className="list-decimal space-y-1 pl-5 text-zinc-400">
          <li>In the Google Admin console, go to <strong>Apps → Web and mobile apps → Add app → Add custom SAML app</strong>.</li>
          <li>Download the IdP metadata from the Google Identity Provider details page.</li>
          <li>For service provider details, use the ACS URL <code>https://visionxixlabs.com/api/sso/saml/acs</code> and V19&apos;s entity ID from Settings. Set the name ID format to <em>EMAIL</em> and the name ID to <em>Basic Information → Primary email</em>. Check <strong>Signed response</strong>.</li>
          <li>Under <strong>Group membership</strong>, add the groups V19 should see and set the app attribute to <code>groups</code>.</li>
          <li>Turn the app on for the right organizational units, then paste the metadata into V19.</li>
          <li>Turn off <strong>Require an MFA claim</strong> and enforce 2-Step Verification in Google Workspace.</li>
        </ol>
        <p>Google Workspace does not offer SCIM to custom apps, so add people with invites and remove them in V19 when they leave.</p>
      </DocSection>

      <DocSection id="other" title="Other identity providers" kicker="06">
        <p>OneLogin, JumpCloud, Ping, Keycloak, Auth0 and others work the same way. Prefer OIDC when your provider can put group membership in the ID token; otherwise use SAML. Check four things:</p>
        <ul className="list-disc space-y-1 pl-5 text-zinc-400">
          <li>The email claim (OIDC) or email-format name ID (SAML) is the person&apos;s work email on a domain you verified.</li>
          <li>The SAML assertion is signed.</li>
          <li>Group or role membership arrives in a claim, and its name matches your V19 rules exactly.</li>
          <li>If your provider sends <code>amr</code> with <code>mfa</code>, <code>otp</code> or <code>hwk</code>, or an <code>acr</code> that mentions MFA (OIDC), or a two-factor <code>AuthnContextClassRef</code> such as smartcard, time-sync token or a class naming multi-factor (SAML), you can keep <strong>Require an MFA claim</strong> on. Otherwise turn it off and enforce MFA in the provider.</li>
        </ul>
      </DocSection>

      <DocSection id="finish" title="Verify, test and turn it on" kicker="07">
        <ol className="list-decimal space-y-1 pl-5 text-zinc-400">
          <li><strong>Verify domains.</strong> Publish the TXT record V19 shows at <code>_v19-verification.yourdomain.com</code> and choose <strong>Verify domains</strong>. Public mail domains such as gmail.com are refused.</li>
          <li><strong>Test.</strong> Enter a work email and choose <strong>Test in browser</strong>, then finish the sign-in there. A test never signs anyone in; it confirms the round trip works. It does not check your role rules, so have one person sign in for real after you activate.</li>
          <li><strong>Activate</strong> within 24 hours of a passing test.</li>
          <li>Optional: <strong>Require company sign-in</strong> so people on your verified domains can only use your provider. Turning it on also signs out the desktop apps of those people, and their browser sessions must sign in again with company sign-in. Workspace owners keep their usual sign-in, so a broken provider can&apos;t lock you out.</li>
          <li>Optional: push the desktop app setting <code>companySignIn</code> so the app opens company sign-in directly. See <Link href="/docs/enterprise-deployment#settings" className="underline underline-offset-2">organization settings</Link>.</li>
        </ol>
      </DocSection>

      <DocSection id="scim" title="SCIM provisioning" kicker="08">
        <p>Create an API key with the <code>scim:provision</code> scope under API keys, then enter these in your provider&apos;s provisioning settings:</p>
        <Table
          label="SCIM settings"
          columns={["Setting", "Value"]}
          rows={[
            ["Base or tenant URL", "https://visionxixlabs.com/api/scim/v2"],
            ["Authentication", "Bearer token: the API key"],
            ["Matching attribute", "userName (the person's email)"],
            ["Groups", "Supported. A group grants nothing until an owner maps it to a role"],
            ["Token lifetime", "At most 90 days. Set a reminder to replace it"],
            ["Attributes kept", "userName, given and family name, display name, emails, active, externalId. Discovery at /ServiceProviderConfig, /ResourceTypes and /Schemas"],
            ["Deleting a user", "The user is gone for SCIM: reads return 404 and the same person can be provisioned again. Their membership is suspended and desktop sessions end"],
            ["Filters", "userName, externalId or id eq, and active eq true or false for users; displayName, externalId or id eq for groups. attributes and excludedAttributes are honored"],
            ["Updates", "PATCH as Okta and Entra ID send it, including path-less replaces, capitalized ops, emails filter paths and enterprise or Microsoft extension attributes, plus PUT. Profile data V19 doesn't keep (title, manager, addresses) is accepted and ignored; roles, entitlements and passwords are refused"],
          ]}
        />
        <p>Deactivating someone in your directory signs them out of every desktop session at once and suspends their membership. See <Link href="/docs/members#scim" className="underline underline-offset-2">Members: SCIM</Link> for the full behavior.</p>
        <p><strong>Check that it keeps working.</strong> Control → Settings → Security shows SCIM provisioning as Connected, Needs attention or Not set up, with when your identity provider last connected, how many people are active or removed, and the last directory changes. It asks for attention when no SCIM key works, when the key expires within 14 days, or when your provider has never connected, because a directory that stops reaching V19 means people who leave keep their access. Okta only connects when something changes, so a quiet week is normal there. To react in your own systems, subscribe a webhook to <code>identity.scim_provisioned</code>, <code>identity.scim_deprovisioned</code> and <code>identity.scim_reactivated</code>; they fire only after the change is saved.</p>
      </DocSection>

      <DocSection id="troubleshooting" title="If sign-in is refused" kicker="09">
        <Table
          label="Common single sign-on errors"
          columns={["What V19 says", "What to check"]}
          rows={[
            ["No role mapping", "No rule matched. Check that the claim name and value your provider sends match your rules exactly, including case. Entra sends group object IDs, not names."],
            ["MFA required but not present", "Your provider sent no MFA claim. Turn off Require an MFA claim and enforce MFA in the provider."],
            ["Email domain mismatch", "The person's email domain isn't one of the connection's verified domains."],
            ["Email missing", "Send the email claim (OIDC) or an email-format name ID (SAML)."],
            ["Response invalid", "The SAML assertion wasn't signed or the metadata changed. Download the metadata again and paste it into V19."],
            ["Sign in with your company account", "This workspace requires company sign-in for your email domain. Sign in again with the company sign-in (SSO) button; a password or Google session no longer works here."],
          ]}
        />
      </DocSection>

      <DocSection id="health" title="Keep company sign-in working" kicker="10">
        <p className="text-zinc-400">Owners and admins see <strong>Company sign-in health</strong> in Control → Settings → Security, just above Company sign-in (SSO). It stays hidden while everything is in order and names only what needs you:</p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-zinc-400">
          <li><strong>Off until it is tested again.</strong> Changing an OpenID Connect client secret switches the connection off until a test sign-in passes, and &quot;Require company sign-in&quot; doesn&apos;t apply meanwhile. Run Test in browser, then Activate.</li>
          <li><strong>SAML metadata V19 can&apos;t read.</strong> Every SAML sign-in is refused. Download the metadata again and paste it.</li>
          <li><strong>SAML signing certificate ending.</strong> Named 30 days ahead and red within 7 days or once it has ended. V19 trusts only the certificates in the metadata it holds, so when your identity provider switches to a new one, paste the metadata again. V19 trusts every certificate listed, so pasting it while both are listed keeps sign-in working through the switch. The latest-ending certificate counts; one whose date can&apos;t be read is never judged.</li>
          <li><strong>Required on domains that aren&apos;t verified.</strong> &quot;Require company sign-in&quot; only covers verified domains.</li>
          <li><strong>Set up but never turned on</strong> for a week or more.</li>
        </ul>
        <p className="mt-3 text-zinc-400">The panel only reads; you fix each item in the desktop app under Settings → Identity. If the connections can&apos;t be read, the panel is hidden rather than shown as fine.</p>
      </DocSection>

      <DocFooterNav />
      <DocFeedback />
    </>
  );
}
