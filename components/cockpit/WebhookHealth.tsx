/**
 * Webhook health at the top of cockpit Webhooks (owners and admins): webhooks switched off after failing,
 * close to it, losing events or answering slowly, and security alerts that reach no webhook. Rules in
 * lib/webhooks/webhookHealth.ts; facts read by webhookHealthFacts.ts. Read-only.
 */
import "@/lib/webhooks/webhookHealth.css";
import { HEALTH_DAYS, msText, type WebhookHealthScene } from "@/lib/webhooks/webhookHealth";

export function WebhookHealth({ scene }: { scene: WebhookHealthScene }) {
  // Quiet when every webhook is delivering, and when there are none yet (the add form says what to do).
  if (scene.tone === "ok") return null;
  return (
    <section className="wh mt-8" data-tone={scene.tone} aria-labelledby="webhook-health-heading" id="webhook-health">
      <span className="wh-eyebrow">Webhook health</span>
      <h2 id="webhook-health-heading" className="wh-headline">{scene.headline}</h2>
      <p className="wh-sub">{scene.sub}</p>
      {scene.needs.length > 0 && (
        <ul className="wh-list">
          {scene.needs.map((n, i) => (
            <li key={`${n.kind}-${i}`} className="wh-item" data-tone={n.tone}>
              <div className="wh-text">
                <p className="wh-title">{n.title}</p>
                <p className="wh-detail">{n.detail}</p>
              </div>
              <a className="wh-act" href={n.href} data-primary={i === 0 ? "true" : undefined}>{n.action}</a>
            </li>
          ))}
        </ul>
      )}
      {scene.rows.length > 0 && (
        <details className="wh-more">
          <summary>Each webhook, last {HEALTH_DAYS} days</summary>
          <table className="wh-rows">
            <thead><tr><th scope="col">Webhook</th><th scope="col">Delivered</th><th scope="col">Never delivered</th><th scope="col">Failing in a row</th><th scope="col">Usual reply</th></tr></thead>
            <tbody>{scene.rows.map((r) => <tr key={r.endpointId}><td>{r.name}{r.off ? " (switched off)" : ""}</td><td>{r.delivered}</td><td>{r.lost}</td><td>{r.failingInARow}</td><td>{r.usualMs === null ? "Too few to tell" : msText(r.usualMs)}</td></tr>)}</tbody>
          </table>
        </details>
      )}
    </section>
  );
}
