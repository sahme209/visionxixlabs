import { COMPANY_SIGN_IN_PROVIDER } from "@/lib/identity/ssoEnforcement";

export type CompanySignInConnection = {
  protocol: "oidc" | "saml";
  status: string;
  verifiedDomains: string[];
  managedDomains: string[];
  enforceSso: boolean;
  lastTestAssertionAt: Date | null;
};

const STATUS: Record<string, string> = { active: "On", pending: "Set up, not turned on", needs_attention: "Needs attention", revoked: "Turned off" };

/**
 * Read-only view of the workspace's company sign-in (SSO) and SCIM provisioning. Connections are
 * set up in the desktop app (Settings → Identity), so this only reports what is in place.
 */
export function CompanySignInStatus({ connections, provisionedPeople, signInMethod }: { connections: CompanySignInConnection[]; provisionedPeople: number; signInMethod: unknown }) {
  const live = connections.filter((c) => c.status !== "revoked");
  return (
    <section className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="company-sign-in-heading">
      <h2 id="company-sign-in-heading" className="text-base font-medium">Company sign-in (SSO)</h2>
      <dl className="mt-5 divide-y divide-white/8 text-sm">
        <div className="flex flex-wrap justify-between gap-3 py-4"><dt className="text-zinc-400">This browser session</dt><dd>{signInMethod === COMPANY_SIGN_IN_PROVIDER ? "Signed in with company sign-in" : "Signed in without company sign-in"}</dd></div>
        {live.length === 0 ? (
          <div className="flex flex-wrap justify-between gap-3 py-4"><dt className="text-zinc-400">Connection</dt><dd>None</dd></div>
        ) : live.map((c) => (
          <div key={c.protocol} className="flex flex-wrap justify-between gap-3 py-4">
            <dt className="text-zinc-400">{c.protocol === "saml" ? "SAML 2.0" : "OpenID Connect"}</dt>
            <dd className="text-right">
              {STATUS[c.status] ?? c.status}
              <span className="block text-xs text-zinc-400">
                {c.verifiedDomains.length ? `Verified: ${c.verifiedDomains.join(", ")}` : `Domains not verified yet: ${c.managedDomains.join(", ") || "none"}`}
                {" · "}{c.enforceSso ? "Required for these domains (owners exempt)" : "Optional"}
                {c.lastTestAssertionAt ? ` · Last tested ${c.lastTestAssertionAt.toISOString().slice(0, 10)}` : ""}
              </span>
            </dd>
          </div>
        ))}
        <div className="flex flex-wrap justify-between gap-3 py-4"><dt className="text-zinc-400">People provisioned over SCIM</dt><dd>{provisionedPeople}</dd></div>
      </dl>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">Owners set up company sign-in and SCIM in the desktop app under Settings → Identity. See <a href="/docs/sso-setup" className="underline underline-offset-2">Set up company sign-in</a>.</p>
    </section>
  );
}
