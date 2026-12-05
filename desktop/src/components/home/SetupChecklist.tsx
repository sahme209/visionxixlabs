import { CheckCircle2, Circle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { desktopClient } from "../../lib/desktopClient";
import { SampleFirstDeploy } from "../../../../components/shared/SampleFirstDeploy";
import { orderActionFirst } from "../../../../lib/ui/actionFirst";
import { STARTER_ENVIRONMENTS } from "../../../../lib/onboarding/setupGuide";

export type SetupStepId = "github" | "environments" | "deploy" | "approver";
export type SetupDestination = "integrations" | "environments" | "deployments" | "permissions";

/** null = could not be checked (shown as not done, never as done). */
export type SetupState = Record<SetupStepId, boolean | null>;

const STEPS: { id: SetupStepId; title: string; detail: string; action: string; destination: SetupDestination }[] = [
  { id: "github", title: "Connect GitHub", detail: "Choose the repositories V19 can read and deploy from.", action: "Connect GitHub", destination: "integrations" },
  { id: "environments", title: "Create environments", detail: "Staging and production to start; production gets a rule that a second person approves each deploy.", action: "Create environments", destination: "environments" },
  { id: "deploy", title: "Deploy once", detail: "Deploy a branch to development. V19 checks readiness first and keeps a receipt.", action: "Open Deploy", destination: "deployments" },
  { id: "approver", title: "Add an approver", detail: "Production approvals must come from an owner or admin other than the person deploying.", action: "Invite a teammate", destination: "permissions" },
];

const hiddenKey = (workspace: string) => `v19.home.setup-hidden.${workspace}`;

/**
 * Creates Staging and Production and gives Production a one-approver rule (a new environment has
 * none). Stops at the first refusal and says which part did not happen; nothing is retried.
 */
export async function createStarterEnvironments(): Promise<{ ok: true } | { ok: false; message: string }> {
  for (const env of STARTER_ENVIRONMENTS) {
    const created = await desktopClient.createEnvironment(env).catch(() => null);
    if (!created?.ok) return { ok: false, message: env.tier === "prod" ? "Staging was created, but Production could not be. Open Environments to finish." : "The environments could not be created. Nothing was changed; open Environments to try there." };
    if (env.tier === "prod") {
      const rule = await desktopClient.setEnvironmentApprovals(created.data.id, 1).catch(() => null);
      if (!rule?.ok) return { ok: false, message: "Production was created, but its approval rule could not be set. Set it in Environments before deploying." };
    }
  }
  return { ok: true };
}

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
 * Open steps are listed first and finished ones last. Hidden once every step is done, or when the
 * person hides it for this workspace.
 */
export function SetupChecklist({ workspace, active = true, onOpen, read = readSetupState, createStarter = createStarterEnvironments }: {
  workspace: string;
  active?: boolean;
  onOpen: (destination: SetupDestination) => void;
  read?: () => Promise<SetupState>;
  createStarter?: () => Promise<{ ok: true } | { ok: false; message: string }>;
}) {
  const [state, setState] = useState<SetupState | undefined>();
  const [starter, setStarter] = useState<{ working: boolean; message: string | null }>({ working: false, message: null });
  const [reload, setReload] = useState(0);
  const [sampleOpen, setSampleOpen] = useState(false);
  const recordSample = useCallback(async (headHash: string) => { await desktopClient.recordSampleDeploy(headHash).catch(() => undefined); }, []);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(hiddenKey(workspace)) === "1"; } catch { return false; } });
  useEffect(() => {
    if (!active || hidden) return;
    let live = true;
    read().then(next => { if (live) setState(next); }).catch(() => { if (live) setState({ github: null, environments: null, deploy: null, approver: null }); });
    return () => { live = false; };
  }, [active, hidden, read, workspace, reload]);
  if (hidden || !state) return null;
  const doneCount = STEPS.filter(step => state[step.id] === true).length;
  if (doneCount === STEPS.length) return null;
  const next = STEPS.find(step => state[step.id] !== true);
  const pct = Math.round((doneCount / STEPS.length) * 100);
  const createEnvironments = async () => {
    setStarter({ working: true, message: null });
    const result = await createStarter().catch(() => ({ ok: false as const, message: "The environments could not be created. Nothing was changed; open Environments to try there." }));
    setStarter({ working: false, message: result.ok ? null : result.message });
    setReload(n => n + 1);
  };
  return <section aria-labelledby="home-setup-title" className="studio-home-setup">
    <div className="studio-home-setup-heading">
      <div>
        <h2 id="home-setup-title">Get set up</h2>
        <p>{doneCount} of {STEPS.length} done. Four steps to your first governed deployment.</p>
        <div className="studio-home-setup-progress" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={STEPS.length} aria-valuenow={doneCount}><span style={{ width: `${pct}%` }} /></div>
      </div>
      <button type="button" className="studio-home-setup-hide" onClick={() => { try { localStorage.setItem(hiddenKey(workspace), "1"); } catch { /* best-effort */ } setHidden(true); }}>Hide</button>
    </div>
    <div className="studio-home-setup-sample">
      <div>
        <h3>See it work first: three sample scenarios</h3>
        <p>An approved release, a bad release that rolls itself back, and a change freeze. Sample service and people, a tamper-evident receipt at the end of each. Nothing is deployed.</p>
      </div>
      <button type="button" className={sampleOpen ? "studio-home-setup-secondary" : "studio-home-setup-primary"} aria-expanded={sampleOpen} onClick={() => setSampleOpen(open => !open)}>{sampleOpen ? "Close sample" : "Try the sample deploy"}</button>
    </div>
    {sampleOpen && <div className="studio-home-setup-sample-body">
      <SampleFirstDeploy onComplete={recordSample} next={<div className="studio-home-setup-sample-next">
        <h4>Now do it for real</h4>
        <p>Connect GitHub, create environments and add an approver below. Each real deploy keeps a receipt like this one.</p>
        <button type="button" className="studio-home-setup-primary" onClick={() => onOpen("integrations")}>Connect GitHub</button>
      </div>} />
    </div>}
    <ol>
      {/* Steps still to do come first, in order; finished ones drop to the bottom as one-line ticks. */}
      {orderActionFirst(STEPS, step => state[step.id] === true ? "done" : "needs_action").map(step => {
        const done = state[step.id] === true;
        return <li key={step.id} data-done={done ? "true" : "false"}>
          {done ? <CheckCircle2 aria-hidden size={18} className="text-emerald-400" /> : <Circle aria-hidden size={18} className="text-zinc-500" />}
          <div>
            <h3>{step.title}{done && <span className="sr-only"> (done)</span>}</h3>
            {/* A finished step keeps its title; its explanation is only needed while it is still to do. */}
            {!done && <p>{step.detail}</p>}
            {step.id === "environments" && starter.message && <p role="alert" className="studio-home-setup-error">{starter.message}</p>}
          </div>
          {!done && (step.id === "environments" && state.environments === false
            ? <div className="studio-home-setup-actions">
                <button type="button" className={step.id === next?.id ? "studio-home-setup-primary" : "studio-home-setup-secondary"} disabled={starter.working} onClick={createEnvironments}>{starter.working ? "Creating…" : "Create Staging and Production"}</button>
                <button type="button" className="studio-home-setup-link" onClick={() => onOpen(step.destination)}>Set up myself</button>
              </div>
            : <button type="button" className={step.id === next?.id ? "studio-home-setup-primary" : "studio-home-setup-secondary"} onClick={() => onOpen(step.destination)}>{step.action}</button>)}
        </li>;
      })}
    </ol>
  </section>;
}
