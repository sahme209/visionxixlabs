import type { Metadata } from "next";
import { Callout, DocFooterNav, DocHeader, DocSection, DocFigure } from "@/components/docs/DocPrimitives";
export const metadata: Metadata = { title: "Settings and sessions — V19 Documentation", description: "Review workspace access in desktop Settings, change your display name, and manage paired devices.", alternates: { canonical: "/docs/settings" } };
export default function SettingsGuide() {
 return <>
  <DocHeader kicker="Account · Settings and sessions" title="Keep your profile and devices under control." summary="Control → Settings & sessions contains Profile, Security and Sessions. Browser sign-in, workspace membership and paired desktop access are distinct." />
  <DocFigure src="/docs/cockpit/settings.webp" alt="The Settings page in the V19 cockpit in a browser" caption="Settings in the cockpit (browser), shown for a new synthetic workspace. Your workspace shows its own records and the controls your role allows." width={1600} height={1000} />
  <DocSection id="profile" kicker="01" title="Change your display name">
   <p>Open <a href="/control/settings">Settings &amp; sessions → Profile</a>. Edit <em>Display name</em>, then choose <em>Save profile</em>. Names must contain 1–80 characters; the server trims surrounding whitespace and normalizes repeated spaces. This changes your own account name, not the workspace name.</p>
   <p>The profile form cannot change your sign-in email or workspace permissions. If saving is not confirmed, refresh to inspect the saved name before trying again; a failed response does not prove that the change was rolled back.</p>
  </DocSection>
  <DocSection id="security" kicker="02" title="Understand the Security tab">
   <p><a href="/control/settings?section=security">Security</a> shows the sign-in email and browser-session status. It is not a password, MFA or role-management form. Use <a href="/docs/members">Members and roles</a> for workspace access. Signing out ends the browser session; paired desktop sessions remain independent.</p>
  </DocSection>
  <DocSection id="sessions" kicker="03" title="Review and revoke a paired device">
   <p>Open <a href="/control/settings?section=sessions">Sessions</a>. V19 lists active pairings belonging to your account in the current workspace, with device label, platform, app version when available and last-seen time. It does not show bearer tokens or provider credentials. An unavailable list is not proof that no devices exist.</p>
   <p>Choose <em>Revoke device</em>, check the named device in the confirmation and confirm. The selected pairing loses access to protected APIs; this does not sign out your browser or revoke other devices. If the result is unconfirmed, refresh the session list before retrying.</p>
   <Callout variant="warning" title="Revocation is not a remote wipe">This revokes the pairing. It does not uninstall the app, erase local files, revoke an independent provider credential or prove that earlier work was cancelled.</Callout>
  </DocSection>
  <DocSection id="desktop" kicker="04" title="Desktop settings have a different scope">
   <p>This guide describes browser account settings. The desktop Agent has its own settings and saved session. Use the <a href="/docs/desktop-install">desktop installation guide</a> for installation and pairing, and confirm the active account and workspace in the app before acting.</p>
   <p>For the desktop Settings shortcut and browser workspace scope, see <a href="/docs/audit-logs#desktop-settings">View the audit log from desktop Settings</a>.</p>
  </DocSection>
  <DocSection id="desktop-workspace-access" kicker="05" title="Find the workspace owner and members in desktop Settings">
   <p>In paired versions that show the owner, open <strong>Settings → General</strong> and look below the workspace ID and device time zone. The <em>Owner</em> row uses accepted owner records from that workspace. <em>Access &amp; roles</em> previews up to three accepted members. Choose <em>View permissions</em> to open the member and role view.</p>
   <p>If workspace members are unavailable, use <em>Refresh members</em>. If the list can&apos;t load, that doesn&apos;t mean the workspace has no owner or members. Check that the app is paired to the intended workspace before relying on the result.</p>
   <p><em>Invite member</em>, when available, opens <a href="/docs/members#invite">Control → Members</a> in the browser. The desktop rechecks your permission and the browser requires the same account and workspace with a current membership. If the browser asks you to return to desktop Permissions, verify the browser account and workspace, then re-open the shortcut from desktop.</p>
  </DocSection>
  <DocFooterNav prev={{href:"/docs/usage-billing",label:"Usage and billing"}} next={{href:"/docs/troubleshooting",label:"Troubleshooting"}} />
 </>;
}
