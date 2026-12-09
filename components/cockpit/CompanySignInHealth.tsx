/**
 * Company sign-in health in cockpit Settings → Security (owners and admins): a connection switched off
 * after a secret change, SAML metadata V19 can't read, a SAML signing certificate that ended or ends
 * soon, "Require company sign-in" on unverified domains and a connection never turned on. Rules in
 * lib/identity/companySignInHealth.ts; facts read by companySignInHealthFacts.ts. Read-only.
 */
import "@/lib/identity/companySignInHealth.css";
import type { CompanySignInScene } from "@/lib/identity/companySignInHealth";

export function CompanySignInHealth({ scene }: { scene: CompanySignInScene }) {
  // Quiet when every connection is on, readable and nowhere near a certificate change.
  if (scene.tone === "ok") return null;
  return (
    <section className="csh mt-6" data-tone={scene.tone} aria-labelledby="company-sign-in-health-heading" id="company-sign-in-health">
      <span className="csh-eyebrow">Company sign-in health</span>
      <h2 id="company-sign-in-health-heading" className="csh-headline">{scene.headline}</h2>
      <p className="csh-sub">{scene.sub}</p>
      <ul className="csh-list">
        {scene.needs.map((n, i) => (
          <li key={`${n.kind}-${i}`} className="csh-item" data-tone={n.tone}>
            <div className="csh-text">
              <p className="csh-title">{n.title}</p>
              <p className="csh-detail">{n.detail}</p>
            </div>
            <a className="csh-act" href={n.href} data-primary={i === 0 ? "true" : undefined}>{n.action}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
