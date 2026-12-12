import { Check, Minus } from "lucide-react";
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-shell";
import { cockpitOrigin } from "../../lib/cockpitOrigin";
import { desktopClient } from "../../lib/desktopClient";
import type { MemberStart, MemberStartAction } from "../../../../lib/onboarding/memberStart";

const hiddenKey = (workspace: string) => `v19.home.member-start-hidden.${workspace}`;

/** null when the person is an owner or admin, has no template, or the read failed (nothing is shown on a guess). */
export async function readMemberStart(): Promise<MemberStart | null> {
  try {
    const result = await desktopClient.setupProgress();
    const member = result.ok ? result.data?.member : null;
    return member && typeof member.title === "string" && Array.isArray(member.can) && Array.isArray(member.cannot) && Array.isArray(member.actions) ? member : null;
  } catch {
    return null;
  }
}

const openCockpit = (href: string) => open(`${cockpitOrigin()}${href}`).then(() => true, () => false);

/**
 * First screen for a person invited as an operator, approver or auditor: the job they were given,
 * what the role can and cannot do, where they stand on Production, and one place to start.
 * Owners and admins get the setup steps instead. Hidden for this workspace once the person hides it.
 */
export function MemberStartCard({ workspace, active = true, onOpenDeployments, read = readMemberStart, openInCockpit = openCockpit }: {
  workspace: string;
  active?: boolean;
  onOpenDeployments: () => void;
  read?: () => Promise<MemberStart | null>;
  openInCockpit?: (href: string) => Promise<boolean>;
}) {
  const [start, setStart] = useState<MemberStart | null>(null);
  const [failed, setFailed] = useState(false);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(hiddenKey(workspace)) === "1"; } catch { return false; } });
  useEffect(() => {
    if (!active || hidden) return;
    let live = true;
    read().then(next => { if (live) setStart(next); }).catch(() => { if (live) setStart(null); });
    return () => { live = false; };
  }, [active, hidden, read, workspace]);
  if (hidden || !start) return null;
  const run = async (action: MemberStartAction) => {
    setFailed(false);
    if (action.desktop === "deployments") { onOpenDeployments(); return; }
    if (!(await openInCockpit(action.href))) setFailed(true);
  };
  return <section aria-labelledby="home-member-start-title" className="studio-home-setup studio-home-member">
    <div className="studio-home-setup-heading">
      <div>
        <h2 id="home-member-start-title">{start.title}</h2>
        <p>{start.summary}</p>
      </div>
      <button type="button" className="studio-home-setup-hide" onClick={() => { try { localStorage.setItem(hiddenKey(workspace), "1"); } catch { /* best-effort */ } setHidden(true); }}>Hide</button>
    </div>
    {start.production && <p className="studio-home-member-line">{start.production}</p>}
    {start.waiting && <p className="studio-home-member-line">{start.waiting}</p>}
    <div className="studio-home-member-lists">
      <div>
        <h3>You can</h3>
        <ul>{start.can.map(line => <li key={line}><Check aria-hidden size={14} className="text-emerald-400" />{line}</li>)}</ul>
      </div>
      <div>
        <h3>You cannot</h3>
        <ul>{start.cannot.map(line => <li key={line}><Minus aria-hidden size={14} className="text-zinc-500" />{line}</li>)}</ul>
      </div>
    </div>
    <ol>
      {start.actions.map((action, i) => <li key={action.id}>
        <span aria-hidden className="studio-home-member-step">{i + 1}</span>
        <div>
          <h3>{action.label}</h3>
          <p>{action.detail}</p>
        </div>
        <button type="button" className={i === 0 ? "studio-home-setup-primary" : "studio-home-setup-secondary"} onClick={() => void run(action)}>{action.desktop === "cockpit" ? `${action.label} ↗` : action.label}</button>
      </li>)}
    </ol>
    {failed && <p role="alert" className="studio-home-member-line">The cockpit could not be opened. Open {cockpitOrigin()} in your browser and sign in.</p>}
  </section>;
}
