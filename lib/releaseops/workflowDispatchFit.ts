/**
 * Why a deploy workflow can't be started from V19, in plain words. Pure.
 *
 * Two halves:
 * - `workflowDispatchFit` reads the workflow file before anything runs (Check readiness) and says whether
 *   GitHub would accept the inputs V19 is about to send: a workflow_dispatch trigger, no input V19 sends that
 *   the file doesn't declare, no required input V19 leaves out, and choice/boolean/number inputs only where
 *   the value can fit. GitHub refuses the whole run for any of these, so finding them first saves a failed
 *   deploy.
 * - `explainWorkflowDispatchFailure` turns the refusal GitHub (or V19's own pre-write check) actually gave
 *   into a sentence a person can act on, instead of "GitHub didn't accept the run".
 */
import { parseDocument } from "yaml";

import { parseWorkflowDispatchInputs, type WorkflowDispatchInput } from "@/lib/connectors/github/workflowDispatchInputs";

export type WorkflowFitProblem =
  | { kind: "no_dispatch_trigger" }
  | { kind: "unexpected_inputs"; names: string[] }
  | { kind: "missing_required"; names: string[] }
  | { kind: "value_not_allowed"; name: string; value: string; options: string[] }
  | { kind: "wrong_type"; name: string; type: WorkflowDispatchInput["type"] };

/** Whether the file has a workflow_dispatch trigger; null when it can't be read as a workflow. */
export function hasWorkflowDispatchTrigger(source: string): boolean | null {
  try {
    const doc = parseDocument(source, { version: "1.2", uniqueKeys: true });
    if (doc.errors.length) return null;
    const root = doc.toJS({ maxAliasCount: 0 }) as unknown;
    if (!root || typeof root !== "object" || Array.isArray(root)) return null;
    const on = (root as Record<string, unknown>).on;
    if (typeof on === "string") return on === "workflow_dispatch";
    if (Array.isArray(on)) return on.includes("workflow_dispatch");
    if (on && typeof on === "object") return Object.hasOwn(on, "workflow_dispatch");
    return null;
  } catch {
    return null;
  }
}

/**
 * Problems GitHub would refuse the run for, or "unknown" when the file can't be read as a workflow
 * (callers then don't block: GitHub's own answer at dispatch is explained instead).
 * `sent` maps each input V19 will send to its value, or null when the value is only known at dispatch.
 */
export function workflowDispatchFit(source: string, sent: Record<string, string | null>): WorkflowFitProblem[] | "unknown" {
  const trigger = hasWorkflowDispatchTrigger(source);
  if (trigger === null) return "unknown";
  if (!trigger) return [{ kind: "no_dispatch_trigger" }];
  let declared: WorkflowDispatchInput[];
  try { declared = parseWorkflowDispatchInputs(source); } catch { return "unknown"; }
  const byName = new Map(declared.map((input) => [input.name, input]));
  const problems: WorkflowFitProblem[] = [];
  const unexpected = Object.keys(sent).filter((name) => !byName.has(name));
  if (unexpected.length) problems.push({ kind: "unexpected_inputs", names: unexpected });
  const missing = declared.filter((input) => input.required && input.defaultValue === undefined && !Object.hasOwn(sent, input.name)).map((input) => input.name);
  if (missing.length) problems.push({ kind: "missing_required", names: missing });
  for (const [name, value] of Object.entries(sent)) {
    const input = byName.get(name);
    if (!input) continue;
    if (input.type === "choice" && input.options) {
      if (value !== null && !input.options.includes(value)) problems.push({ kind: "value_not_allowed", name, value, options: input.options });
      else if (value === null) problems.push({ kind: "wrong_type", name, type: input.type });
    } else if (input.type === "boolean" || input.type === "number") {
      problems.push({ kind: "wrong_type", name, type: input.type });
    }
  }
  return problems;
}

const list = (names: readonly string[]) => names.map((n) => `"${n}"`).join(names.length === 2 ? " and " : ", ");

