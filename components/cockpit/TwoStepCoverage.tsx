/**
 * Two-step coverage in Settings → Security (owners and admins): who can still open this workspace with
 * only a password, and who requiring two-step sign-in would stop. Rules in lib/iam/twoStepCoverage.ts;
 * only the first finding's step is filled. Requiring it stays in Session length below, which asks again
 * before it stops anyone.
 */
import "@/lib/iam/twoStepCoverage.css";
import type { TsFinding, TwoStepScene } from "@/lib/iam/twoStepCoverage";

const SHOWN = 6;

export function TwoStepCoverage({ scene }: { scene: TwoStepScene }) {
  const item = (f: TsFinding, primary: boolean) => (
    <li key={`${f.kind}-${f.memberId}`} className="tsc-item" data-tone={f.tone}>
      <div className="tsc-text">
        <p className="tsc-title">{f.title}</p>
        <p className="tsc-detail">{f.detail}</p>
      </div>
      <a className="tsc-act" data-primary={primary} href={`/control/members#member-${f.memberId}`}>Review</a>
    </li>
  );
  const shown = scene.findings.slice(0, SHOWN);
  const rest = scene.findings.slice(SHOWN);
  return (
    <section className="tsc mt-6" data-tone={scene.tone} aria-labelledby="two-step-coverage-heading" id="two-step-coverage">
      <span className="tsc-eyebrow">Two-step sign-in</span>
      <h2 id="two-step-coverage-heading" className="tsc-headline">{scene.headline}</h2>
      <p className="tsc-sub">{scene.sub}</p>
      {shown.length > 0 && <ul className="tsc-list">{shown.map((f, i) => item(f, i === 0))}</ul>}
      {rest.length > 0 && (
        <details className="tsc-more">
          <summary>Show {rest.length} more</summary>
          <ul className="tsc-list">{rest.map((f) => item(f, false))}</ul>
        </details>
      )}
    </section>
  );
}
