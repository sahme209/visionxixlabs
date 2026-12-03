import { CheckCircle2, Circle } from "lucide-react";
import { useEffect, useState } from "react";
import { desktopClient } from "../../lib/desktopClient";

export type SetupStepId = "github" | "environments" | "deploy" | "approver";
export type SetupDestination = "integrations" | "environments" | "deployments" | "permissions";

/** null = could not be checked (shown as not done, never as done). */
export type SetupState = Record<SetupStepId, boolean | null>;

const STEPS: { id: SetupStepId; title: string; detail: string; action: string; destination: SetupDestination }[] = [
  { id: "github", title: "Connect GitHub", detail: "Choose the repositories V19 can read and deploy from.", action: "Connect GitHub", destination: "integrations" },
  { id: "environments", title: "Create environments", detail: "Development, staging and production, each with its own target and rules.", action: "Create environments", destination: "environments" },
  { id: "deploy", title: "Deploy once", detail: "Deploy a branch to development. V19 checks readiness first and keeps a receipt.", action: "Open Deploy", destination: "deployments" },
  { id: "approver", title: "Add an approver", detail: "Production approvals must come from an owner or admin other than the person deploying.", action: "Invite a teammate", destination: "permissions" },
];

const hiddenKey = (workspace: string) => `v19.home.setup-hidden.${workspace}`;

/** Reads the four first-run facts from the service. Each failure leaves that step unchecked. */
export async function readSetupState(): Promise<SetupState> {
  const settle = async <T,>(read: () => Promise<T>, done: (value: T) => boolean): Promise<boolean | null> => {
    try { return done(await read()); } catch { return null; }
  };
  const [github, environments, deploy, approver] = await Promise.all([
    settle(() => desktopClient.listGithubRepositories(), result => result.ok && Array.isArray((result.data as { repositories?: unknown[] })?.repositories) && ((result.data as { repositories: unknown[] }).repositories.length > 0)),
    settle(() => desktopClient.listEnvironments(), result => result.ok && Array.isArray((result.data as { environments?: unknown[] })?.environments) && ((result.data as { environments: unknown[] }).environments.length > 0)),
    settle(() => desktopClient.deploymentOutcomeSummary(), result => result.ok && typeof result.data?.recorded === "number" && result.data.recorded > 0),
    settle(() => desktopClient.listWorkspaceMembers(), result => {
      if (!result.ok) return false;
      const approvers = result.data.members.filter(member => member.role === "owner" || member.role === "admin");
      return approvers.length >= 2 || (result.data.pendingInvites?.length ?? 0) > 0;
    }),
  ]);
  return { github, environments, deploy, approver };
}

/**
 * First-run path on Home: connect GitHub, create environments, deploy once, add an approver.
 * Hidden once every step is done, or when the person hides it for this workspace.
 */
export function SetupChecklist({ workspace, active = true, onOpen, read = readSetupState }: {
  workspace: string;
  active?: boolean;
  onOpen: (destination: SetupDestination) => void;
  read?: () => Promise<SetupState>;
}) {
  const [state, setState] = useState<SetupState | undefined>();
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(hiddenKey(workspace)) === "1"; } catch { return false; } });
  useEffect(() => {
    if (!active || hidden) return;
    let live = true;
    read().then(next => { if (live) setState(next); }).catch(() => { if (live) setState({ github: null, environments: null, deploy: null, approver: null }); });
    return () => { live = false; };
  }, [active, hidden, read, workspace]);
  if (hidden || !state) return null;
  const doneCount = STEPS.filter(step => state[step.id] === true).length;
  if (doneCount === STEPS.length) return null;
  const next = STEPS.find(step => state[step.id] !== true);
  return <section aria-labelledby="home-setup-title" className="studio-home-setup">
    <div className="studio-home-setup-heading">
      <div>
        <h2 id="home-setup-title">Get set up</h2>
        <p>{doneCount} of {STEPS.length} done. Four steps to your first governed deployment.</p>
      </div>
      <button type="button" className="studio-home-setup-hide" onClick={() => { try { localStorage.setItem(hiddenKey(workspace), "1"); } catch { /* best-effort */ } setHidden(true); }}>Hide</button>
    </div>
    <ol>
      {STEPS.map(step => {
        const done = state[step.id] === true;
        return <li key={step.id} data-done={done ? "true" : "false"}>
          {done ? <CheckCircle2 aria-hidden size={18} className="text-emerald-400" /> : <Circle aria-hidden size={18} className="text-zinc-500" />}
          <div>
            <h3>{step.title}{done && <span className="sr-only"> (done)</span>}</h3>
            <p>{step.detail}</p>
          </div>
          {!done && <button type="button" className={step.id === next?.id ? "studio-home-setup-primary" : "studio-home-setup-secondary"} onClick={() => onOpen(step.destination)}>{step.action}</button>}
        </li>;
      })}
    </ol>
  </section>;
}
