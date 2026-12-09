/**
 * Home plan: the steps that carry out a goal, each one a real V19 action. Change request, checks,
 * approval request, governed deploy or exact rollback, run status and Agent hand-off all call the
 * same server routes as Deployments and Tickets, so every policy, check, window and approval gate
 * still applies. Nothing runs until the person presses a step's button or "Run the plan", which
 * runs the steps in order and stops wherever a person is needed (approval, change window, rollback
 * confirm) or a step is refused.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Play, RotateCcw, Square, X } from "lucide-react";
import { desktopClient, type DeploymentExecution } from "../../lib/desktopClient";
import { humanError } from "../../lib/errorMessages";
import { announceDeploymentStarted } from "../../lib/deploymentEvents";
import { setNavigationIntent } from "../../lib/navigationIntent";
import { deployRefusalMessage } from "../deploy/deployShared";
import { StatusIconChip, type StatusShape, type StatusTone } from "../StatusBadge";
import { findRollbackTarget, type RollbackTarget } from "../../../../lib/releaseops/rollbackTarget";
import { restoreSummary } from "../../../../lib/rollbackConfig/rollbackConfigKernel";
import { RollbackConfigNote } from "../deploy/RollbackConfigNote";
import { isScheduledDeployDue, nextOpeningAfterRefusal } from "../../../../lib/releaseops/scheduledDeploy";
import { formatInRuleZone, parseChangeWindowRule } from "../../../../lib/releaseops/environmentChangeWindow";
import { handoffText, planSteps, runStatusText, type PlanOutcome, type PlanStepId, type PlanTarget } from "../../lib/homePlan";
import type { SavedReleaseLink } from "../../views/WelcomeView";

type StepState =
  | { kind: "todo" } | { kind: "running" } | { kind: "skipped"; message: string }
  | { kind: "done"; message: string } | { kind: "waiting"; message: string } | { kind: "blocked"; message: string };

type Blocker = { error: string; message?: string };
const WINDOW_BLOCKERS = new Set(["outside_change_window", "deployment_freeze_active"]);
const APPROVAL_BLOCKER = "deploy_approval_required";

const visual: Record<StepState["kind"], { tone: StatusTone; shape: StatusShape; label: string }> = {
  todo: { tone: "neutral", shape: "dot", label: "To do" },
  running: { tone: "blue", shape: "running", label: "Running" },
  skipped: { tone: "neutral", shape: "closed", label: "Not needed" },
  done: { tone: "green", shape: "success", label: "Done" },
  waiting: { tone: "amber", shape: "waiting", label: "Waiting" },
  blocked: { tone: "red", shape: "failure", label: "Blocked" },
};

const blockerText = (blocker: Blocker, rule: unknown) => blocker.message?.trim() || deployRefusalMessage(blocker.error, rule);
const short = (sha: string | null | undefined) => (sha ?? "").slice(0, 7);

export function HomePlanRunner({ target, changeWindowRule, deployBlockedReason, active = true, onOpenRelease, onOpenDeployments, onHandOff, onClose }: {
  target: PlanTarget;
  changeWindowRule?: unknown;
  /** Set when this person can't deploy or roll back; those steps show it instead of a button. */
  deployBlockedReason?: string;
  active?: boolean;
  onOpenRelease?: (release: SavedReleaseLink) => void;
  onOpenDeployments: () => void;
  onHandOff: (text: string, repository?: string) => void;
  onClose: () => void;
}) {
  const steps = useMemo(() => planSteps(target), [target]);
  const owner = useRef(desktopClient.config);
  const ownedNow = () => owner.current === desktopClient.config;
  const [states, setStates] = useState<Partial<Record<PlanStepId, StepState>>>({});
  const stateOf = (id: PlanStepId): StepState => states[id] ?? { kind: "todo" };
  const setStep = (id: PlanStepId, state: StepState) => { if (ownedNow()) setStates((current) => ({ ...current, [id]: state })); };

  const keys = useRef({ request: crypto.randomUUID(), deploy: crypto.randomUUID(), rollback: crypto.randomUUID() });
  const [release, setRelease] = useState<SavedReleaseLink>();
  const [readiness, setReadiness] = useState<{ commit: string; blockers: Blocker[] }>();
  const [rollbackTarget, setRollbackTarget] = useState<Extract<RollbackTarget, { kind: "target" }>>();
  const [confirmRollback, setConfirmRollback] = useState(false);
  // Secrets and flags the rollback leaves as they are now, ticked in its confirm to be asked back afterwards.
  const [restore, setRestore] = useState<string[]>([]);
  const [scheduledAt, setScheduledAt] = useState<string>();
  const [execution, setExecution] = useState<DeploymentExecution | null>();
  const environmentId = target.environment.id;
  const ruleZone = (() => { const parsed = parseChangeWindowRule(changeWindowRule ?? null); return parsed.kind === "rule" ? parsed.rule.timeZone : undefined; })();

  async function saveChangeRequest() {
    setStep("change_request", { kind: "running" });
    const repoName = target.repository.split("/").pop() || target.repository;
    const title = target.text.trim().replace(/\s+/g, " ").slice(0, 200);
    const details = [target.text.trim(), "", `Repository: ${target.repository}`, `Environment: ${target.environment.name} (${target.environment.slug})`,
      ...(target.goal === "ship" ? [`Source: ${target.sourceKind ?? "branch"} ${target.sourceRef ?? "main"}`] : ["Goal: roll back to the last good version"]),
      "", "Created from a Home plan in the V19 desktop app."].join("\n");
    const result = await desktopClient.createReleaseResolutionDraft({ title, applications: [repoName], requestDetails: details }, keys.current.request)
      .catch(() => ({ ok: false as const, error: "unavailable" }));
    if (!result.ok) { setStep("change_request", { kind: "blocked", message: humanError(result.error, "The change request wasn't saved. Try again; it won't be saved twice.") }); return; }
    if (ownedNow()) setRelease({ id: result.data.id, version: result.data.version });
    setStep("change_request", { kind: "done", message: `Saved as a draft change request: "${result.data.title}". Submit it from the request when it's ready for review.` });
  }

  async function runChecks(after?: "approval", quiet = false) {
    if (!quiet) setStep("checks", { kind: "running" });
    const result = await desktopClient.preflightAwsDeploy({ repositoryFullName: target.repository, environmentId, sourceRef: target.sourceRef ?? "main", sourceKind: target.sourceKind ?? "branch" })
      .catch(() => ({ ok: false as const, error: "unavailable" }));
    if (!result.ok) {
      if (!quiet) setStep("checks", { kind: "blocked", message: humanError(result.error, "V19 couldn't check this deployment. Check the repository, branch or tag and try again.") });
      return;
    }
    const blockers = result.data.blockers ?? [];
    if (!ownedNow()) return;
    setReadiness({ commit: result.data.sourceCommitSha, blockers });
    const commit = short(result.data.sourceCommitSha);
    const risk = result.data.risk ? ` Risk: ${result.data.risk.level}${result.data.risk.reasons.length ? ` (${result.data.risk.reasons.slice(0, 2).join("; ")})` : ""}.` : "";
    const provenance = result.data.provenance ? ` Build provenance verified (${result.data.provenance.slsa ? "SLSA" : "signed attestation"}).` : "";
    const hard = blockers.filter((blocker) => blocker.error !== APPROVAL_BLOCKER && !WINDOW_BLOCKERS.has(blocker.error));
    const needsApproval = blockers.some((blocker) => blocker.error === APPROVAL_BLOCKER);
    const windowClosed = blockers.some((blocker) => WINDOW_BLOCKERS.has(blocker.error));
    if (hard.length) {
      setStep("checks", { kind: "blocked", message: `Commit ${commit} isn't ready: ${hard.map((blocker) => blockerText(blocker, changeWindowRule)).join(" ")}` });
    } else {
      const notes = [needsApproval ? "it needs approval" : "", windowClosed ? "the change window is closed now" : ""].filter(Boolean).join(" and ");
      setStep("checks", { kind: "done", message: `Commit ${commit} passes the checks${notes ? `, but ${notes}` : ""}.${risk}${provenance}` });
    }
    if (!needsApproval) {
      setStep("approval", after === "approval"
        ? { kind: "done", message: `Approved: ${commit} no longer needs approval.` }
        : { kind: "skipped", message: `${target.environment.name} doesn't need approval for this commit.` });
    } else if (after === "approval") {
      setStep("approval", { kind: "waiting", message: "Still waiting for approvers. They decide under Deployments → Approvals, in Slack or Teams, or in the web cockpit." });
    }
  }

  async function requestApproval() {
    if (!readiness) return;
    setStep("approval", { kind: "running" });
    const reason = `Home plan: ${target.text.trim()}`.slice(0, 500);
    const result = await desktopClient.requestDeployApproval({ environmentId, repositoryFullName: target.repository, commitSha: readiness.commit, reason })
      .catch(() => ({ ok: false as const, error: "unavailable" }));
    if (!result.ok) { setStep("approval", { kind: "blocked", message: humanError(result.error, "The approval request wasn't sent. Try again.") }); return; }
    const request = result.data.request;
    setStep("approval", { kind: "waiting", message: `${result.data.existing ? "Already requested" : "Requested"} for ${short(readiness.commit)}: ${request.approvals} of ${request.requiredApprovals} approvals. Approvers decide under Deployments → Approvals, in Slack or Teams, or in the web cockpit.` });
  }

  function trackExecution(next: DeploymentExecution | null, tracked: boolean, label: "deployment" | "rollback") {
    if (!ownedNow()) return;
    setExecution(next);
    setStep("watch", next ? { kind: "running" } : { kind: "waiting", message: tracked ? `The ${label} started. Follow it in Deployments.` : `The ${label} started, but V19 can't follow this run from here. Follow it in Deployments.` });
  }

  async function deploy() {
    setStep("deploy", { kind: "running" });
    setScheduledAt(undefined);
    const result = await desktopClient.triggerAwsDeploy({ repositoryFullName: target.repository, environmentId, sourceRef: target.sourceRef ?? "main", sourceKind: target.sourceKind ?? "branch", idempotencyKey: keys.current.deploy })
      .catch(() => ({ ok: false as const, error: "unavailable" }));
    if (!result.ok) {
      const opening = nextOpeningAfterRefusal(result.error, changeWindowRule ?? null, new Date());
      if (opening) { setStep("deploy", { kind: "waiting", message: `The change window is closed. It next opens ${formatInRuleZone(opening, ruleZone)}.` }); if (ownedNow()) setScheduledAt(opening); return; }
      setStep("deploy", { kind: "blocked", message: deployRefusalMessage(result.error, changeWindowRule) });
      if (result.error === APPROVAL_BLOCKER) void runChecks();
      return;
    }
    keys.current.deploy = crypto.randomUUID();
    announceDeploymentStarted();
    setStep("deploy", { kind: "done", message: `Started ${result.data.sourceKind} ${result.data.sourceRef} in ${target.environment.name}.` });
    trackExecution(result.data.execution, result.data.trackingAvailable, "deployment");
  }

  // "Deploy when the window opens": the app sends it again at the opening; every gate is checked then.
  const [waitingForWindow, setWaitingForWindow] = useState(false);
  useEffect(() => {
    if (!waitingForWindow || !scheduledAt) return;
    const tick = () => { if (isScheduledDeployDue(scheduledAt, new Date())) { setWaitingForWindow(false); void deploy(); } };
    const timer = window.setInterval(tick, 15_000);
    tick();
    return () => window.clearInterval(timer);
  }, [waitingForWindow, scheduledAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Waiting for approvers: check again every 15 seconds, wherever you are in the app, so the plan
  // moves on as soon as the last approver decides.
  const approvalWaiting = (states.approval?.kind ?? "todo") === "waiting";
  useEffect(() => {
    if (!approvalWaiting) return;
    const timer = window.setInterval(() => { void runChecks("approval", true); }, 15_000);
    return () => window.clearInterval(timer);
  }, [approvalWaiting]); // eslint-disable-line react-hooks/exhaustive-deps

  async function findVersion() {
    setStep("find_version", { kind: "running" });
    const result = await desktopClient.listDeploymentExecutions(environmentId).catch(() => ({ ok: false as const, error: "unavailable" }));
    if (!result.ok) { setStep("find_version", { kind: "blocked", message: humanError(result.error, "Deployments for this environment couldn't be read. Try again.") }); return; }
    const found = findRollbackTarget(result.data.executions, environmentId, target.repository);
    if (found.kind === "none") {
      setStep("find_version", { kind: "blocked", message: found.reason === "no_deployments"
        ? `No deployments of ${target.repository} are recorded in ${target.environment.name}, so there is nothing to roll back.`
        : `Only the version deployed now is recorded in ${target.environment.name}, so there is no earlier good version to roll back to.` });
      return;
    }
    if (ownedNow()) setRollbackTarget(found);
    const when = new Date(found.to.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    setStep("find_version", { kind: "done", message: `Last good version: ${short(found.to.sourceCommitSha)} (${found.to.sourceKind} ${found.to.sourceRef}), deployed ${when}. Now running: ${short(found.from.sourceCommitSha) || "unknown"}.` });
  }

  async function rollBack() {
    if (!rollbackTarget) return;
    setConfirmRollback(false);
    setStep("rollback", { kind: "running" });
    const result = await desktopClient.rollbackDeployment({ executionId: rollbackTarget.to.id, idempotencyKey: keys.current.rollback })
      .catch(() => ({ ok: false as const, error: "unavailable" }));
    if (!result.ok) {
      const opening = nextOpeningAfterRefusal(result.error, changeWindowRule ?? null, new Date());
      setStep("rollback", { kind: opening ? "waiting" : "blocked", message: opening ? `The change window is closed. It next opens ${formatInRuleZone(opening, ruleZone)}; roll back then, or use the audited emergency bypass in Deployments.` : deployRefusalMessage(result.error, changeWindowRule) });
      return;
    }
    keys.current.rollback = crypto.randomUUID();
    announceDeploymentStarted();
    let message = `Started the rollback to ${short(result.data.rolledBackTo) || short(rollbackTarget.to.sourceCommitSha)}.`;
    if (restore.length) {
      const back = await desktopClient.rollbackConfigRestore(rollbackTarget.to.id, restore).catch(() => ({ ok: false as const, error: "unavailable" }));
      message += back.ok ? ` ${restoreSummary(back.data.outcomes)}` : " Asking to restore the ticked secrets and flags failed; do it from Secrets or Flags.";
      setRestore([]);
    }
    setStep("rollback", { kind: "done", message });
    trackExecution(result.data.execution, result.data.trackingAvailable !== false, "rollback");
  }

  // Watch: follow the run every 5 seconds while Home is open, until it finishes.
  useEffect(() => {
    if (!execution || !active) return;
    let live = true;
    const observe = async () => {
      const result = await desktopClient.observeDeploymentExecution(execution.id).catch(() => null);
      if (!live || !ownedNow()) return;
      const run = result?.ok ? result.data : execution;
      const status = runStatusText(run.status, run.conclusion);
      setStep("watch", status.finished ? { kind: status.ok ? "done" : "blocked", message: status.text } : { kind: "running" });
      if (result?.ok && result.data.status !== execution.status) setExecution(result.data);
      return status.finished;
    };
    void observe();
    const timer = window.setInterval(() => { void observe().then((finished) => { if (finished) window.clearInterval(timer); }); }, 5000);
    return () => { live = false; window.clearInterval(timer); };
  }, [execution?.id, active]); // eslint-disable-line react-hooks/exhaustive-deps

  const outcomes: PlanOutcome[] = steps.flatMap((step) => {
    const state = stateOf(step.id);
    return "message" in state ? [{ step: step.id, summary: `${step.title}: ${state.message}` }] : [];
  });
  const finished = steps.filter((step) => ["done", "skipped"].includes(stateOf(step.id).kind)).length;
  const running = steps.some((step) => stateOf(step.id).kind === "running" && step.id !== "watch");
  const checksDone = stateOf("checks").kind === "done";
  const approvalClear = ["done", "skipped"].includes(stateOf("approval").kind);
  const deployed = ["done"].includes(stateOf(target.goal === "rollback" ? "rollback" : "deploy").kind);
  const blockedStep = steps.find((step) => stateOf(step.id).kind === "blocked" && step.id !== "watch");

  // "Run the plan": take the next step that needs no person, in order. Stop at a refusal, at a
  // rollback confirm, or once the run is started; approvals and closed windows wait in place.
  const [autoRun, setAutoRun] = useState(false);
  const [autoNote, setAutoNote] = useState<string>();
  useEffect(() => {
    if (!autoRun || running) return;
    if (blockedStep) { setAutoRun(false); setAutoNote(`Stopped at "${blockedStep.title}". Fix what it says, then run the plan again.`); return; }
    const next = (id: PlanStepId) => steps.some((step) => step.id === id) && stateOf(id).kind === "todo";
    if (next("change_request")) { void saveChangeRequest(); return; }
    if (target.goal === "rollback") {
      if (next("find_version")) { void findVersion(); return; }
      if (stateOf("rollback").kind === "todo" && rollbackTarget && deployBlockedReason) { setAutoRun(false); setAutoNote(`The last good version is found. ${deployBlockedReason}`); return; }
      if (stateOf("rollback").kind === "todo" && rollbackTarget) {
        setConfirmRollback(true); setAutoRun(false);
        setAutoNote(`Ready to roll back to ${short(rollbackTarget.to.sourceCommitSha)}. Confirm it on the Roll back step.`);
      }
      return;
    }
    if (next("checks")) { void runChecks(); return; }
    if (!readiness) return;
    if (next("approval") && readiness.blockers.some((blocker) => blocker.error === APPROVAL_BLOCKER)) { void requestApproval(); return; }
    if (!checksDone || !approvalClear) return;
    if (deployBlockedReason) { setAutoRun(false); setAutoNote(`Checks and approval are done. ${deployBlockedReason}`); return; }
    const deployState = stateOf("deploy").kind;
    if (deployState === "todo") { void deploy(); return; }
    if (deployState === "waiting" && scheduledAt && !waitingForWindow) { setWaitingForWindow(true); return; }
    if (deployState === "done") { setAutoRun(false); setAutoNote(undefined); }
  }, [autoRun, states, readiness, rollbackTarget, scheduledAt, waitingForWindow]); // eslint-disable-line react-hooks/exhaustive-deps

  function autoStatus(): string {
    if (stateOf("approval").kind === "waiting") return "Waiting for approvers. V19 checks every 15 seconds and deploys once approved.";
    if (waitingForWindow && scheduledAt) return `Waiting for the change window. Deploys ${formatInRuleZone(scheduledAt, ruleZone)} if V19 is open.`;
    return "Running the plan. It stops for approvals, the change window and anything that needs you.";
  }

  const [confirmClose, setConfirmClose] = useState(false);
  const inFlight = autoRun || waitingForWindow || running || stateOf("approval").kind === "waiting" || stateOf("watch").kind === "running";
  function startPlan() {
    // A refused step is tried again; everything already done stays done.
    if (ownedNow()) setStates((current) => Object.fromEntries(Object.entries(current).map(([id, state]) =>
      [id, state?.kind === "blocked" && id !== "watch" ? { kind: "todo" } : state])) as typeof current);
    setAutoNote(undefined);
    setAutoRun(true);
  }
  function stopPlan() { setAutoRun(false); setWaitingForWindow(false); setAutoNote("Stopped. Nothing else runs until you press a step or run the plan again."); }

  function action(id: PlanStepId) {
    const state = stateOf(id);
    const button = (label: string, onClick: () => void, disabled = false, hint?: string) => <button type="button" className="home-plan-action" disabled={disabled || running || !active} title={hint} onClick={onClick}>{label}</button>;
    const deployBlocked = deployBlockedReason ? <p className="home-plan-note">{deployBlockedReason}</p> : null;
    switch (id) {
      case "change_request":
        if (state.kind === "done" && release && onOpenRelease) return button("Open request", () => onOpenRelease(release));
        return state.kind === "done" ? null : button(state.kind === "blocked" ? "Try again" : "Save change request", () => void saveChangeRequest());
      case "checks":
        if (deployed) return null;
        return button(readiness ? "Run checks again" : "Run checks", () => void runChecks());
      case "approval":
        if (state.kind === "waiting") return button("Check again", () => void runChecks("approval"));
        if (!readiness || state.kind === "skipped" || state.kind === "done") return null;
        if (!readiness.blockers.some((blocker) => blocker.error === APPROVAL_BLOCKER)) return null;
        return button(state.kind === "blocked" ? "Try again" : "Request approval", () => void requestApproval());
      case "deploy":
        if (deployBlockedReason) return deployBlocked;
        if (state.kind === "done") return null;
        if (state.kind === "waiting" && scheduledAt) return waitingForWindow
          ? <span className="home-plan-inline"><span className="home-plan-note">Deploys at the opening if V19 is still open.</span>{button("Cancel", () => { setWaitingForWindow(false); setAutoRun(false); })}</span>
          : <span className="home-plan-inline">{button("Deploy when the window opens", () => setWaitingForWindow(true))}{button("Try now", () => void deploy())}</span>;
        return button("Deploy now", () => void deploy(), !checksDone || !approvalClear, !checksDone ? "Run the checks first." : !approvalClear ? "Get approval first." : undefined);
      case "find_version":
        return state.kind === "done" ? null : button(state.kind === "blocked" ? "Check again" : "Find version", () => void findVersion());
      case "rollback":
        if (deployBlockedReason) return deployBlocked;
        if (state.kind === "done") return null;
        if (!rollbackTarget) return button("Roll back", () => undefined, true, "Find the last good version first.");
        return confirmRollback
          ? (
            <span className="home-plan-rollback">
              <RollbackConfigNote executionId={rollbackTarget.to.id} onChoice={(c) => setRestore(c.items)} />
              <span className="home-plan-inline">{button(`Confirm: redeploy ${short(rollbackTarget.to.sourceCommitSha)}${restore.length ? ` and restore ${restore.length}` : ""}`, () => void rollBack())}{button("Cancel", () => { setConfirmRollback(false); setRestore([]); })}</span>
            </span>
          )
          : button(`Roll back to ${short(rollbackTarget.to.sourceCommitSha)}`, () => setConfirmRollback(true));
      case "watch":
        return state.kind === "todo" ? null : button("Open in Deployments", () => {
          // Open this plan's own run, never whichever run happens to be newest.
          setNavigationIntent(execution ? { view: "deployment-requests", filter: "run", runId: execution.id } : { view: "deployment-requests", filter: "runs" });
          onOpenDeployments();
        });
      case "agent":
        return button(state.kind === "done" ? "Hand off again" : "Hand off", () => {
          onHandOff(handoffText(target, outcomes.filter((outcome) => outcome.step !== "agent")), target.repository || undefined);
          setStep("agent", { kind: "done", message: "Sent to the Agent with every step's outcome so far. Its answer is in the Agent tab." });
        });
    }
  }

  return <section className="home-plan" aria-label="Plan">
    <header className="home-plan-header">
      <div>
        <p className="home-plan-kind">{target.goal === "rollback" ? "Roll back plan" : "Ship plan"}</p>
        <h2 className="home-plan-title">{target.text.trim()}</h2>
        <p className="home-plan-scope">
          <span>{target.repository}</span><span aria-hidden="true">·</span><span>{target.environment.name}</span>
          {target.goal === "ship" && <><span aria-hidden="true">·</span><span>{target.sourceKind === "tag" ? "tag" : "branch"} {target.sourceRef}</span></>}
        </p>
      </div>
      <span className="home-plan-progress" aria-live="polite">{finished} of {steps.length} done</span>
      <button type="button" className="home-plan-close" aria-label="Close plan" onClick={() => inFlight ? setConfirmClose(true) : onClose()}><X size={14} aria-hidden="true" /></button>
    </header>
    {confirmClose && <div className="home-plan-bar" role="alertdialog" aria-label="Close this plan?">
      <span>This plan is still working. Closing stops it here; anything already started (a deployment, an approval request) carries on and stays in Deployments.</span>
      <span className="home-plan-inline">
        <button type="button" className="home-plan-action" onClick={() => { stopPlan(); onClose(); }}>Stop and close</button>
        <button type="button" className="home-plan-action" onClick={() => setConfirmClose(false)}>Keep it</button>
      </span>
    </div>}
    {!deployed && !confirmClose && <div className="home-plan-bar" data-running={autoRun || undefined}>
      <span aria-live="polite">{autoRun ? autoStatus() : autoNote ?? (target.goal === "rollback"
        ? "Run the plan to find the last good version. You confirm the rollback yourself."
        : "Run the plan to go through every step in order. It stops for approvals, the change window and anything that needs you.")}</span>
      {autoRun
        ? <button type="button" className="home-plan-action" onClick={stopPlan}><Square size={11} aria-hidden="true" />Stop</button>
        : <button type="button" className="home-plan-run" disabled={!active || running || (Boolean(deployBlockedReason) && target.goal === "ship" && checksDone && approvalClear)} onClick={startPlan}><Play size={12} aria-hidden="true" />{blockedStep || autoNote ? "Run the plan again" : "Run the plan"}</button>}
    </div>}
    <ol className="home-plan-steps">
      {steps.map((step, index) => {
        const state = stateOf(step.id);
        const look = visual[state.kind];
        return <li key={step.id} className="home-plan-step" data-state={state.kind} aria-label={`Step ${index + 1}: ${step.title}, ${look.label}`}>
          <StatusIconChip tone={look.tone} shape={look.shape} />
          <div className="home-plan-step-body">
            <p className="home-plan-step-title">{step.title}<span className="home-plan-step-state">{look.label}</span></p>
            <p className="home-plan-step-detail" role={state.kind === "blocked" ? "alert" : undefined}>{"message" in state ? state.message : step.detail}</p>
          </div>
          <div className="home-plan-step-action">{action(step.id)}</div>
        </li>;
      })}
    </ol>
    <footer className="home-plan-footer">
      <span>Every step goes through the same policy, checks, change windows and approvals as Deployments.</span>
      <button type="button" className="home-plan-link" onClick={onOpenDeployments}>Deployments<ArrowUpRight size={12} aria-hidden="true" /></button>
      <button type="button" className="home-plan-link" onClick={onClose}><RotateCcw size={12} aria-hidden="true" />New plan</button>
    </footer>
  </section>;
}
