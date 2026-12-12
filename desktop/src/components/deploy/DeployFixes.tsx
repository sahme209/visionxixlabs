/**
 * Fixes offered in place on Deploy, so a first deployment never ends at "go to Settings":
 *   - no repository registered yet: pick one from the GitHub App installation and register it;
 *   - the environment has no deploy workflow: name the workflow file and save it;
 *   - Production has no deploy rule: apply the recommended one (default branch, merged pull request,
 *     passing tests, promoted from Staging), the same rule Get set up adds;
 *   - Production needs the build CI made: the three steps to report a build-once digest, with a key
 *     that can only report check results.
 * Each action goes through the same server route and checks as the Settings screen; nothing here
 * weakens a rule. After a fix the person checks readiness again.
 */
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-shell";
import { desktopClient } from "../../lib/desktopClient";
import { cockpitOrigin } from "../../lib/cockpitOrigin";
import { API_KEY_POLICY_ERRORS } from "../../../../lib/security/apiKeyWorkspacePolicy";
import { humanError } from "../../lib/errorMessages";
import type { EnvironmentListItem } from "./deployShared";
import { describeRecommendedRule, promotionSourceFor } from "../../../../lib/onboarding/recommendedProductionRule";

/** Refusals Deploy can fix in place, mapped to the fix it offers. */
export type DeployFixKind = "workflow_target" | "production_rule" | "build_digest" | "promotion";

export function deployFixFor(code: string | null | undefined, environment: Pick<EnvironmentListItem, "tier">): DeployFixKind | null {
  switch (code) {
    case "deployment_target_not_configured":
    case "ecs_workflow_missing":
    case "workflow_file_missing": return "workflow_target";
    case "branch_policy_production_policy_required": return environment.tier === "prod" ? "production_rule" : null;
    case "branch_policy_promotion_artifact_unverified":
    case "artifact_digest_required": return "build_digest";
    case "branch_policy_promotion_required": return "promotion";
    default: return null;
  }
}

const field = "w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-zinc-200 outline-hidden focus:border-white/25";

/** No repository yet: choose one the V19 GitHub App can see and register it. */
export function RegisterRepositoryInline({ onRegistered }: { onRegistered: (displayName: string) => void }) {
  const [repos, setRepos] = useState<Array<{ fullName: string; owner: string; name: string; defaultBranch: string }> | "unavailable" | null>(null);
  const [choice, setChoice] = useState("");
  const [state, setState] = useState<{ working: boolean; error: string | null }>({ working: false, error: null });
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.listGithubRepositories()).then((r) => {
      if (!live) return;
      if (!r.ok) { setRepos("unavailable"); return; }
      const list = r.data.repositories.map((repo) => ({ fullName: repo.fullName, owner: repo.owner, name: repo.name, defaultBranch: repo.defaultBranch }));
      setRepos(list);
      setChoice((current) => current || list[0]?.fullName || "");
    }, () => { if (live) setRepos("unavailable"); });
    return () => { live = false; };
  }, []);
  async function register() {
    const repo = Array.isArray(repos) ? repos.find((r) => r.fullName === choice) : undefined;
    if (!repo) return;
    setState({ working: true, error: null });
    const result = await desktopClient.registerRepository({ provider: "github", remoteOwner: repo.owner, remoteName: repo.name, defaultBranch: repo.defaultBranch }).catch(() => null);
    if (!result?.ok) { setState({ working: false, error: humanError(result?.error ?? "unavailable", "The repository couldn't be registered. Try again.") }); return; }
    // Production gets its recommended deploy rule for this repository, as Get set up would have done.
    await desktopClient.applyRecommendedProductionRules({ repositoryId: result.data.id }).catch(() => null);
    setState({ working: false, error: null });
    onRegistered(result.data.displayName);
  }
  if (repos === null) return <p className="text-[12px] text-zinc-500">Looking for repositories the V19 GitHub App can see…</p>;
  if (repos === "unavailable" || repos.length === 0) return <p role="note" className="text-[12px] text-zinc-400">{repos === "unavailable" ? "Repositories couldn't be read from GitHub. Connect GitHub under Settings → Integrations, then come back." : "The V19 GitHub App can't see any repository yet. Add one to the installation on GitHub, then come back."}</p>;
  return <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3" aria-label="Register a repository">
    <p className="text-[12px] text-zinc-300">Choose the repository to deploy. V19 registers it for this workspace.</p>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <select aria-label="Repository to register" value={choice} onChange={(event) => setChoice(event.target.value)} className={`${field} max-w-xs`}>
        {repos.map((repo) => <option key={repo.fullName} value={repo.fullName}>{repo.fullName}</option>)}
      </select>
      <button type="button" className="btn-secondary btn-sm" disabled={state.working || !choice} onClick={() => void register()}>{state.working ? "Registering…" : "Register repository"}</button>
    </div>
    {state.error && <p role="alert" className="mt-2 text-[12px] text-amber-300">{state.error}</p>}
  </div>;
}

