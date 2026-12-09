/**
 * Audit trail health at the top of cockpit Audit & security (owners and admins): sealing that stopped, an
 * old window that no longer matches its seal, audit streams turned off, failing or behind, and retention
 * waiting or paused. Rules in lib/audit/auditTrailHealth.ts; facts read by auditTrailHealthFacts.ts. Read-only.
 */
import "@/lib/audit/auditTrailHealth.css";
import type { AuditTrailScene } from "@/lib/audit/auditTrailHealth";

export function AuditTrailHealth({ scene }: { scene: AuditTrailScene }) {
  // Quiet when history is sealed, every stream is delivering and retention runs as set.
  if (scene.tone === "ok") return null;
  return (
    <section className="ath mt-6" data-tone={scene.tone} aria-labelledby="audit-trail-health-heading" id="audit-trail-health">
      <span className="ath-eyebrow">Audit trail health</span>
      <h2 id="audit-trail-health-heading" className="ath-headline">{scene.headline}</h2>
      <p className="ath-sub">{scene.sub}</p>
      <ul className="ath-list">
        {scene.needs.map((n, i) => (
          <li key={`${n.kind}-${i}`} className="ath-item" data-tone={n.tone}>
            <div className="ath-text">
              <p className="ath-title">{n.title}</p>
              <p className="ath-detail">{n.detail}</p>
            </div>
            <a className="ath-act" href={n.href} data-primary={i === 0 ? "true" : undefined}>{n.action}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
