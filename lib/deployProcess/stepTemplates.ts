/**
 * Step templates (pure). A template is a reusable step with parameters, like Octopus' step template
 * library. V19's built-in templates are below; a workspace adds its own (stored versioned, see
 * processStore). Differences from Octopus, on purpose:
 *  - Parameter values reach a script as environment variables (V19_PARAM_<NAME>), never pasted into the
 *    script text, so a value can't change what the script does (no shell injection through a parameter).
 *  - A sensitive parameter only takes a V19 Secrets reference (secret://NAME); a pasted value is refused.
 *  - A step pins the template version it was made from. A newer version is offered, with what changes,
 *    and taking it is an ordinary process change, so it goes through the same approval as any edit to
 *    what runs in production. Octopus updates usages in place.
 * Built-in templates are scripts that run on V19 Runner; they need the tools they call (kubectl, aws,
 * az, helm, terraform, psql) in the runner image.
 */
import type { ProcessStep, Shell, StepKind } from "./processKernel";

export const TEMPLATE_CATEGORIES = ["General", "Checks", "Kubernetes", "AWS", "Azure", "Database", "Infrastructure", "Notify"] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

export interface TemplateParameter {
  name: string;
  label: string;
  help?: string;
  type: "text" | "multiline" | "number" | "secret";
  required: boolean;
  default?: string;
}

export interface StepTemplate {
  id: string;
  version: number;
  name: string;
  description: string;
  category: TemplateCategory;
  kind: StepKind;
  parameters: TemplateParameter[];
  script?: { shell: Shell; body: string };
  /** For health checks: the address may hold #{params.NAME}. */
  healthCheck?: { url: string; expectStatus: number; attempts: number; intervalSeconds: number };
  manualInstructions?: string;
  waitSeconds?: number;
  outputs: string[];
  timeoutMinutes: number;
  builtIn: boolean;
}

const P = (name: string, label: string, type: TemplateParameter["type"] = "text", required = true, extra: Partial<TemplateParameter> = {}): TemplateParameter => ({ name, label, type, required, ...extra });
const bash = (body: string) => ({ shell: "bash" as const, body: `set -euo pipefail\n${body.trim()}\n` });

