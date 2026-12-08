import { CheckCircle2, Circle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { desktopClient } from "../../lib/desktopClient";
import { SampleFirstDeploy } from "../../../../components/shared/SampleFirstDeploy";
import { orderActionFirst } from "../../../../lib/ui/actionFirst";
import { STARTER_ENVIRONMENTS } from "../../../../lib/onboarding/setupGuide";
import { letApproveErrorMessage } from "../../../../lib/onboarding/productionApprovers";
import { openApproverInvite } from "../../lib/memberCockpit";

export type SetupStepId = "github" | "environments" | "deploy" | "approver";
export type SetupDestination = "integrations" | "environments" | "deployments" | "permissions";

/** null = could not be checked (shown as not done, never as done). notes = what the workspace records say about a step. */
export type SetupState = Record<SetupStepId, boolean | null> & {
  notes?: Partial<Record<SetupStepId, string>>; titles?: Partial<Record<SetupStepId, string>>;
  /** Members who joined as approvers and cannot approve Production yet. */
  approverCandidates?: { userId: string; name: string }[];
  /** The signed-in person is an owner, the only role that can let them. */
  canLetApprove?: boolean;
};

const STEPS: { id: SetupStepId; title: string; detail: string; action: string; destination: SetupDestination }[] = [
  { id: "github", title: "Connect GitHub", detail: "Choose the repositories V19 can read and deploy from. GitLab and V19 Code work too.", action: "Connect GitHub", destination: "integrations" },
  { id: "environments", title: "Create environments", detail: "Staging and Production. Production deploys need a second person's approval, and only take a commit that passed Staging (merged pull request, passing tests).", action: "Create environments", destination: "environments" },
  { id: "deploy", title: "Deploy once", detail: "Deploy your main branch to Staging. V19 checks readiness first, helps with anything missing, and keeps a receipt.", action: "Open Deploy", destination: "deployments" },
  { id: "approver", title: "Add an approver", detail: "Production approvals must come from someone other than the person deploying. Invite an approver: they can approve, but not deploy or change settings.", action: "Invite an approver", destination: "permissions" },
];

const hiddenKey = (workspace: string) => `v19.home.setup-hidden.${workspace}`;

/**
 * Creates Staging and Production, gives Production a one-approver rule (a new environment has
 * none) and, once a repository is registered, the recommended Production deploy rule (default
 * branch, merged pull request, passing tests, promoted from Staging). Stops at the first refusal and
 * says which part did not happen; nothing is retried.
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
  // With no repository yet this adds nothing; Deploy offers the same rule once one is registered.
  const deployRule = await desktopClient.applyRecommendedProductionRules().catch(() => null);
  if (!deployRule?.ok) return { ok: false, message: "Staging and Production were created, but Production's deploy rule could not be added. Deploy offers it again when you deploy to Production." };
  return { ok: true };
}

/** The cockpit's step ids for the same four steps. */
const SERVER_STEP: Record<"connect" | "environments" | "deploy" | "team", SetupStepId> = { connect: "github", environments: "environments", deploy: "deploy", team: "approver" };

/**
 * Reads the four steps from the service, the same facts and summaries the cockpit's setup guide
 * shows. Any failure leaves every step unchecked; nothing is shown as done on a guess.
 */
export async function readSetupState(): Promise<SetupState> {
  const unchecked: SetupState = { github: null, environments: null, deploy: null, approver: null };
  try {
    const result = await desktopClient.setupProgress();
    if (!result.ok || !Array.isArray(result.data?.steps)) return unchecked;
    const state: SetupState = { ...unchecked, notes: {} };
    for (const step of result.data.steps) {
      const id = SERVER_STEP[step.id];
      if (!id) continue;
      state[id] = step.done === true;
      if (typeof step.summary === "string" && step.summary) state.notes![id] = step.summary;
      // A one-person workspace's last step reads "Approve your own deploys" (solo self-approval).
      if (typeof step.title === "string" && step.title && step.title !== STEPS.find(item => item.id === id)?.title) state.titles = { ...state.titles, [id]: step.title };
    }
    const candidates = result.data.approverCandidates;
    if (Array.isArray(candidates)) state.approverCandidates = candidates.filter(c => typeof c?.userId === "string" && typeof c?.name === "string").slice(0, 5);
    if (result.data.canLetApprove === true) state.canLetApprove = true;
    return state;
  } catch {
    return unchecked;
  }
}

/**
 * First-run path on Home: connect GitHub, create environments, deploy once, add an approver.
 * Open steps are listed first and finished ones last. Hidden once every step is done, or when the
 * person hides it for this workspace.
 */
export function SetupChecklist({ workspace, active = true, onOpen, read = readSetupState, createStarter = createStarterEnvironments, inviteApprover = openApproverInvite, letApprove = (userId: string) => desktopClient.letApproveProduction(userId) }: {
  workspace: string;
  active?: boolean;
  onOpen: (destination: SetupDestination) => void;
  read?: () => Promise<SetupState>;
  createStarter?: () => Promise<{ ok: true } | { ok: false; message: string }>;
  /** Opens the invite form with the Approver role chosen; false when it could not be opened. */
  inviteApprover?: (organizationId: string) => Promise<boolean>;
  letApprove?: (userId: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [state, setState] = useState<SetupState | undefined>();
  const [starter, setStarter] = useState<{ working: boolean; message: string | null }>({ working: false, message: null });
  const [reload, setReload] = useState(0);
  const [approver, setApprover] = useState<{ working: string | null; message: string | null }>({ working: null, message: null });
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
  const invite = async () => {
    // Falls back to Settings → Workspace when the browser hand-off cannot be made.
    const opened = await inviteApprover(workspace).catch(() => false);
    if (!opened) onOpen("permissions");
  };
  const allow = async (userId: string) => {
    setApprover({ working: userId, message: null });
    const result = await letApprove(userId).catch(() => ({ ok: false as const, error: undefined }));
    setApprover({ working: null, message: result.ok ? null : letApproveErrorMessage("error" in result ? result.error : undefined) });
    setReload(n => n + 1);
  };
  const candidates = state.canLetApprove ? state.approverCandidates ?? [] : [];
  const stepAction = (step: typeof STEPS[number]) => step.id === "approver" ? invite() : onOpen(step.destination);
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
      <button type="button" className="studio-home-setup-secondary" aria-expanded={sampleOpen} onClick={() => setSampleOpen(open => !open)}>{sampleOpen ? "Close sample" : "Try the sample deploy"}</button>
    </div>
    {sampleOpen && <div className="studio-home-setup-sample-body">
      <SampleFirstDeploy onComplete={recordSample} next={<div className="studio-home-setup-sample-next">
        <h4>Now do it for real</h4>
        <p>{doneCount} of {STEPS.length} setup steps done in this workspace. Each real deploy keeps a receipt like this one.</p>
        {next && <button type="button" className="studio-home-setup-primary" onClick={() => void stepAction(next)}>{next.id === "environments" && state.environments === false ? "Create environments" : next.action}</button>}
      </div>} />
    </div>}
    <ol>
      {/* Steps still to do come first, in order; finished ones drop to the bottom as one-line ticks. */}
      {orderActionFirst(STEPS, step => state[step.id] === true ? "done" : "needs_action").map(step => {
        const done = state[step.id] === true;
        return <li key={step.id} data-done={done ? "true" : "false"}>
          {done ? <CheckCircle2 aria-hidden size={18} className="text-emerald-400" /> : <Circle aria-hidden size={18} className="text-zinc-500" />}
          <div>
            <h3>{state.titles?.[step.id] ?? step.title}{done && <span className="sr-only"> (done)</span>}</h3>
            {/* A finished step keeps its title; its explanation is only needed while it is still to do. */}
            {!done && <p>{step.detail}</p>}
            {state.notes?.[step.id] && <p className="studio-home-setup-note">{state.notes[step.id]}</p>}
            {step.id === "environments" && starter.message && <p role="alert" className="studio-home-setup-error">{starter.message}</p>}
            {step.id === "approver" && approver.message && <p role="alert" className="studio-home-setup-error">{approver.message}</p>}
          </div>
          {!done && (step.id === "environments" && state.environments === false
            ? <div className="studio-home-setup-actions">
                <button type="button" className={step.id === next?.id ? "studio-home-setup-primary" : "studio-home-setup-secondary"} disabled={starter.working} onClick={createEnvironments}>{starter.working ? "Creating…" : "Create Staging and Production"}</button>
                <button type="button" className="studio-home-setup-link" onClick={() => onOpen(step.destination)}>Set up myself</button>
              </div>
            : step.id === "approver" && candidates.length
              ? <div className="studio-home-setup-actions">
                  {candidates.map((c, i) => <button key={c.userId} type="button" className={i === 0 && step.id === next?.id ? "studio-home-setup-primary" : "studio-home-setup-secondary"} disabled={approver.working !== null} onClick={() => void allow(c.userId)}>{approver.working === c.userId ? "Saving…" : `Let ${c.name} approve Production`}</button>)}
                  <button type="button" className="studio-home-setup-link" onClick={() => void invite()}>Invite an approver</button>
                </div>
              : <button type="button" className={step.id === next?.id ? "studio-home-setup-primary" : "studio-home-setup-secondary"} onClick={() => void stepAction(step)}>{step.action}</button>)}
        </li>;
      })}
    </ol>
  </section>;
}
