import type { Metadata } from "next";
import Link from "next/link";
import { CheckIcon, ClockIcon, ShieldCheckIcon } from "@heroicons/react/24/outline";
import { Footer } from "@/components/Footer";
import { Navigation } from "@/components/Navigation";
import { PageHero } from "@/components/marketing/PageHero";
import { EnterpriseScreens } from "@/components/marketing/ProductBento";
import { ControlExplorer, type ExplorerControl } from "@/components/marketing/ControlExplorer";

export const metadata: Metadata = {
  title: "Enterprise readiness — V19",
  description:
    "The controls V19 gives a security review today, where to check each one, and what is not offered yet.",
};

/** Kept in step with the Trust page and the security questionnaire (lib/trust/securityQuestionnaire.ts). */
const implemented: ReadonlyArray<{ text: string; href: string }> = [
  { text: "Company single sign-on with OIDC or SAML. Each email domain is proven with a DNS record, and an owner can require company sign-in for it.", href: "/docs/sso-setup" },
  { text: "SCIM 2.0 provisioning from Entra ID, Okta and other directories. Removing someone signs them out of every desktop session at once.", href: "/docs/members" },
  { text: "Two-step sign-in with an authenticator app and single-use recovery codes.", href: "/docs/members" },
  { text: "Approval rules per environment. Nobody can approve their own deployment, and policy changes need a second admin.", href: "/docs/governance-approvals" },
  { text: "An audit log of who did what and why, readable by your SIEM through a read-only API or streamed to Splunk, Datadog or any HTTPS endpoint.", href: "/docs/audit-logs" },
  { text: "API keys that carry only the scopes you choose and expire within 90 days.", href: "/docs/api-keys" },
  { text: "Managed rollout through the Microsoft Store, winget, a silent MSI, or the signed and notarized macOS disk image, with Group Policy and configuration profiles.", href: "/docs/enterprise-deployment" },
];

const explorer: ReadonlyArray<ExplorerControl> = [
  { title: "Single sign-on", where: "Cockpit · Settings", image: "/docs/cockpit/settings.webp", text: implemented[0].text, href: implemented[0].href },
  { title: "SCIM provisioning", where: "Cockpit · Members", image: "/docs/cockpit/members.webp", text: implemented[1].text, href: implemented[1].href },
  { title: "Two-person approvals", where: "Cockpit · Governance", image: "/docs/cockpit/governance.webp", text: implemented[3].text, href: implemented[3].href },
  { title: "Custom roles", where: "Cockpit · Custom roles", image: "/docs/cockpit/custom-roles.webp", text: "Start from a built-in role and remove what a member should not do. Roles only ever narrow access.", href: "/docs/permissions-model" },
  { title: "Audit history", where: "Cockpit · Audit and security", image: "/docs/cockpit/audit-security.webp", text: implemented[4].text, href: implemented[4].href },
  { title: "Scoped API keys", where: "Cockpit · API keys", image: "/docs/cockpit/api-keys.webp", text: implemented[5].text, href: implemented[5].href },
];

const pending: ReadonlyArray<string> = [
  "No SOC 2 report or ISO 27001 certificate. We publish our own SOC 2 self-assessment, gaps included, on the Trust page.",
  "No independent penetration test yet.",
  "Hosted in the United States only (Vercel US East and Neon on AWS us-east-1). There is no EU region; a self-hosted V19 server keeps data on your own infrastructure.",
  "No customer-managed encryption keys.",
  "No contractual uptime or support SLA. Live service health is on the status page.",
  "The direct Windows installers are not Authenticode-signed. The Microsoft Store edition is signed by Microsoft.",
];