export const BUILT_IN_TEMPLATES: readonly StepTemplate[] = [
  { id: "v19/run-script", version: 1, name: "Run a script", description: "Run a Bash script on V19 Runner.", category: "General", kind: "script", parameters: [], script: bash('echo "Replace this with your script"'), outputs: [], timeoutMinutes: 30, builtIn: true },
  { id: "v19/run-powershell", version: 1, name: "Run a PowerShell script", description: "Run a PowerShell script on V19 Runner (pwsh).", category: "General", kind: "script", parameters: [], script: { shell: "pwsh", body: '$ErrorActionPreference = "Stop"\nWrite-Output "Replace this with your script"\n' }, outputs: [], timeoutMinutes: 30, builtIn: true },
  { id: "v19/manual-intervention", version: 1, name: "Manual intervention", description: "Pause the deploy until a person approves going on, with instructions. Not the person who started the deploy.", category: "General", kind: "manual_intervention", parameters: [], manualInstructions: "Check the release on the staging site, then approve to continue.", outputs: [], timeoutMinutes: 240, builtIn: true },
  { id: "v19/wait", version: 1, name: "Wait", description: "Wait a set time, for example for caches or DNS to settle.", category: "General", kind: "wait", parameters: [], waitSeconds: 60, outputs: [], timeoutMinutes: 70, builtIn: true },
  { id: "v19/http-health-check", version: 1, name: "HTTP health check", description: "Call an HTTPS address until it answers with the expected status.", category: "Checks", kind: "health_check", parameters: [P("URL", "Address", "text", true, { help: "https://… ; may use #{vars.NAME}" })], healthCheck: { url: "#{params.URL}", expectStatus: 200, attempts: 10, intervalSeconds: 10 }, outputs: [], timeoutMinutes: 10, builtIn: true },
  { id: "v19/smoke-test", version: 1, name: "Smoke test command", description: "Run a test command; the deploy stops if it fails.", category: "Checks", kind: "script", parameters: [P("COMMAND", "Command", "text", true, { default: "npm run smoke" })], script: bash('echo "Running: $V19_PARAM_COMMAND"\nbash -c "$V19_PARAM_COMMAND"'), outputs: [], timeoutMinutes: 20, builtIn: true },
  { id: "v19/kubectl-apply", version: 1, name: "Apply Kubernetes manifests", description: "kubectl apply a folder of manifests, then wait for the deployment's rollout.", category: "Kubernetes", kind: "script", parameters: [P("PATH", "Manifest folder or file", "text", true, { default: "k8s/" }), P("NAMESPACE", "Namespace"), P("DEPLOYMENT", "Deployment to wait for", "text", false), P("KUBECONFIG_SECRET", "Kubeconfig", "secret")],
    script: bash('KCFG="$(mktemp)"; printf %s "$V19_PARAM_KUBECONFIG_SECRET" > "$KCFG"; export KUBECONFIG="$KCFG"\nkubectl apply -n "$V19_PARAM_NAMESPACE" -f "$V19_PARAM_PATH"\nif [ -n "${V19_PARAM_DEPLOYMENT:-}" ]; then kubectl rollout status -n "$V19_PARAM_NAMESPACE" "deployment/$V19_PARAM_DEPLOYMENT" --timeout=10m; fi\nrm -f "$KCFG"'), outputs: [], timeoutMinutes: 20, builtIn: true },
  { id: "v19/helm-upgrade", version: 1, name: "Helm upgrade", description: "helm upgrade --install a chart and wait for it; records the new revision.", category: "Kubernetes", kind: "script", parameters: [P("RELEASE", "Release name"), P("CHART", "Chart (path or repo/chart)"), P("NAMESPACE", "Namespace"), P("VALUES", "Values file", "text", false), P("KUBECONFIG_SECRET", "Kubeconfig", "secret")],
    script: bash('KCFG="$(mktemp)"; printf %s "$V19_PARAM_KUBECONFIG_SECRET" > "$KCFG"; export KUBECONFIG="$KCFG"\nARGS=(upgrade --install "$V19_PARAM_RELEASE" "$V19_PARAM_CHART" -n "$V19_PARAM_NAMESPACE" --wait --atomic --timeout 10m)\nif [ -n "${V19_PARAM_VALUES:-}" ]; then ARGS+=(-f "$V19_PARAM_VALUES"); fi\nhelm "${ARGS[@]}"\nREV="$(helm status "$V19_PARAM_RELEASE" -n "$V19_PARAM_NAMESPACE" -o json | sed -n \'s/.*"version":\\([0-9]*\\).*/\\1/p\' | head -1)"\necho "##v19[set-output name=REVISION]$REV"\nrm -f "$KCFG"'), outputs: ["REVISION"], timeoutMinutes: 20, builtIn: true },
  { id: "v19/aws-ecs-redeploy", version: 1, name: "Redeploy an ECS service", description: "Force a new deployment of an Amazon ECS service and wait until it is stable.", category: "AWS", kind: "script", parameters: [P("CLUSTER", "Cluster"), P("SERVICE", "Service"), P("REGION", "Region", "text", true, { default: "us-east-1" })],
    script: bash('aws ecs update-service --region "$V19_PARAM_REGION" --cluster "$V19_PARAM_CLUSTER" --service "$V19_PARAM_SERVICE" --force-new-deployment >/dev/null\naws ecs wait services-stable --region "$V19_PARAM_REGION" --cluster "$V19_PARAM_CLUSTER" --services "$V19_PARAM_SERVICE"'), outputs: [], timeoutMinutes: 30, builtIn: true },
  { id: "v19/azure-webapp-zip", version: 1, name: "Deploy a zip to Azure App Service", description: "az webapp deploy a zip package to a web app (or one of its slots).", category: "Azure", kind: "script", parameters: [P("RESOURCE_GROUP", "Resource group"), P("APP", "Web app"), P("PACKAGE", "Zip file", "text", true, { default: "dist/app.zip" }), P("SLOT", "Slot", "text", false)],
    script: bash('ARGS=(webapp deploy -g "$V19_PARAM_RESOURCE_GROUP" -n "$V19_PARAM_APP" --src-path "$V19_PARAM_PACKAGE" --type zip)\nif [ -n "${V19_PARAM_SLOT:-}" ]; then ARGS+=(--slot "$V19_PARAM_SLOT"); fi\naz "${ARGS[@]}"'), outputs: [], timeoutMinutes: 30, builtIn: true },
  { id: "v19/postgres-migration", version: 1, name: "Run SQL migration files (PostgreSQL)", description: "Run .sql files in name order with psql, each in one transaction, stopping at the first error.", category: "Database", kind: "script", parameters: [P("FOLDER", "Folder of .sql files", "text", true, { default: "migrations/" }), P("DATABASE_URL", "Database address", "secret")],
    script: bash('COUNT=0\nfor f in $(ls "$V19_PARAM_FOLDER"/*.sql | sort); do echo "Applying $f"; psql "$V19_PARAM_DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f "$f"; COUNT=$((COUNT+1)); done\necho "##v19[set-output name=APPLIED]$COUNT"'), outputs: ["APPLIED"], timeoutMinutes: 30, builtIn: true },
  { id: "v19/terraform-apply", version: 1, name: "Terraform plan and apply", description: "terraform plan to a file, then apply exactly that plan.", category: "Infrastructure", kind: "script", parameters: [P("DIR", "Folder", "text", true, { default: "infra/" })],
    script: bash('cd "$V19_PARAM_DIR"\nterraform init -input=false\nterraform plan -input=false -out=v19.tfplan\nterraform apply -input=false v19.tfplan'), outputs: [], timeoutMinutes: 60, builtIn: true },
  { id: "v19/slack-notify", version: 1, name: "Post to Slack", description: "Post a message to a Slack channel through an incoming webhook.", category: "Notify", kind: "script", parameters: [P("WEBHOOK", "Incoming webhook address", "secret"), P("MESSAGE", "Message", "multiline", true, { default: "Deploying #{v19.commit} to #{v19.environment}" })],
    script: bash('BODY="$(printf %s "$V19_PARAM_MESSAGE" | python3 -c \'import json,sys; print(json.dumps({"text": sys.stdin.read()}))\')"\ncurl -fsS -X POST -H "Content-Type: application/json" --data "$BODY" "$V19_PARAM_WEBHOOK" >/dev/null'), outputs: [], timeoutMinutes: 5, builtIn: true },
  { id: "v19/cloudflare-purge", version: 1, name: "Purge Cloudflare cache", description: "Purge everything cached for a Cloudflare zone.", category: "Notify", kind: "script", parameters: [P("ZONE_ID", "Zone ID"), P("API_TOKEN", "API token", "secret")],
    script: bash('curl -fsS -X POST "https://api.cloudflare.com/client/v4/zones/$V19_PARAM_ZONE_ID/purge_cache" -H "Authorization: Bearer $V19_PARAM_API_TOKEN" -H "Content-Type: application/json" --data \'{"purge_everything":true}\' >/dev/null'), outputs: [], timeoutMinutes: 5, builtIn: true },
  { id: "v19/set-output", version: 1, name: "Set an output from a command", description: "Run a command and hand its output to later steps as #{steps.<this step>.outputs.VALUE}.", category: "General", kind: "script", parameters: [P("COMMAND", "Command", "text", true, { default: "git rev-parse --short HEAD" })],
    script: bash('VALUE="$(bash -c "$V19_PARAM_COMMAND" | tail -1)"\necho "##v19[set-output name=VALUE]$VALUE"'), outputs: ["VALUE"], timeoutMinutes: 5, builtIn: true },
];

