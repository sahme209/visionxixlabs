import { COMPANY_SIGN_IN_PROVIDER } from "@/lib/identity/ssoEnforcement";
import type { ProvisioningStatus } from "@/lib/iam/scim/provisioningStatus";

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
export function CompanySignInStatus({ connections, provisioning, signInMethod }: { connections: CompanySignInConnection[]; provisioning: ProvisioningStatus | null; signInMethod: unknown }) {
  const live = connections.filter((c) => c.status !== "revoked");
  return (
    <section className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="company-sign-in-heading">
      <h2 id="company-sign-in-heading" className="text-base font-medium">Company sign-in (SSO)</h2>
      <dl className="cockpit-facts mt-5 divide-y divide-white/8 text-sm">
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
        <ScimProvisioningRows provisioning={provisioning} />
      </dl>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">Owners set up company sign-in and SCIM in the desktop app under Settings → Identity. See <a href="/docs/sso-setup" className="underline underline-offset-2">Set up company sign-in</a>.</p>
    </section>
  );
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** SCIM health: a directory that silently stopped talking means leavers keep access, so say so plainly. */
function ScimProvisioningRows({ provisioning }: { provisioning: ProvisioningStatus | null }) {
  if (!provisioning) {
    return <div className="flex flex-wrap justify-between gap-3 py-4"><dt className="text-zinc-400">SCIM provisioning</dt><dd>Status unavailable right now</dd></div>;
  }
  const { health, activePeople, deprovisionedPeople, recent } = provisioning;
  return (
    <>
      <div className="flex flex-wrap justify-between gap-3 py-4" data-scim-health={health.level}>
        <dt className="text-zinc-400">SCIM provisioning</dt>
        <dd className="max-w-md text-right">
          <span className={health.level === "attention" ? "text-amber-300" : undefined}>{health.headline}</span>
          {health.lastContactAt ? <span className="block text-xs text-zinc-400">Identity provider last connected {day(health.lastContactAt)}</span> : null}
          {health.notes.map((n) => <span key={n} className="mt-1 block text-xs leading-5 text-zinc-400">{n}</span>)}
        </dd>
      </div>
      <div className="flex flex-wrap justify-between gap-3 py-4"><dt className="text-zinc-400">People provisioned over SCIM</dt><dd>{activePeople} active · {deprovisionedPeople} removed</dd></div>
      {recent.length ? (
        <div className="py-4">
          <dt className="text-zinc-400">Recent directory changes</dt>
          <dd className="mt-2">
            <ul className="space-y-1 text-xs text-zinc-300">
              {recent.map((r, i) => <li key={`${r.at.toISOString()}-${i}`} className="flex flex-wrap justify-between gap-3"><span>{r.label}{r.who ? ` · ${r.who}` : ""}</span><span className="text-zinc-400">{day(r.at)}</span></li>)}
            </ul>
          </dd>
        </div>
      ) : null}
    </>
  );
}
