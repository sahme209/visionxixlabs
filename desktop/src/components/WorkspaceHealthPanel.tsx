/**
 * Desktop Settings → Audit, owners and admins: Workspace health, the same one line per enterprise check
 * as the top of cockpit Audit & security (rules in lib/security/workspaceHealth.ts, styles shared with the
 * cockpit). Read-only: each line opens its own cockpit page, where the fix lives. A failed read says so
 * and assumes nothing; an area V19 couldn't read is "Not known right now", never clear.
 */
import { useCallback, useEffect, useState } from "react";
import "../../../lib/security/workspaceHealth.css";
import type { WhsTone, WorkspaceHealthScene } from "../../../lib/security/workspaceHealth";
import { cockpitOrigin } from "../lib/cockpitOrigin";
import { desktopClient } from "../lib/desktopClient";
import { Notice } from "./Notice";
import { ExternalLink } from "./Primitives";

const TONE_WORD: Record<WhsTone, string> = { ok: "Clear", wait: "Worth a look", bad: "Needs you", unknown: "Not known" };

type Load = { state: "loading" } | { state: "error" } | { state: "ready"; scene: WorkspaceHealthScene };

export function WorkspaceHealthPanel() {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const read = useCallback(() => {
    setLoad({ state: "loading" });
    // A throw (an older client, a broken read) is the same as a failed read: said, nothing assumed.
    Promise.resolve().then(() => desktopClient.getWorkspaceHealth()).then(
      (r) => setLoad(r.ok ? { state: "ready", scene: r.data.scene } : { state: "error" }),
      () => setLoad({ state: "error" }),
    );
  }, []);
  useEffect(() => { read(); }, [read]);

  if (load.state === "loading") return <p className="text-xs text-zinc-500" role="status">Reading workspace health…</p>;
  if (load.state === "error") return <Notice tone="warning" onRetry={read}>Workspace health couldn&apos;t be loaded. Nothing is assumed about it.</Notice>;
  const { scene } = load;
  return (
    <section className="wsh" style={{ marginTop: 0 }} data-tone={scene.tone} aria-labelledby="desktop-workspace-health-heading">
      <p className="wsh-eyebrow">Workspace health</p>
      <h3 id="desktop-workspace-health-heading" className="wsh-headline" data-tone={scene.tone}><span className="wsh-dot" aria-hidden="true" />{scene.headline}</h3>
      <p className="wsh-sub">{scene.sub}</p>
      <ul className="wsh-list">
        {scene.lines.map((l) => (
          <li key={l.id} className="wsh-row" data-area={l.id} data-tone={l.tone}>
            <span className="wsh-dot" data-tone={l.tone} role="img" aria-label={TONE_WORD[l.tone]} />
            <span className="wsh-label">{l.label}</span>
            <span className="wsh-text">{l.headline}</span>
            <ExternalLink className="wsh-open" href={`${cockpitOrigin()}${l.href}`} aria-label={`Open ${l.label} in the cockpit`}>Open</ExternalLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
