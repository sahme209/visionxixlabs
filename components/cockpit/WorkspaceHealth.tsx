/**
 * Workspace health at the top of cockpit Audit & security (owners and admins): one line per enterprise
 * check (company sign-in, privileged access, custom roles, approvers, audit trail, webhooks, API keys, desktop sessions, people who left, security
 * alerts), most urgent first, each one press from its own page. Rules in lib/security/workspaceHealth.ts;
 * facts read by workspaceHealthFacts.ts. Read-only.
 */
import "@/lib/security/workspaceHealth.css";
import type { WorkspaceHealthScene, WhsTone } from "@/lib/security/workspaceHealth";

const TONE_WORD: Record<WhsTone, string> = { ok: "Clear", wait: "Worth a look", bad: "Needs you", unknown: "Not known" };

export function WorkspaceHealth({ scene }: { scene: WorkspaceHealthScene }) {
  return (
    <section className="wsh" data-tone={scene.tone} aria-labelledby="workspace-health-heading" id="workspace-health">
      <p className="wsh-eyebrow">Workspace health</p>
      <h2 id="workspace-health-heading" className="wsh-headline" data-tone={scene.tone}><span className="wsh-dot" aria-hidden="true" />{scene.headline}</h2>
      <p className="wsh-sub">{scene.sub}</p>
      <ul className="wsh-list">
        {scene.lines.map((l) => (
          <li key={l.id} className="wsh-row" data-area={l.id} data-tone={l.tone}>
            <span className="wsh-dot" data-tone={l.tone} role="img" aria-label={TONE_WORD[l.tone]} />
            <span className="wsh-label">{l.label}</span>
            <span className="wsh-text">{l.headline}</span>
            <a className="wsh-open" href={l.href} aria-label={`Open ${l.label}`}>Open</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
