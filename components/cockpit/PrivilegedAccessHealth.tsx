/**
 * Privileged access health at the top of cockpit Privileged access (owners and admins): break-glass use
 * nobody reviewed, requests left waiting, access reviews overdue or not done in a year, a recurring review
 * that failed to open, and many standing owners and admins with time-limited access off. Rules in
 * lib/iam/privilegedAccessHealth.ts; facts read by privilegedAccessHealthFacts.ts. Read-only.
 */
import "@/lib/iam/privilegedAccessHealth.css";
import type { PrivilegedAccessScene } from "@/lib/iam/privilegedAccessHealth";

export function PrivilegedAccessHealth({ scene }: { scene: PrivilegedAccessScene }) {
  // Quiet when break-glass is reviewed, requests are answered and reviews are on time.
  if (scene.tone === "ok") return null;
  return (
    <section className="pah mt-6" data-tone={scene.tone} aria-labelledby="privileged-access-health-heading" id="privileged-access-health">
      <span className="pah-eyebrow">Privileged access health</span>
      <h2 id="privileged-access-health-heading" className="pah-headline">{scene.headline}</h2>
      <p className="pah-sub">{scene.sub}</p>
      <ul className="pah-list">
        {scene.needs.map((n, i) => (
          <li key={`${n.kind}-${i}`} className="pah-item" data-tone={n.tone}>
            <div className="pah-text">
              <p className="pah-title">{n.title}</p>
              <p className="pah-detail">{n.detail}</p>
            </div>
            <a className="pah-act" href={n.href} data-primary={i === 0 ? "true" : undefined}>{n.action}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
