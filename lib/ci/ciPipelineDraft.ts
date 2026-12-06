/**
 * Test steps editor (pure, no IO): turn what the person (or the Agent) put in the editor into a
 * `.v19/ci.json` file, check it with the same parser the runner uses, and say in plain words what
 * changes. Saving never writes to the default branch: it opens a pull request (lib/ci/ciPipelineChange.ts),
 * so the change to the test steps goes through the same review and merge check as any other change.
 */
import { CI_DEFAULT_IMAGE, CI_DEFAULT_TIMEOUT_MINUTES, parsePipeline, type CiPipeline, type CiPipelineError } from "./ciKernel";

/** The images the editor offers. The runner accepts any Debian node image; these are the common ones. */
export const CI_EDITOR_IMAGES = ["node:24-bookworm", "node:24-bookworm-slim", "node:22-bookworm", "node:22-bookworm-slim", "node:20-bookworm"] as const;

export interface PipelineDraftInput {
  image?: unknown;
  timeoutMinutes?: unknown;
  packages?: unknown;
  env?: unknown;
  /** V19 secret names from the existing file; the editor keeps them as they are. */
  secrets?: unknown;
  steps?: unknown;
}

/**
 * Canonical file text: two-space JSON, keys in a fixed order, defaults left out so the file stays short.
 * A step's timeout is written only when it differs from the whole run's.
 */
export function pipelineText(p: CiPipeline): string {
  const out: Record<string, unknown> = { image: p.image };
  if (p.timeoutMinutes !== CI_DEFAULT_TIMEOUT_MINUTES) out.timeoutMinutes = p.timeoutMinutes;
  if (p.packages.length) out.packages = p.packages;
  if (Object.keys(p.env).length) out.env = p.env;
  if (p.secrets?.length) out.secrets = p.secrets;
  out.steps = p.steps.map((s) => (s.timeoutMinutes === p.timeoutMinutes ? { name: s.name, run: s.run } : { name: s.name, run: s.run, timeoutMinutes: s.timeoutMinutes }));
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** Build and check the file from editor input. Empty step rows are dropped; anything else invalid refuses. */
export function draftPipeline(input: PipelineDraftInput): { ok: true; pipeline: CiPipeline; text: string } | { ok: false; error: CiPipelineError } {
  const raw: Record<string, unknown> = { image: typeof input.image === "string" && input.image.trim() ? input.image.trim() : CI_DEFAULT_IMAGE };
  if (input.timeoutMinutes !== undefined && input.timeoutMinutes !== "") raw.timeoutMinutes = typeof input.timeoutMinutes === "string" ? Number(input.timeoutMinutes) : input.timeoutMinutes;
  if (input.packages !== undefined) raw.packages = Array.isArray(input.packages) ? input.packages.map((p) => (typeof p === "string" ? p.trim() : p)).filter((p) => p !== "") : input.packages;
  if (input.env !== undefined) raw.env = input.env;
  if (input.secrets !== undefined) raw.secrets = input.secrets;
  if (Array.isArray(input.steps)) {
    raw.steps = input.steps
      .filter((s) => !(s && typeof s === "object" && !String((s as Record<string, unknown>).name ?? "").trim() && !String((s as Record<string, unknown>).run ?? "").trim()))
      .map((s) => {
        if (!s || typeof s !== "object") return s;
        const step = s as Record<string, unknown>;
        const timeout = step.timeoutMinutes === "" || step.timeoutMinutes === undefined || step.timeoutMinutes === null ? undefined : typeof step.timeoutMinutes === "string" ? Number(step.timeoutMinutes) : step.timeoutMinutes;
        return { name: typeof step.name === "string" ? step.name.trim() : step.name, run: step.run, ...(timeout !== undefined ? { timeoutMinutes: timeout } : {}) };
      });
  } else {
    raw.steps = input.steps;
  }
  const parsed = parsePipeline(JSON.stringify(raw));
  if (!parsed.ok) return parsed;
  return { ok: true, pipeline: parsed.pipeline, text: pipelineText(parsed.pipeline) };
}

/** What the change does, one line each, for the pull request body and the confirmation. */
export function pipelineChanges(before: CiPipeline | null, after: CiPipeline): string[] {
  if (!before) return [`Turns on V19 Runner tests with ${after.steps.length} step${after.steps.length === 1 ? "" : "s"}: ${after.steps.map((s) => s.name).join(", ")}`];
  const lines: string[] = [];
  if (before.image !== after.image) lines.push(`Image ${before.image} → ${after.image}`);
  if (before.timeoutMinutes !== after.timeoutMinutes) lines.push(`Whole run limit ${before.timeoutMinutes} → ${after.timeoutMinutes} minutes`);
  const addedPackages = after.packages.filter((p) => !before.packages.includes(p));
  const removedPackages = before.packages.filter((p) => !after.packages.includes(p));
  if (addedPackages.length) lines.push(`Installs ${addedPackages.join(", ")}`);
  if (removedPackages.length) lines.push(`No longer installs ${removedPackages.join(", ")}`);
  const envKeys = new Set([...Object.keys(before.env), ...Object.keys(after.env)]);
  for (const key of [...envKeys].sort()) {
    if (!(key in before.env)) lines.push(`Adds setting ${key}`);
    else if (!(key in after.env)) lines.push(`Removes setting ${key}`);
    else if (before.env[key] !== after.env[key]) lines.push(`Changes setting ${key}`);
  }
  const beforeByName = new Map(before.steps.map((s) => [s.name, s]));
  const afterNames = new Set(after.steps.map((s) => s.name));
  for (const step of after.steps) {
    const old = beforeByName.get(step.name);
    if (!old) lines.push(`Adds step "${step.name}": ${oneLine(step.run)}`);
    else if (old.run !== step.run) lines.push(`Changes step "${step.name}": ${oneLine(step.run)}`);
    else if (old.timeoutMinutes !== step.timeoutMinutes) lines.push(`Step "${step.name}" limit ${old.timeoutMinutes} → ${step.timeoutMinutes} minutes`);
  }
  for (const step of before.steps) if (!afterNames.has(step.name)) lines.push(`Removes step "${step.name}"`);
  const kept = after.steps.filter((s) => beforeByName.has(s.name)).map((s) => s.name);
  const keptBefore = before.steps.filter((s) => afterNames.has(s.name)).map((s) => s.name);
  if (kept.join("\u0000") !== keptBefore.join("\u0000")) lines.push("Changes the order of the steps");
  return lines;
}

function oneLine(run: string): string {
  const first = run.trim().split("\n")[0] ?? "";
  const more = run.trim().includes("\n") ? " …" : "";
  return first.length > 120 ? `${first.slice(0, 117)}…` : `${first}${more}`;
}

/** Branch the pull request comes from. `v19/` so it is visibly V19's, never the default branch. */
export function pipelineBranch(now: Date): string {
  const t = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 13);
  return `v19/test-steps-${t}`;
}

export function pipelinePullRequest(repository: string, changes: readonly string[], requestedBy: string): { title: string; body: string } {
  const title = changes.length === 1 && changes[0]!.length <= 80 ? `Test steps: ${changes[0]}` : "Update V19 Runner test steps";
  const body = [
    `Proposed in V19 (Runners → Test steps) by ${requestedBy} for ${repository}.`,
    "",
    "## What changes",
    ...changes.map((line) => `- ${line}`),
    "",
    "This only edits `.v19/ci.json`. The V19 Runner reads it from each commit, so this pull request is tested with the new steps before it merges, and the V19 merge check applies like any other change.",
  ].join("\n");
  return { title: title.slice(0, 200), body };
}
