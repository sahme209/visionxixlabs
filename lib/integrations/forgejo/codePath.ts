/**
 * The V19 Code page as one path instead of three stacked forms (pure, no IO).
 *
 * Four steps, in the order a team actually goes: connect the server, rehearse a move, move a
 * repository, hold pull requests to the deploy rules. Each step says what is true now (from real
 * records, never a guess) and the one action that moves it on. Anything that needs a person comes
 * first; otherwise the first unfinished step is the next one.
 */

export type StepId = "connect" | "rehearse" | "move" | "hold";
export type StepState = "done" | "next" | "later" | "needs_you";

export interface CodePathInput {
  connection: { status: "not_connected" | "active" | "needs_attention" | "revoked"; login: string | null; baseUrl: string | null; lastValidatedAt: string | null };
  /** GitHub repositories registered in V19, the ones a move can start from. */
  githubRepositories: number;
  /** Repositories registered in V19 on the V19 Code server. */
  codeRepositories: number;
  /** Of those, how many have at least one enabled deploy rule (so the merge check holds their pull requests). */
  codeRepositoriesWithRules: number;
  /** Move audit events, newest first. */
  moves: MoveEvent[];
  now: Date;
}

export interface MoveEvent {
  kind: "code.repo_move_started" | "code.repo_move_checked" | "code.repo_move_rehearsed" | "code.repo_moved";
  outcome: string;
  summary: string;
  target: string | null;
  at: string;
}

export interface PathStep {
  id: StepId;
  title: string;
  state: StepState;
  /** One line of what is true now. */
  evidence: string;
  /** The one action that moves this step on; null when there is nothing to do here. */
  action: string | null;
}

export interface CodePath {
  steps: PathStep[];
  next: StepId | null;
  /** How many of the four steps are done. */
  done: number;
  /** The latest move activity, for the timeline. Newest first, at most five. */
  recent: Array<{ text: string; when: string; tone: "ok" | "warn" | "bad" }>;
}

