import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { AccountSettingsForm } from "@/components/auth/AccountSettingsForm";
import { SectionTabs } from "@/components/cockpit/SectionTabs";
import { DesktopSessionsPanel } from "@/components/auth/DesktopSessionsPanel";
import { SessionPolicyPanel } from "@/components/auth/SessionPolicyPanel";
import { NetworkPolicyPanel } from "@/components/auth/NetworkPolicyPanel";
import { SecurityAlertsPanel } from "@/components/auth/SecurityAlertsPanel";
import { ScimGroupsPanel } from "@/components/auth/ScimGroupsPanel";
import { WorkspaceDeletionPanel } from "@/components/auth/WorkspaceDeletionPanel";
import { AccountDeletionPanel } from "@/components/auth/AccountDeletionPanel";
import { CustomerKeyPanel } from "@/components/auth/CustomerKeyPanel";
import { TwoStepSignInPanel } from "@/components/auth/TwoStepSignInPanel";
import { CompanySignInStatus } from "@/components/auth/CompanySignInStatus";
import { readProvisioningStatus } from "@/lib/iam/scim/provisioningStatus";
import { SecurityLocks } from "@/components/cockpit/SecurityLocks";
import { buildLocks } from "@/lib/security/locks";
import { readLockFacts } from "@/lib/security/locksFacts";
import { TwoStepCoverage } from "@/components/cockpit/TwoStepCoverage";
import { readTwoStepCoverage } from "@/lib/iam/twoStepCoverageFacts";
import { CompanySignInHealth } from "@/components/cockpit/CompanySignInHealth";
import { companySignInHealth } from "@/lib/identity/companySignInHealth";
import { readCompanySignInHealthFacts } from "@/lib/identity/companySignInHealthFacts";
export const dynamic = "force-dynamic";
export default async function SettingsPage({searchParams}: {searchParams?:Promise<{section?:string | string[]}>}) {
  const requestedSection = (await searchParams)?.section;
  const section = typeof requestedSection === "string" && ["profile","security","sessions"].includes(requestedSection) ? requestedSection : "profile";
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.userId || !context.email) redirect(`/auth/signin?callbackUrl=${encodeURIComponent(section === "profile" ? "/control/settings" : `/control/settings?section=${section}`)}`);
  const organizationId = String(context.organizationId);
  const [user, connections, provisioning] = await Promise.all([
    prisma.user.findUnique({where:{id:context.userId}, select:{name:true}}),
    // Status only: an unreadable table hides nothing else on the page.
    Promise.resolve().then(() => prisma.tenantIdentityProvider.findMany({where:{organizationId}, select:{protocol:true,status:true,verifiedDomains:true,managedDomains:true,enforceSso:true,lastTestAssertionAt:true}})).catch(() => null),
    readProvisioningStatus(organizationId),
  ]);
  // Locks are workspace settings, so only the people who can change them see the summary.
  const manages = context.roles.some((r) => r === "owner" || r === "admin");
  const locks = manages ? buildLocks(await readLockFacts(organizationId, connections, provisioning)) : null;
  // Who requiring two-step sign-in would stop. null (unreadable) hides the panel; the policy route still asks before turning it on.
  const twoStep = manages ? await readTwoStepCoverage(organizationId, new Date()) : null;
  // Will company sign-in keep working (certificates, a connection switched off). null (unreadable) hides it.
  const ssoFacts = manages ? await readCompanySignInHealthFacts(organizationId) : null;
  const ssoHealth = ssoFacts ? companySignInHealth(ssoFacts, new Date()) : null;
  return <div className="w-full min-w-0"><h1>Settings</h1><p className="mt-1 text-sm leading-6 text-zinc-400">Manage your profile, account security, and paired devices.</p><SectionTabs key={section} label="Account settings" initialId={section} keepMounted items={[
    {id:"profile",label:"Profile",content:<AccountSettingsForm initialDisplayName={user?.name ?? context.displayName ?? ""} email={context.email}/>},
    {id:"security",label:"Security",content:<>{locks ? <SecurityLocks scene={locks}/> : null}<section className="rounded-xl border border-white/8 bg-[#171717] p-6"><h2 className="text-base font-medium">Sign-in & access</h2><dl className="cockpit-facts mt-4 divide-y divide-white/8 text-sm"><div className="flex flex-wrap justify-between gap-3 py-4"><dt className="text-zinc-400">Sign-in email</dt><dd className="break-all">{context.email}</dd></div><div className="flex flex-wrap justify-between gap-3 py-4"><dt className="text-zinc-400">Browser session</dt><dd>Signed in</dd></div><div className="flex flex-wrap justify-between gap-3 py-4"><dt className="text-zinc-400">Workspace ID</dt><dd className="break-all font-mono text-xs">{String(context.organizationId)}</dd></div></dl><p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">IT teams use the workspace ID to limit the desktop app on company computers to this workspace. See <a href="/docs/desktop-install#enterprise" className="underline underline-offset-2">Deploy V19 across your organization</a>.</p><p className="mt-4 max-w-2xl text-xs leading-6 text-zinc-400">Your sign-in email and workspace permissions cannot be changed through the profile form. Signing out ends this browser session; paired desktop sessions remain independent. Review and revoke them in Sessions.</p></section><TwoStepSignInPanel/>{twoStep ? <TwoStepCoverage scene={twoStep}/> : null}<SessionPolicyPanel/><NetworkPolicyPanel/><SecurityAlertsPanel/>{ssoHealth ? <CompanySignInHealth scene={ssoHealth}/> : null}<CompanySignInStatus connections={connections ?? []} provisioning={provisioning} signInMethod={context.signInMethod}/><ScimGroupsPanel/><CustomerKeyPanel/><WorkspaceDeletionPanel/><AccountDeletionPanel/></>},
    {id:"sessions",label:"Sessions",content:<DesktopSessionsPanel/>},
  ]}/></div>;
}