const PARAM_NAME = /^[A-Z][A-Z0-9_]{0,31}$/;
const SECRET_REF = /^secret:\/\/([A-Za-z_][A-Za-z0-9_.-]{0,99})$/;

export function validateTemplate(t: StepTemplate): string[] {
  const out: string[] = [];
  if (!/^[a-z0-9-]+\/[a-z0-9-]{1,60}$/.test(t.id)) out.push("The id is <workspace or v19>/<short-name>.");
  if (!t.name.trim() || t.name.length > 80) out.push("Name is 1–80 characters.");
  if (t.description.length > 300) out.push("Description is at most 300 characters.");
  if (!TEMPLATE_CATEGORIES.includes(t.category)) out.push("Unknown category.");
  if (t.parameters.length > 20) out.push("At most 20 parameters.");
  const seen = new Set<string>();
  for (const p of t.parameters) {
    if (!PARAM_NAME.test(p.name)) out.push(`Parameter "${p.name}" must be UPPER_CASE.`);
    if (seen.has(p.name)) out.push(`Parameter ${p.name} is listed twice.`);
    seen.add(p.name);
    if (p.type === "secret" && p.default) out.push(`Sensitive parameter ${p.name} can't have a default.`);
  }
  if (t.kind === "script" && !t.script?.body.trim()) out.push("A script template needs a script.");
  if (t.kind === "health_check" && !t.healthCheck) out.push("A health check template needs an address.");
  return out;
}

