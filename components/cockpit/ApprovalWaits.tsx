/**
 * Approval waits on Governance → Approvers (owners and admins): requests that lapsed with nobody deciding,
 * ones waiting too long now, environments whose approvals are slow, and one person carrying nearly every
 * approval. Rules in lib/releaseops/approvalWaits.ts; facts read by approvalWaitsFacts.ts. Read-only.
 */
import "@/lib/releaseops/approvalWaits.css";
import { WAIT_DAYS, hoursText, type ApprovalWaitsScene } from "@/lib/releaseops/approvalWaits";

export function ApprovalWaits({ scene }: { scene: ApprovalWaitsScene }) {
  // Quiet when approvals are being answered in time.
  if (scene.tone === "ok") return null;
  return (
    <section className="aw" data-tone={scene.tone} aria-labelledby="approval-waits-heading" id="approval-waits">
      <span className="aw-eyebrow">Approval waits</span>
      <h2 id="approval-waits-heading" className="aw-headline">{scene.headline}</h2>
      <p className="aw-sub">{scene.sub}</p>
      {scene.needs.length > 0 && (
        <ul className="aw-list">
          {scene.needs.map((n, i) => (
            <li key={`${n.kind}-${i}`} className="aw-item" data-tone={n.tone}>
              <div className="aw-text">
                <p className="aw-title">{n.title}</p>
                <p className="aw-detail">{n.detail}</p>
              </div>
              <a className="aw-act" href={n.href} data-primary={i === 0 ? "true" : undefined}>{n.action}</a>
            </li>
          ))}
        </ul>
      )}
      {scene.rows.length > 0 && (
        <details className="aw-more">
          <summary>Each environment, last {WAIT_DAYS} days</summary>
          <table className="aw-rows">
            <thead><tr><th scope="col">Environment</th><th scope="col">Requests</th><th scope="col">Approved</th><th scope="col">Usual wait</th><th scope="col">Lapsed</th><th scope="col">Waiting now</th></tr></thead>
            <tbody>{scene.rows.map((r) => <tr key={r.environmentId}><td>{r.name}</td><td>{r.requests}</td><td>{r.answered}</td><td>{r.medianHours === null ? "None approved" : hoursText(r.medianHours)}</td><td>{r.lapsed}</td><td>{r.waiting}</td></tr>)}</tbody>
          </table>
        </details>
      )}
    </section>
  );
}