export function ago(iso: string | null, now: Date): string {
  if (!iso) return "never";
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (!Number.isFinite(seconds)) return "never";
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function buildCodePath(input: CodePathInput): CodePath {
  const { connection, now } = input;
  const connected = connection.status === "active";
  const latest = (kind: MoveEvent["kind"], outcome?: string) => input.moves.find((m) => m.kind === kind && (outcome === undefined || m.outcome === outcome));
  const lastMove = input.moves.find((m) => m.kind === "code.repo_moved");
  const rehearsed = latest("code.repo_move_rehearsed", "ok");
  const moved = latest("code.repo_moved", "ok");
  const lastCheck = input.moves.find((m) => m.kind === "code.repo_move_checked" || m.kind === "code.repo_move_rehearsed" || m.kind === "code.repo_moved");

  const connect: PathStep = connected
    ? { id: "connect", title: "Connect your server", state: "done", evidence: `Connected${connection.login ? ` as ${connection.login}` : ""}, checked ${ago(connection.lastValidatedAt, now)}`, action: null }
    : connection.status === "needs_attention" || connection.status === "revoked"
      ? { id: "connect", title: "Connect your server", state: "needs_you", evidence: connection.status === "revoked" ? "Disconnected. Nothing on the server is read or checked until it's back." : "The server stopped accepting V19's token.", action: "Reconnect" }
      : { id: "connect", title: "Connect your server", state: "next", evidence: "Your own Git server, run on Forgejo, on a machine you rent.", action: "Connect" };

  let rehearse: PathStep;
  if (rehearsed) rehearse = { id: "rehearse", title: "Rehearse a move", state: "done", evidence: `${rehearsed.target ?? "A copy"} matched GitHub ${ago(rehearsed.at, now)}`, action: "Rehearse another" };
  else if (!connected) rehearse = { id: "rehearse", title: "Rehearse a move", state: "later", evidence: "A full copy under a separate name, checked against GitHub. Nothing on GitHub changes.", action: null };
  else if (input.githubRepositories === 0) rehearse = { id: "rehearse", title: "Rehearse a move", state: "later", evidence: "Register a GitHub repository in V19 first.", action: null };
  else if (lastCheck?.kind === "code.repo_move_checked") rehearse = { id: "rehearse", title: "Rehearse a move", state: "needs_you", evidence: `The copy of ${lastCheck.target ?? "a repository"} didn't match GitHub ${ago(lastCheck.at, now)}. Check it again.`, action: "Check the copy" };
  else rehearse = { id: "rehearse", title: "Rehearse a move", state: "next", evidence: `${plural(input.githubRepositories, "GitHub repository", "GitHub repositories")} can be rehearsed. Nothing on GitHub changes.`, action: "Start a rehearsal" };

  let move: PathStep;
  if (lastMove && lastMove.outcome !== "ok") move = { id: "move", title: "Move a repository", state: "needs_you", evidence: `The move to ${lastMove.target ?? "V19 Code"} stopped after the copy ${ago(lastMove.at, now)}. Run it again to finish.`, action: "Finish the move" };
  else if (moved) move = { id: "move", title: "Move a repository", state: "done", evidence: `${moved.target ?? "A repository"} lives on V19 Code since ${ago(moved.at, now)}; GitHub is its backup`, action: "Move another" };
  else if (!rehearsed) move = { id: "move", title: "Move a repository", state: "later", evidence: "After a rehearsal matches: V19 Code becomes the main copy and GitHub the backup.", action: null };
  else move = { id: "move", title: "Move a repository", state: "next", evidence: "The rehearsal matched. Moving protects main, carries your deploy rules and keeps GitHub as a backup.", action: "Move it" };

  let hold: PathStep;
  if (input.codeRepositoriesWithRules > 0) hold = { id: "hold", title: "Hold pull requests to your rules", state: "done", evidence: `${plural(input.codeRepositoriesWithRules, "repository", "repositories")} on V19 Code held by the merge check`, action: "Check now" };
  else if (input.codeRepositories > 0) hold = { id: "hold", title: "Hold pull requests to your rules", state: "next", evidence: `${plural(input.codeRepositories, "repository", "repositories")} on V19 Code ${input.codeRepositories === 1 ? "has" : "have"} no deploy rule, so nothing holds ${input.codeRepositories === 1 ? "its" : "their"} pull requests.`, action: "Add a deploy rule" };
  else hold = { id: "hold", title: "Hold pull requests to your rules", state: "later", evidence: "A move registers the repository with its deploy rules, so this happens on its own.", action: null };

  const steps = [connect, rehearse, move, hold];
  const next = (steps.find((s) => s.state === "needs_you") ?? steps.find((s) => s.state === "next"))?.id ?? null;
  const recent = input.moves.filter((m) => m.kind !== "code.repo_move_started").slice(0, 5).map((m) => ({
    text: m.summary,
    when: ago(m.at, now),
    tone: m.outcome === "ok" ? "ok" as const : m.kind === "code.repo_move_checked" ? "warn" as const : "bad" as const,
  }));
  return { steps, next, done: steps.filter((s) => s.state === "done").length, recent };
}

/** The page panel each step's work happens in. */
export type Panel = "connect" | "move" | "hold";
export const PANEL_FOR_STEP: Record<StepId, Panel> = { connect: "connect", rehearse: "move", move: "move", hold: "hold" };

/**
 * The order the page shows its panels: the one the next step needs first, then unfinished ones, and
 * finished ones last, folded away behind one line of what is true. Without a path (records
 * unreadable), the plain order, nothing folded.
 */
export function panelOrder(path: CodePath | null): Array<{ panel: Panel; folded: string | null }> {
  const plain: Panel[] = ["connect", "move", "hold"];
  if (!path) return plain.map((panel) => ({ panel, folded: null }));
  const evidenceIfDone = (id: StepId) => {
    const step = path.steps.find((s) => s.id === id);
    return step?.state === "done" ? step.evidence : null;
  };
  const finished: Record<Panel, string | null> = { connect: evidenceIfDone("connect"), move: evidenceIfDone("move"), hold: evidenceIfDone("hold") };
  const first = path.next ? PANEL_FOR_STEP[path.next] : null;
  const rank = (p: Panel) => (p === first ? 0 : finished[p] ? 2 : 1);
  return [...plain].sort((a, b) => rank(a) - rank(b)).map((panel) => ({ panel, folded: panel === first ? null : finished[panel] }));
}