export interface ExpandedStep { fields: Pick<ProcessStep, "kind" | "outputs" | "timeoutMinutes"> & Partial<Pick<ProcessStep, "script" | "healthCheck" | "manual" | "waitSeconds">>; env: Record<string, string>; secrets: string[] }

/**
 * Turn a template and its parameter values into step fields. Script parameters become environment
 * variables V19_PARAM_<NAME>; a sensitive one becomes #{secrets.NAME}, read from V19 Secrets at run time.
 */
export function expandTemplate(t: StepTemplate, values: Readonly<Record<string, string>>): { ok: true; step: ExpandedStep } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const env: Record<string, string> = {};
  const secrets: string[] = [];
  for (const p of t.parameters) {
    const v = (values[p.name] ?? p.default ?? "").toString();
    if (!v.trim()) { if (p.required) errors.push(`${p.label} is needed.`); continue; }
    if (v.length > 4000) { errors.push(`${p.label} is longer than 4000 characters.`); continue; }
    if (p.type === "number" && !/^-?\d+(\.\d+)?$/.test(v.trim())) { errors.push(`${p.label} must be a number.`); continue; }
    if (p.type === "secret") {
      const m = SECRET_REF.exec(v.trim());
      if (!m) { errors.push(`${p.label} is sensitive: choose a V19 secret (secret://NAME), never paste the value.`); continue; }
      secrets.push(m[1]!);
      env[`V19_PARAM_${p.name}`] = `#{secrets.${m[1]}}`;
      continue;
    }
    env[`V19_PARAM_${p.name}`] = v;
  }
  for (const k of Object.keys(values)) if (!t.parameters.some((p) => p.name === k)) errors.push(`${k} isn't a parameter of ${t.name}.`);
  if (errors.length) return { ok: false, errors };
  const fill = (s: string) => s.replace(/#\{\s*params\.([A-Z][A-Z0-9_]*)\s*\}/g, (_m, n: string) => env[`V19_PARAM_${n}`] ?? "");
  const fields: ExpandedStep["fields"] = { kind: t.kind, outputs: [...t.outputs], timeoutMinutes: t.timeoutMinutes };
  if (t.script) fields.script = { ...t.script };
  if (t.healthCheck) fields.healthCheck = { ...t.healthCheck, url: fill(t.healthCheck.url) };
  if (t.kind === "manual_intervention") fields.manual = { instructions: t.manualInstructions ?? "", responsibleGroupId: null, allowDeployer: false };
  if (t.waitSeconds !== undefined) fields.waitSeconds = t.waitSeconds;
  return { ok: true, step: { fields, env: t.kind === "script" ? env : {}, secrets } };
}

export interface TemplateUpdate { stepSlug: string; stepName: string; templateId: string; from: number; to: number; templateName: string }

/** Steps made from an older version of a template than the newest one available. */
export function templateUpdates(steps: readonly ProcessStep[], library: readonly StepTemplate[]): TemplateUpdate[] {
  const newest = new Map<string, StepTemplate>();
  for (const t of library) { const cur = newest.get(t.id); if (!cur || cur.version < t.version) newest.set(t.id, t); }
  const out: TemplateUpdate[] = [];
  for (const s of steps) {
    if (!s.template) continue;
    const t = newest.get(s.template.id);
    if (t && t.version > s.template.version) out.push({ stepSlug: s.slug, stepName: s.name, templateId: t.id, from: s.template.version, to: t.version, templateName: t.name });
  }
  return out;
}

export function findTemplate(library: readonly StepTemplate[], id: string, version?: number): StepTemplate | null {
  const matches = library.filter((t) => t.id === id && (version === undefined || t.version === version));
  return matches.sort((a, b) => b.version - a.version)[0] ?? null;
}