/** One paragraph for the readiness check, naming the file and the fix. */
export function workflowFitMessage(problems: readonly WorkflowFitProblem[], workflowFile: string): string {
  const parts = problems.map((p) => {
    switch (p.kind) {
      case "no_dispatch_trigger": return `${workflowFile} has no workflow_dispatch trigger, so V19 can't start it. Add "workflow_dispatch:" under "on:".`;
      case "unexpected_inputs": return `${workflowFile} doesn't declare ${p.names.length === 1 ? "the input" : "the inputs"} ${list(p.names)} that V19 sends, and GitHub refuses a run with inputs the file doesn't list. Add ${p.names.length === 1 ? "it" : "them"} under workflow_dispatch.inputs as optional strings, or point this environment at a workflow made for V19 in Settings → Environments.`;
      case "missing_required": return `${workflowFile} requires ${list(p.names)}, which V19 doesn't send. Make ${p.names.length === 1 ? "it" : "them"} optional or give ${p.names.length === 1 ? "it" : "them"} a default.`;
      case "value_not_allowed": return `${workflowFile} only accepts ${list(p.options)} for "${p.name}", and V19 sends "${p.value}". Add "${p.value}" to its options, or make "${p.name}" a plain string input.`;
      case "wrong_type": return `${workflowFile} declares "${p.name}" as a ${p.type} input, but V19 sends a commit, digest or record id there. Make "${p.name}" a plain string input.`;
    }
  });
  return `${parts.join(" ")} Nothing was deployed.`;
}

function githubMessage(body: string): string {
  const trimmed = body.trim();
  try {
    const parsed = JSON.parse(trimmed) as { message?: unknown };
    if (typeof parsed.message === "string") return parsed.message;
  } catch { /* GitHub's body may be cut short; fall back to the message field as text. */ }
  const match = /"message"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(trimmed);
  return (match ? match[1].replace(/\\(["\\/])/g, "$1") : trimmed).slice(0, 240);
}

/**
 * Plain words for a definite dispatch refusal (see isDefiniteWorkflowDispatchRejection). Every sentence
 * ends by saying nothing was deployed, because V19 released the reservation.
 */
export function explainWorkflowDispatchFailure(error: string, workflowFile: string | null): string {
  const file = workflowFile ?? "The deploy workflow";
  const raw = error.replace(/^workflow_dispatch_failed:\s*/, "");
  if (raw === "github_write_authority_unavailable") {
    return "V19 couldn't confirm its deployment record just before contacting GitHub, so nothing was sent to GitHub. This isn't a problem with your workflow; try again in a moment.";
  }
  const status = /^github_(\d{3}):\s?([\s\S]*)$/.exec(raw);
  if (!status) return `GitHub didn't start ${file}. Nothing was deployed.`;
  const code = Number(status[1]);
  const message = githubMessage(status[2] ?? "");
  const done = " Nothing was deployed.";
  if (code === 422) {
    const unexpected = /Unexpected inputs provided:\s*\[([^\]]*)\]/i.exec(message);
    if (unexpected) {
      const names = Array.from(unexpected[1].matchAll(/"([^"]+)"/g), (m) => m[1]);
      if (names.length) return workflowFitMessage([{ kind: "unexpected_inputs", names }], file);
    }
    if (/does not have 'workflow_dispatch' trigger/i.test(message)) return workflowFitMessage([{ kind: "no_dispatch_trigger" }], file);
    const required = /Required input '([^']+)' not provided/i.exec(message);
    if (required) return workflowFitMessage([{ kind: "missing_required", names: [required[1]] }], file);
    const notAllowed = /Provided value '([^']*)' for input '([^']+)' not in the list of allowed values/i.exec(message);
    if (notAllowed) return `${file} only accepts certain values for "${notAllowed[2]}", and V19 sent "${notAllowed[1]}". Add it to that input's options, or make "${notAllowed[2]}" a plain string input.${done}`;
    if (/No ref found/i.test(message)) return `GitHub couldn't find the branch or tag you're deploying in this repository.${done}`;
    return `GitHub refused to start ${file}: ${message}${done}`;
  }
  if (code === 404) return `GitHub couldn't find ${file} on the branch you're deploying, or the V19 GitHub App can't see this repository. Check the file is in .github/workflows on that branch and the app is installed on the repository.${done}`;
  if (code === 403 && /rate limit/i.test(message)) return `GitHub is rate-limiting V19 for this repository. Try again in a few minutes.${done}`;
  if (code === 403) return `The V19 GitHub App isn't allowed to start workflows in this repository. It needs the "Actions: Read and write" permission; accept the app's permission request in GitHub, then try again.${done}`;
  if (code === 401) return `GitHub rejected V19's access to this repository. Reconnect the GitHub App in Settings → Integrations, then try again.${done}`;
  if (code === 429) return `GitHub is rate-limiting V19 for this repository. Try again in a few minutes.${done}`;
  return `GitHub refused to start ${file}${message ? `: ${message}` : ""}.${done}`;
}

/** The inputs governedDeploy sends a workflow target (keep in step with its dispatchWorkflow call). */
export function v19WorkflowInputs(input: { environmentSlug: string; commitSha: string; variables: boolean }): Record<string, string | null> {
  return {
    environment: input.environmentSlug,
    commit: input.commitSha,
    digest: null,
    v19_execution: null,
    ...(input.variables ? { v19_variables: null } : {}),
  };
}