export default function EnterpriseReadinessPage() {
  return (
    <div className="axiom-canvas min-h-screen text-zinc-100">
      <Navigation />
      <main className="pt-32">
        <section className="mx-auto max-w-[1240px] px-5 pb-16 sm:px-10 lg:pb-24">
          <PageHero
            eyebrow="Enterprise readiness"
            title="Powerful controls."
            muted="No hidden claims."
            lead="What V19 gives your security review today, where to check each control, and what we don’t offer yet."
            actions={<>
              <Link href="/download" className="public-feature-action">Download V19</Link>
              <Link href="/docs/permissions-model" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-white/12 px-5 text-sm font-medium text-zinc-200 hover:bg-white/5">Review the permission model</Link>
            </>}
          />
          <ControlExplorer controls={explorer} />
        </section>

        <section className="border-y border-white/8 bg-[var(--public-surface)]">
          <div className="mx-auto grid max-w-[1240px] gap-14 px-5 py-20 sm:px-10 lg:grid-cols-[0.72fr_1.28fr] lg:px-10 lg:py-28">
            <div>
              <ShieldCheckIcon className="h-7 w-7 text-zinc-400" aria-hidden />
              <h2 className="mt-5 text-3xl font-medium tracking-[-0.04em] sm:text-4xl">
                In place today
              </h2>
              <p className="mt-4 text-sm leading-6 text-zinc-400">
                Each control links to the guide that shows where it lives and how to set it up.
              </p>
            </div>
            <ul className="divide-y divide-white/8 border-y border-white/8">
              {implemented.map((item) => (
                <li key={item.text} className="flex gap-4 py-5 text-sm leading-6 text-zinc-300">
                  <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-zinc-400" aria-hidden />
                  <span>{item.text} <Link href={item.href} className="whitespace-nowrap text-zinc-400 underline underline-offset-4 hover:text-white">Read the guide</Link></span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="mx-auto grid max-w-[1240px] gap-14 px-5 py-20 sm:px-10 lg:grid-cols-[0.72fr_1.28fr] lg:px-10 lg:py-28">
          <div>
            <ClockIcon className="h-7 w-7 text-zinc-400" aria-hidden />
            <h2 className="mt-5 text-3xl font-medium tracking-[-0.04em] sm:text-4xl">
              Not offered yet
            </h2>
            <p className="mt-4 text-sm leading-6 text-zinc-400">
              Said plainly so your review doesn’t have to find it. The full answers are in the{" "}
              <Link href="/trust" className="underline underline-offset-4 hover:text-white">security review pack</Link>.
            </p>
          </div>
          <ul className="divide-y divide-white/8 border-y border-white/8">
            {pending.map((item) => (
              <li key={item} className="flex gap-4 py-5 text-sm leading-6 text-zinc-400">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-600" aria-hidden />
                {item}
              </li>
            ))}
          </ul>
        </section>

        <section className="border-t border-white/8">
          <div className="mx-auto max-w-[1240px] px-5 py-20 sm:px-10 lg:px-10 lg:py-28">
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-zinc-400">Self-service path</p>
            <div className="mt-8 grid gap-px overflow-hidden rounded-xl border border-white/8 bg-white/8 md:grid-cols-4">
              {[
                ["01", "Download", "Install from the Microsoft Store, the signed macOS disk image or the Linux packages, or push it with your MDM."],
                ["02", "Connect", "Choose a repository and configure only the environment you intend to use."],
                ["03", "Validate", "Run the read-only checks V19 offers and fix any missing permission or target."],
                ["04", "Approve", "Review the exact change. It runs only after the approvals your rules require."],
              ].map(([step, title, detail]) => (
                <div key={step} className="bg-[var(--public-surface)] p-6">
                  <p className="font-mono text-xs text-zinc-400">{step}</p>
                  <h3 className="mt-8 text-lg font-medium">{title}</h3>
                  <p className="mt-2 text-sm leading-6 text-zinc-400">{detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
        <div className="mx-auto max-w-[1240px] px-5 sm:px-10"><EnterpriseScreens /></div>
      </main>
      <Footer />
    </div>
  );
}