/** The workflow V19 dispatches for this environment, picked from the repository's own workflows (or typed). */
function WorkflowTargetFix({ environment, repositoryFullName, defaultBranch, reason, onFixed }: { environment: EnvironmentListItem; repositoryFullName: string; defaultBranch: string; reason: "none" | "missing"; onFixed: () => void }) {
  const [file, setFile] = useState("deploy.yml");
  const [files, setFiles] = useState<string[] | null>(null);
  const [state, setState] = useState<{ working: boolean; error: string | null }>({ working: false, error: null });
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.listGithubWorkflows(repositoryFullName, defaultBranch)).then((r) => {
      if (!live) return;
      const names = r.ok ? r.data.files.map((f) => f.name).filter((name) => /\.ya?ml$/.test(name)) : [];
      setFiles(names);
      const pick = deployWorkflowGuess(names);
      if (pick) setFile(pick);
    }, () => { if (live) setFiles([]); });
    return () => { live = false; };
  }, [repositoryFullName, defaultBranch]);
  async function save() {
    setState({ working: true, error: null });
    const result = await desktopClient.saveWorkflowTarget({ environmentId: environment.id, repositoryFullName, workflowFile: file.trim() }).catch(() => null);
    if (!result?.ok) { setState({ working: false, error: humanError(result?.error ?? "unavailable", "The workflow couldn't be saved. Try again.") }); return; }
    setState({ working: false, error: null });
    onFixed();
  }
  return <div>
    <p>{reason === "missing"
      ? <>The workflow {environment.name} runs isn&apos;t in {repositoryFullName} at this commit. Pick the GitHub Actions workflow that deploys it; V19 runs it with the environment, commit and approval.</>
      : <>{environment.name} doesn&apos;t know which GitHub Actions workflow deploys {repositoryFullName}. Pick the file in .github/workflows; V19 runs it with the environment, commit and approval.</>}</p>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {files && files.length > 0
        ? <select aria-label="Deploy workflow file" value={file} onChange={(event) => setFile(event.target.value)} className={`${field} max-w-xs font-mono`}>
            {(files.includes(file) ? files : [file, ...files]).map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        : <input aria-label="Deploy workflow file" value={file} onChange={(event) => setFile(event.target.value)} spellCheck={false} className={`${field} max-w-xs font-mono`} />}
      <button type="button" className="btn-secondary btn-sm" disabled={state.working || !file.trim()} onClick={() => void save()}>{state.working ? "Saving…" : "Use this workflow"}</button>
    </div>
    {files === null && <p className="mt-2 text-zinc-500">Reading the repository&apos;s workflows…</p>}
    {files !== null && files.length === 0 && <p className="mt-2 text-zinc-500">V19 couldn&apos;t list workflows in this repository, so type the file name.</p>}
    {state.error && <p role="alert" className="mt-2 text-amber-300">{state.error}</p>}
  </div>;
}

/** The likeliest deploy workflow among the repository's files: one named for V19 or for deploying. */
export function deployWorkflowGuess(names: readonly string[]): string | null {
  return names.find((n) => /^v19[-_]?deploy/i.test(n)) ?? names.find((n) => /deploy/i.test(n)) ?? null;
}

function ProductionRuleFix({ environment, environments, repositoryId, defaultBranch, onFixed }: { environment: EnvironmentListItem; environments: EnvironmentListItem[]; repositoryId: string | null; defaultBranch: string; onFixed: () => void }) {
  const [state, setState] = useState<{ working: boolean; error: string | null }>({ working: false, error: null });
  const from = promotionSourceFor(environments);
  if (!from) return <p>{environment.name} only takes a commit that already succeeded in Staging, and this workspace has no Staging yet. Create Staging under Settings → Environments, deploy there, then come back.</p>;
  async function apply() {
    setState({ working: true, error: null });
    const result = await desktopClient.applyRecommendedProductionRules({ environmentId: environment.id, ...(repositoryId ? { repositoryId } : {}) }).catch(() => null);
    if (!result?.ok) { setState({ working: false, error: humanError(result?.error ?? "unavailable", "The rule couldn't be added. Try again.") }); return; }
    setState({ working: false, error: null });
    onFixed();
  }
  return <div>
    <p>{environment.name} has no deploy rule for this repository yet, so it refuses every deploy. The recommended rule: {describeRecommendedRule(defaultBranch, from.name)}</p>
    <button type="button" className="btn-secondary btn-sm mt-2" disabled={state.working} onClick={() => void apply()}>{state.working ? "Adding…" : "Apply the recommended rule"}</button>
    {state.error && <p role="alert" className="mt-2 text-amber-300">{state.error}</p>}
  </div>;
}

/** Self-service keys last at most 90 days (lib/security/selfServiceApiKeyPolicy.ts MAX_EXPIRY_DAYS). */
export const REPORTING_KEY_DAYS = 90;

