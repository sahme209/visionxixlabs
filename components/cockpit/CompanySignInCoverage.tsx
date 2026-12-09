/**
 * Company sign-in coverage on Members → People (managers only, when an active identity provider has a
 * verified domain): who your identity provider actually guards and who requiring company sign-in would
 * stop. Rules in lib/iam/companySignIn.ts; only the first finding's step is filled. Requiring it stays in
 * the desktop app (Settings → Identity), which asks again before it stops anyone.
 */
import "@/lib/iam/companySignIn.css";
import type { CompanySignInScene, CsFinding } from "@/lib/iam/companySignIn";

const ACTION: Record<CsFinding["kind"], string> = { would_be_stopped: "Review", outside_domains: "Review", not_seen: "Review" };
const SHOWN = 6;

export function CompanySignInCoverage({ scene }: { scene: CompanySignInScene }) {
  if (!scene.inUse) return null;
  const tone = scene.required
    ? (scene.findings.length ? "wait" : "ok")
    : scene.wouldBeStopped === null || scene.findings.length ? "wait" : "ok";
  const item = (f: CsFinding, primary: boolean) => (
    <li key={`${f.kind}-${f.memberId}`} className="csc-item" data-tone={f.tone}>
      <div className="csc-text">
        <p className="csc-title">{f.title}</p>
        <p className="csc-detail">{f.detail}</p>
      </div>
      <a className="csc-act" data-primary={primary} href={`#member-${f.memberId}`}>{ACTION[f.kind]}</a>
    </li>
  );
  const shown = scene.findings.slice(0, SHOWN);
  const rest = scene.findings.slice(SHOWN);
  return (
    <section className="csc" data-tone={tone} aria-labelledby="company-sign-in-coverage-heading" id="company-sign-in">
      <span className="csc-eyebrow">Company sign-in</span>
      <h2 id="company-sign-in-coverage-heading" className="csc-headline">{scene.headline}</h2>
      <p className="csc-sub">{scene.sub}</p>
      {shown.length > 0 && <ul className="csc-list">{shown.map((f, i) => item(f, i === 0))}</ul>}
      {rest.length > 0 && (
        <details className="csc-more">
          <summary>Show {rest.length} more</summary>
          <ul className="csc-list">{rest.map((f) => item(f, false))}</ul>
        </details>
      )}
    </section>
  );
}
