/**
 * Approver coverage at the top of Governance → Approvers (owners and admins): environments whose approval
 * rule the people here now can't meet, or only just. Rules in lib/releaseops/approverCoverage.ts; facts
 * read by approverCoverageFacts.ts. Each need links to the place that fixes it; nothing changes from here.
 */
import "@/lib/releaseops/approverCoverage.css";
import { QUIET_DAYS, type ApproverCoverageScene } from "@/lib/releaseops/approverCoverage";

export function ApproverCoverage({ scene }: { scene: ApproverCoverageScene }) {
  // Quiet when every rule can be met and everything was read.
  if (scene.tone === "ok") return null;
  return (
    <section className="ac" data-tone={scene.tone} aria-labelledby="approver-coverage-heading" id="approver-coverage">
      <span className="ac-eyebrow">Approver coverage</span>
      <h2 id="approver-coverage-heading" className="ac-headline">{scene.headline}</h2>
      <p className="ac-sub">{scene.sub}</p>
      {scene.needs.length > 0 && (
        <ul className="ac-list">
          {scene.needs.map((n, i) => (
            <li key={`${n.kind}-${i}`} className="ac-item" data-tone={n.tone}>
              <div className="ac-text">
                <p className="ac-title">{n.title}</p>
                <p className="ac-detail">{n.detail}</p>
              </div>
              <a className="ac-act" href={n.href} data-primary={i === 0 ? "true" : undefined}>{n.action}</a>
            </li>
          ))}
        </ul>
      )}
      {scene.rows.length > 0 && (
        <details className="ac-more">
          <summary>Who approves each environment</summary>
          <table className="ac-rows">
            <thead><tr><th scope="col">Environment</th><th scope="col">Needs</th><th scope="col">Who</th><th scope="col">Can approve</th><th scope="col">Used V19 in {QUIET_DAYS} days</th></tr></thead>
            <tbody>{scene.rows.map((r) => <tr key={r.environmentId}><td>{r.name}</td><td>{r.required}</td><td>{r.who}</td><td>{r.approvers}</td><td>{r.active ?? "Not known"}</td></tr>)}</tbody>
          </table>
        </details>
      )}
    </section>
  );
}