/** The build-once digest: what to add, a key that can only report results, and the CI step. */
function BuildDigestFix({ environments }: { environments: EnvironmentListItem[] }) {
  const [key, setKey] = useState<{ working: boolean; plaintext: string | null; error: string | null }>({ working: false, plaintext: null, error: null });
  const from = promotionSourceFor(environments);
  async function createKey() {
    setKey({ working: true, plaintext: null, error: null });
    const result = await desktopClient.createApiKey({ name: "CI build reporting", scopes: ["checks:report"], expiresInDays: REPORTING_KEY_DAYS, env: "live" }).catch(() => null);
    // A workspace key policy (shorter keys, IP ranges on live keys) is said as such: the key is made in Settings → API keys.
    const policyRefusal = result && !result.ok && (result.error === "expiry_over_workspace_limit" || result.error === "ip_ranges_required") ? `${API_KEY_POLICY_ERRORS[result.error]} Create the key in Settings → API keys.` : null;
    setKey(result?.ok ? { working: false, plaintext: result.data.apiKey.plaintext, error: null } : { working: false, plaintext: null, error: policyRefusal ?? humanError(result?.error ?? "unavailable", "The key couldn't be created. Owners and admins can create one in Settings → API keys.") });
  }
  const snippet = [
    "- name: Report the build to V19",
    "  run: |",
    "    curl -fsS -X POST \"$V19_URL/api/v1/checks/results\" \\",
    "      -H \"Authorization: Bearer $V19_API_KEY\" -H 'Content-Type: application/json' \\",
    `      -d "{\\"checkKey\\":\\"web-image\\",\\"checkVersion\\":1,\\"stage\\":\\"deploy\\",\\"status\\":\\"passed\\",\\"environmentSlug\\":\\"${from?.slug ?? "staging"}\\",\\"releaseRef\\":\\"$GITHUB_SHA\\",\\"artifactDigest\\":\\"$IMAGE_DIGEST\\",\\"idempotencyKey\\":\\"build-$GITHUB_SHA-${from?.slug ?? "staging"}\\"}"`,
  ].join("\n");
  return <div>
    <p>Production only takes the exact build that passed {from?.name ?? "Staging"}, so your CI reports that build&apos;s digest to V19 once. Three steps:</p>
    <ol className="mt-2 list-decimal space-y-2 pl-5">
      <li>Add the build-once check: web cockpit → Checks → Start from the library → <em>Same image in every environment</em>. It reports under the key <code className="font-mono">web-image</code>. <button type="button" className="ml-1 underline" onClick={() => void open(`${cockpitOrigin()}/control/checks`).catch(() => undefined)}>Open Checks ↗</button></li>
      <li>Give CI a key that can only report check results.{" "}
        {key.plaintext
          ? <span className="block mt-1">Save it now as the GitHub secret <code className="font-mono">V19_API_KEY</code>; it isn&apos;t shown again and expires in {REPORTING_KEY_DAYS} days: <code className="select-all break-all font-mono text-zinc-200">{key.plaintext}</code></span>
          : <button type="button" className="btn-secondary btn-sm ml-1" disabled={key.working} onClick={() => void createKey()}>{key.working ? "Creating…" : "Create a reporting key"}</button>}
        {key.error && <span role="alert" className="block text-amber-300">{key.error}</span>}
      </li>
      <li>After your deploy job builds the image, add this step (with <code className="font-mono">IMAGE_DIGEST</code> set to the image&apos;s sha256 digest and <code className="font-mono">V19_URL</code> to {cockpitOrigin()}):
        <pre className="mt-1 overflow-x-auto rounded-md bg-black/40 p-2 font-mono text-xs text-zinc-300">{snippet}</pre>
      </li>
    </ol>
    <p className="mt-2">Then deploy that commit to {from?.name ?? "Staging"} again, choose that deployment under <em>Promote from an earlier deployment</em> (it shows &ldquo;build digest recorded&rdquo;), and check readiness.</p>
  </div>;
}

export function DeployFix({ kind, environment, environments, repositoryFullName, repositoryId, defaultBranch, missing = false, onFixed }: {
  kind: DeployFixKind; environment: EnvironmentListItem; environments: EnvironmentListItem[];
  repositoryFullName: string; repositoryId: string | null; defaultBranch: string;
  /** True when the refusal was a workflow file the repository doesn't have (not "none chosen yet"). */
  missing?: boolean; onFixed: () => void;
}) {
  const from = promotionSourceFor(environments);
  return <div data-testid={`deploy-fix-${kind}`} className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-[12px] text-zinc-300" aria-label="How to fix this">
    <p className="mb-1 font-medium text-zinc-100">Fix it here</p>
    {kind === "workflow_target" && <WorkflowTargetFix environment={environment} repositoryFullName={repositoryFullName} defaultBranch={defaultBranch} reason={missing ? "missing" : "none"} onFixed={onFixed} />}
    {kind === "production_rule" && <ProductionRuleFix environment={environment} environments={environments} repositoryId={repositoryId} defaultBranch={defaultBranch} onFixed={onFixed} />}
    {kind === "build_digest" && <BuildDigestFix environments={environments} />}
    {kind === "promotion" && <p>{environment.name} takes a commit only after it succeeded in {from?.name ?? "an earlier environment"}. Choose that deployment under <em>Promote from an earlier deployment</em> above, then check readiness again. Not there yet? Deploy this commit to {from?.name ?? "the earlier environment"} first.</p>}
  </div>;
}
