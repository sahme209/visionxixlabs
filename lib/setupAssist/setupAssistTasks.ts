import { CI_EDITOR_IMAGES } from "../ci/ciPipelineDraft";

/**
 * "Let the Agent set this up": the setup forms the Agent can fill (pure, no IO).
 *
 * Each task describes one existing form: its fields, which values are allowed and which fields
 * are secrets. Secrets are never proposed or sent to the model; the Agent tells the user how to
 * get them instead. The form itself still saves, so every permission check, rule and audit entry
 * of the form applies unchanged.
 */

export type SetupFieldKind = "text" | "url" | "number" | "boolean" | "select" | "multiselect" | "datetime" | "secret" | "list" | "rows";

export interface SetupField {
  name: string;
  label: string;
  kind: SetupFieldKind;
  /** What the value means, shown to the model. */
  hint?: string;
  /** Fixed choices. Fields marked `dynamic` take their choices from the form (the values it already loaded). */
  options?: readonly string[];
  dynamic?: true;
  required?: true;
  maxLength?: number;
  min?: number;
  max?: number;
  /** Text pattern; for a list, each item's pattern. */
  pattern?: RegExp;
  /** Numbers: allow up to two decimals (otherwise whole numbers only). */
  decimal?: true;
  /** Lists and rows: most items kept. */
  maxItems?: number;
  /** The value must appear word for word in the person's own request (addresses such as emails are never invented). */
  fromRequest?: true;
  /** Rows: the columns of each row (text, url, number, boolean or select; a dynamic column takes its choices from options["<field>.<column>"]). */
  columns?: readonly SetupField[];
}

export interface SetupTask {
  id: SetupTaskId;
  title: string;
  /** Where the form lives, for the audit summary. */
  surface: "cockpit" | "desktop" | "both";
  /** One paragraph for the model: what this form does and its rules. */
  purpose: string;
  /** Example request shown as the placeholder. */
  example: string;
  fields: readonly SetupField[];
  /** Tokens one use may take when the form needs a longer answer than usual (lists of rows); priced up front. */
  budget?: { inputTokens: number; outputTokens: number };
}

export const SETUP_TASK_IDS = [
  "hosting_new_app",
  "hosting_add_server",
  "code_connect_server",
  "branch_deploy_rule",
  "deployment_freeze",
  "privileged_access_request",
  "hosting_scale",
  "hosting_jobs",
  "hosting_alerts",
  "hosting_routing",
  "hosting_variables",
  "hosting_log_drain",
  "webhook_endpoint",
  "evidence_schedule",
  "runbook",
  "member_invite",
  "environment_variable",
  "ci_pipeline",
] as const;
export type SetupTaskId = (typeof SETUP_TASK_IDS)[number];

const BRANCH = /^[\w./*-]{1,120}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/;
const PATH = /^\/[\w./~%-]{0,200}$/;
const JOB_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const CRON = /^[\d*,/-]+( [\d*,/-]+){4}$/;
const ENV_KEY = /^[A-Z_][A-Z0-9_]{0,63}$/;
const IP_OR_RANGE = /^[0-9a-fA-F:.]{2,45}(\/\d{1,3})?$/;
const ROUTE_PATH = /^\/[\w./~%*-]{0,300}$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,80}$/;
const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const KEY = /^[a-z0-9][a-z0-9-]{0,62}$/;
const CI_PACKAGE = /^[a-z0-9][a-z0-9+.-]{1,62}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$/;

export const SETUP_TASKS: Readonly<Record<SetupTaskId, SetupTask>> = {
  hosting_new_app: {
    id: "hosting_new_app",
    title: "New hosting app",
    surface: "cockpit",
    purpose: "Create a V19 Hosting app from a GitHub repository: choose how it is built (auto = V19 detects the framework, dockerfile = build the repository's Dockerfile, image = run an image CI built), the port it listens on, its health check path, which environments it runs in and on which server. Production environments should only be chosen when the user asks for them.",
    example: "Run acme/web on our Oracle server in staging, it's a Next.js app",
    fields: [
      { name: "repositoryFullName", label: "Repository", kind: "select", dynamic: true, required: true },
      { name: "name", label: "Name", kind: "text", maxLength: 60 },
      { name: "slug", label: "Short name", kind: "text", pattern: SLUG, hint: "lowercase letters, digits and dashes, used in addresses" },
      { name: "ref", label: "Branch or tag to deploy first", kind: "text", pattern: BRANCH },
      { name: "buildMode", label: "Build", kind: "select", options: ["auto", "dockerfile", "image"] },
      { name: "dockerfilePath", label: "Dockerfile path", kind: "text", maxLength: 200, hint: "only when buildMode is dockerfile" },
      { name: "imageRepository", label: "Image repository", kind: "text", maxLength: 200, hint: "only when buildMode is image, without a tag, e.g. ghcr.io/acme/web" },
      { name: "port", label: "Port", kind: "number", min: 1, max: 65535, hint: "Next.js and Node default 3000, Rails 3000, Django 8000, Go often 8080" },
      { name: "healthPath", label: "Health check path", kind: "text", pattern: PATH },
      { name: "environmentIds", label: "Environments", kind: "multiselect", dynamic: true },
      { name: "serverId", label: "Server", kind: "select", dynamic: true },
      { name: "domains", label: "Your domains", kind: "text", maxLength: 300, hint: "comma separated, only if the user named a domain" },
      { name: "previewsEnabled", label: "Preview per pull request", kind: "boolean" },
    ],
  },
  hosting_add_server: {
    id: "hosting_add_server",
    title: "Add a hosting server",
    surface: "cockpit",
    purpose: "Register a rented Linux VM (any provider, Arm or x86, with Docker or able to install it) as a V19 Hosting server. V19 gives an install command to run once on the VM; the V19 agent there connects out to V19, so V19 never logs in to the server. In steps, explain how to run the install command on the provider the user mentioned (for example the Oracle Cloud Shell or SSH), and that the server shows Online within a minute.",
    example: "Add my Oracle free VM in Ashburn",
    fields: [
      { name: "name", label: "Server name", kind: "text", required: true, maxLength: 60, pattern: /^[\w .-]{1,60}$/, hint: "short, lowercase-dashed, provider and region help, e.g. oracle-ashburn-1" },
    ],
  },
  code_connect_server: {
    id: "code_connect_server",
    title: "Connect a V19 Code server",
    surface: "cockpit",
    purpose: "Connect a Forgejo or Gitea server to V19 Code with its address and an access token. The token is a secret the user creates and pastes themselves: never propose it. In steps, explain exactly where to create it (Settings, Applications, Generate new token on that server, e.g. https://<server>/user/settings/applications) and which permissions to give: read access to repositories, plus write access to repositories if they want V19's merge check posted on pull requests.",
    example: "Our Forgejo is at git.acme.dev",
    fields: [
      { name: "baseUrl", label: "Server address", kind: "url", required: true },
      { name: "token", label: "Access token", kind: "secret" },
    ],
  },
  branch_deploy_rule: {
    id: "branch_deploy_rule",
    title: "Branch deploy rule",
    surface: "cockpit",
    purpose: "Decide which branch of a repository may deploy to which environment, and what each deploy must show first. Production rules always need a merged pull request, passing tests and promotion from an earlier environment. Extra checks (release tag, code owner review, change ticket, signed commits, an approver who didn't write the change) are on only when the user asks for them or for regulated production.",
    example: "Only main may go to production after staging, with an independent approver",
    fields: [
      { name: "repositoryId", label: "Repository", kind: "select", dynamic: true, required: true },
      { name: "branchPattern", label: "Branch pattern", kind: "text", required: true, pattern: BRANCH },
      { name: "environmentId", label: "Deploys to", kind: "select", dynamic: true, required: true },
      { name: "requirePrLink", label: "Merged pull request", kind: "boolean" },
      { name: "requireTestsPassing", label: "Tests passing", kind: "boolean" },
      { name: "requireReleaseTag", label: "Release tag", kind: "boolean" },
      { name: "requireCodeowners", label: "Code owner review", kind: "boolean" },
      { name: "requireChangeTicket", label: "Change ticket", kind: "boolean" },
      { name: "requireSignedCommits", label: "Signed commits", kind: "boolean" },
      { name: "requireIndependentApprover", label: "Approver who didn't write the change", kind: "boolean" },
      { name: "requirePromotionFromEnvironmentId", label: "Promoted from", kind: "select", dynamic: true },
      { name: "requiredCheckNames", label: "Required checks", kind: "text", maxLength: 300, hint: "comma separated CI check names" },
    ],
  },
  deployment_freeze: {
    id: "deployment_freeze",
    title: "Deployment freeze",
    surface: "cockpit",
    purpose: "Freeze deployments: production only, every environment, or the environments matching a selector (labels such as tenant:* region:us). Starts now unless the user gives a start time. Lasts a number of hours. Needs a short reason people will see.",
    example: "Freeze production over the Black Friday weekend",
    fields: [
      { name: "scope", label: "Freeze", kind: "select", options: ["production", "all", "selector"] },
      { name: "selector", label: "Environments matching", kind: "text", maxLength: 120, hint: "only when scope is selector" },
      { name: "startsAt", label: "Starts", kind: "datetime", hint: "ISO 8601 with time zone, or empty for now" },
      { name: "hours", label: "For", kind: "select", dynamic: true, hint: "number of hours, one of the choices" },
      { name: "reason", label: "Reason", kind: "text", required: true, maxLength: 200 },
    ],
  },
  privileged_access_request: {
    id: "privileged_access_request",
    title: "Ask for elevated access",
    surface: "both",
    purpose: "Ask for just-in-time elevated access: which role, for how long (minutes, one of the choices), and a reason the approver will read. A ticket reference only if the user gave one.",
    example: "I need admin for an hour to rotate the Stripe webhook, INC-204",
    fields: [
      { name: "role", label: "Role", kind: "select", dynamic: true, required: true },
      { name: "minutes", label: "For", kind: "select", dynamic: true, required: true },
      { name: "reason", label: "Reason", kind: "text", required: true, maxLength: 500 },
      { name: "ticket", label: "Ticket", kind: "text", maxLength: 80 },
    ],
  },
  hosting_scale: {
    id: "hosting_scale",
    title: "Scale an environment",
    surface: "cockpit",
    purpose: "Set how many copies of a V19 Hosting app run in one environment (1 to 10) and the CPU and memory limit of each copy. Leave a limit out to keep it as it is. Choose production only when the user names it.",
    example: "Run 3 copies in production with 1 CPU and 512 MB each",
    fields: [
      { name: "environment", label: "Environment", kind: "select", dynamic: true, required: true },
      { name: "instances", label: "Copies", kind: "number", min: 1, max: 10 },
      { name: "cpuLimit", label: "CPU per copy", kind: "number", decimal: true, min: 0.1, max: 64 },
      { name: "memoryLimitMb", label: "Memory per copy (MB)", kind: "number", min: 64, max: 262144 },
    ],
  },
  hosting_jobs: {
    id: "hosting_jobs",
    budget: { inputTokens: 3000, outputTokens: 1000 },
    title: "Scheduled jobs",
    surface: "cockpit",
    purpose: "Add scheduled jobs to a V19 Hosting app. Each job runs a command in a fresh container of the app's current version, on a 5-field cron schedule in UTC (minute hour day month weekday), for at most 15 minutes. Convert times the user gives in another time zone to UTC. Use commands that fit the app; if the user doesn't say the command, write the most likely one and mention it in the summary. The jobs are added to the existing ones; a job with the same name replaces the old one.",
    example: "Clean up expired sessions every night at 3am Eastern with npm run cleanup",
    fields: [
      { name: "jobs", label: "Jobs", kind: "rows", maxItems: 10, columns: [
        { name: "name", label: "Name", kind: "text", required: true, pattern: JOB_NAME, hint: "lowercase letters, digits and dashes" },
        { name: "schedule", label: "Schedule", kind: "text", required: true, pattern: CRON, hint: "5-field cron in UTC" },
        { name: "command", label: "Command", kind: "text", required: true, maxLength: 1000 },
      ] },
    ],
  },
  hosting_alerts: {
    id: "hosting_alerts",
    title: "Hosting alerts",
    surface: "cockpit",
    purpose: "Choose when V19 alerts about a hosting app (environment down, error rate above a percentage over 5 minutes, p95 latency above some milliseconds, crashes, failed deploys, a new kind of error in what the app prints), for which environments, and whether by email. Slack and webhook addresses are secrets: never fill them; say where the person creates a Slack incoming webhook (Slack app settings → Incoming Webhooks) and that they paste it into the form.",
    example: "Tell us if production is down or slower than 800 ms, not for dev",
    fields: [
      { name: "down", label: "Environment goes down", kind: "boolean" },
      { name: "errorRatePct", label: "Server errors above (%)", kind: "number", decimal: true, min: 0.1, max: 100 },
      { name: "p95Ms", label: "p95 slower than (ms)", kind: "number", min: 10, max: 600000 },
      { name: "crashes", label: "A copy crashes", kind: "boolean" },
      { name: "deployFailed", label: "A deploy fails", kind: "boolean" },
      { name: "newErrors", label: "A new kind of error appears", kind: "boolean" },
      { name: "releaseWorse", label: "A release looks worse than the one before", kind: "boolean" },
      { name: "deploySucceeded", label: "A deploy goes live", kind: "boolean" },
      { name: "jobFailed", label: "A job fails", kind: "boolean" },
      { name: "jobMissed", label: "A job does not start", kind: "boolean" },
      { name: "monthlyRequests", label: "Monthly request limit (heads-up only)", kind: "number", min: 1000, max: 1000000000000 },
      { name: "monthlyGb", label: "Monthly data sent limit, GB (heads-up only)", kind: "number", decimal: true, min: 0.1, max: 1000000 },
      { name: "environments", label: "Environments", kind: "select", options: ["all", "not_dev", "production"] },
      { name: "email", label: "Email", kind: "boolean" },
      { name: "slackUrl", label: "Slack webhook", kind: "secret" },
      { name: "webhookUrl", label: "Webhook address", kind: "secret" },
    ],
  },
  hosting_routing: {
    id: "hosting_routing",
    budget: { inputTokens: 3500, outputTokens: 1800 },
    title: "Routing and protection",
    surface: "cockpit",
    purpose: "Add redirects (exact paths, or a path ending in * to match everything under it; a * at the end of the destination keeps the rest of the path; destinations are paths or https:// addresses; 308/301 permanent, 307/302 temporary), rewrites (serve another path of the app or a public https:// site under the same address; the address bar does not change; a * at the end keeps the rest of the path), response headers (path, name, value; /* is every path; common security headers are fine), firewall addresses or ranges to block or to allow only, and what password protection covers. New redirects, rewrites, headers and addresses are added to the existing ones. The password is a secret: never fill it.",
    example: "Send /blog/* to /news/* permanently and add HSTS on every page",
    fields: [
      { name: "redirects", label: "Redirects", kind: "rows", maxItems: 50, columns: [
        { name: "from", label: "From", kind: "text", required: true, pattern: ROUTE_PATH },
        { name: "to", label: "To", kind: "text", required: true, maxLength: 500, pattern: /^(\/|https:\/\/)[^\s]{0,499}$/ },
        { name: "status", label: "Status", kind: "select", options: ["308", "301", "307", "302"] },
      ] },
      { name: "rewrites", label: "Rewrites", kind: "rows", maxItems: 20, columns: [
        { name: "from", label: "From", kind: "text", required: true, pattern: ROUTE_PATH },
        { name: "to", label: "Serve", kind: "text", required: true, maxLength: 500, pattern: /^(\/|https:\/\/)[^\s]{0,499}$/ },
      ] },
      { name: "headers", label: "Response headers", kind: "rows", maxItems: 20, columns: [
        { name: "path", label: "Path", kind: "text", pattern: ROUTE_PATH },
        { name: "name", label: "Header", kind: "text", required: true, pattern: HEADER_NAME },
        { name: "value", label: "Value", kind: "text", required: true, maxLength: 1000 },
      ] },
      { name: "blockIps", label: "Block", kind: "list", maxItems: 100, pattern: IP_OR_RANGE },
      { name: "allowIps", label: "Only allow", kind: "list", maxItems: 100, pattern: IP_OR_RANGE },
      { name: "protect", label: "Password protects", kind: "select", options: ["previews", "non_production"] },
      { name: "password", label: "Password", kind: "secret" },
    ],
  },
  hosting_variables: {
    id: "hosting_variables",
    budget: { inputTokens: 3000, outputTokens: 1500 },
    title: "App variables",
    surface: "cockpit",
    purpose: "Add plain configuration variables for a V19 Hosting app (UPPER_CASE names), for all environments or one environment. Never secrets: API keys, passwords and tokens belong in the environment's encrypted secrets, so say so in steps instead of filling them. PORT and V19_* are set by V19 and can't be used. New variables are added to the existing ones; the same name and scope replaces the old value.",
    example: "Point API_URL at https://api.acme.com in production and the staging API elsewhere",
    fields: [
      { name: "variables", label: "Variables", kind: "rows", maxItems: 50, columns: [
        { name: "key", label: "Name", kind: "text", required: true, pattern: ENV_KEY },
        { name: "value", label: "Value", kind: "text", required: true, maxLength: 4096 },
        { name: "scope", label: "Applies to", kind: "select", dynamic: true, hint: "\"*\" means all environments" },
      ] },
    ],
  },
  hosting_log_drain: {
    id: "hosting_log_drain",
    title: "Log drain",
    surface: "cockpit",
    purpose: "Forward a hosting app's build, deploy and app logs to an HTTPS intake as signed NDJSON. Fill the address only when the user gives it and it has no key in it; addresses that carry an API key are secrets the person pastes themselves (say where their log service shows its HTTPS intake address).",
    example: "Send app and deploy logs to https://logs.acme.dev/v19",
    fields: [
      { name: "url", label: "Address", kind: "url" },
      { name: "streams", label: "Logs", kind: "multiselect", options: ["build", "deploy", "app"] },
    ],
  },
  webhook_endpoint: {
    id: "webhook_endpoint",
    budget: { inputTokens: 5000, outputTokens: 600 },
    title: "Add a webhook",
    surface: "cockpit",
    purpose: "Add a workspace webhook: a name, the public https address that receives signed event deliveries, and which events it gets (choose only from the listed events, the ones that match what the user wants to hear about). V19 creates the signing secret itself.",
    example: "Ping our ops bridge at https://ops.acme.dev/v19 when a deploy is blocked or fails",
    fields: [
      { name: "name", label: "Name", kind: "text", required: true, maxLength: 80 },
      { name: "url", label: "Address", kind: "url", required: true },
      { name: "events", label: "Events", kind: "multiselect", dynamic: true, required: true },
    ],
  },
  evidence_schedule: {
    id: "evidence_schedule",
    title: "Evidence schedule",
    surface: "both",
    purpose: "Schedule signed evidence packs for auditors: which framework, how often (built for every finished month, quarter or year) and, optionally, which of the workspace's storage audit streams also receives a copy.",
    example: "A quarterly SOC 2 pack, also written to our S3 bucket",
    fields: [
      { name: "name", label: "Name", kind: "text", required: true, maxLength: 80 },
      { name: "framework", label: "Framework", kind: "select", dynamic: true, required: true },
      { name: "cadence", label: "How often", kind: "select", dynamic: true, required: true },
      { name: "destinationStream", label: "Also write to", kind: "select", dynamic: true },
    ],
  },
  runbook: {
    id: "runbook",
    budget: { inputTokens: 3500, outputTokens: 3000 },
    title: "Runbook",
    surface: "cockpit",
    purpose: "Write an operational runbook: a title, a short key, when it applies, and clear numbered steps, each with what to do and the approval it needs before it runs (use approvals for risky steps such as failover, data changes or production restarts). Optionally a GitHub Actions workflow (repository, workflow file, branch, environment slugs) that runs it, only when the user names one.",
    example: "Database failover to the DR region, two admins approve the switch",
    fields: [
      { name: "title", label: "Title", kind: "text", required: true, maxLength: 120 },
      { name: "key", label: "Key", kind: "text", pattern: KEY },
      { name: "trigger", label: "When", kind: "select", dynamic: true },
      { name: "steps", label: "Steps", kind: "rows", maxItems: 30, columns: [
        { name: "title", label: "Step", kind: "text", required: true, maxLength: 160 },
        { name: "detail", label: "What to do", kind: "text", maxLength: 2000 },
        { name: "approval", label: "Approval", kind: "select", dynamic: true },
      ] },
      { name: "repository", label: "Workflow repository", kind: "text", pattern: REPO },
      { name: "workflowFile", label: "Workflow file", kind: "text", pattern: /^[\w.-]{1,100}\.ya?ml$/ },
      { name: "ref", label: "Branch", kind: "text", pattern: BRANCH },
      { name: "environments", label: "Environments", kind: "list", maxItems: 20, pattern: KEY },
    ],
  },
  member_invite: {
    id: "member_invite",
    title: "Invite a member",
    surface: "cockpit",
    purpose: "Invite one person to this workspace by email with a role. Use only an email address the user wrote in their request; never guess or complete one. Pick the role only from the choices (owner is never offered): an approver or reviewer is security_reviewer, an auditor or read-only person is read_only, finance is finance_viewer, day-to-day work is operator, someone who manages settings and members is admin. If the user names several people, fill the first and say in steps to invite the others the same way.",
    example: "Invite priya@acme.com as an approver",
    fields: [
      { name: "email", label: "Email", kind: "text", pattern: EMAIL, maxLength: 200, fromRequest: true, required: true },
      { name: "role", label: "Role", kind: "select", dynamic: true },
    ],
  },
  environment_variable: {
    id: "environment_variable",
    title: "Environment configuration value",
    surface: "both",
    purpose: "Set one configuration value for this environment that the deploy workflow reads. Keys are UPPER_SNAKE_CASE. Never put a password, token or key in the value: for those, use a secret reference such as secret://v19/<name> (saved in Services → Secrets) or a reference to the user's own manager such as secret://aws-sm/prod/db#password, and say in steps where to save the secret. If the user asks for several values, fill the first and list the rest in steps.",
    example: "Point API_URL at https://api.acme.com",
    fields: [
      { name: "key", label: "Key", kind: "text", pattern: ENV_KEY, required: true },
      { name: "value", label: "Value", kind: "text", maxLength: 2000, required: true },
      { name: "scope", label: "Applies to", kind: "select", dynamic: true, hint: "workspace default, one environment, or a variable set; only on forms that offer it" },
      { name: "description", label: "Description", kind: "text", maxLength: 200 },
    ],
  },
  ci_pipeline: {
    id: "ci_pipeline",
    budget: { inputTokens: 3500, outputTokens: 1500 },
    title: "Test steps",
    surface: "cockpit",
    purpose: "Add test steps to a repository's V19 Runner pipeline (.v19/ci.json). Each step is a shell command run in the repository's folder inside a Debian Node.js container as the node user, one after another; a failing step fails the run. Write commands that fit the repository the person names (for a Node project: npm ci first if it isn't there yet, then npm test, npx tsc --noEmit, npm run lint, npm run build). Debian packages a step needs (for example jq, python3, postgresql-client) go in packages, not in a step, because steps can't use apt. Keep step names short and plain (Install, Type check, Unit tests). Never put keys, tokens or passwords in a command. Steps are added to the existing ones; a step with the same name replaces the old one. Nothing changes until the person saves, which opens a pull request.",
    example: "Add a type check and a lint step, and make the tests stop after 20 minutes",
    fields: [
      { name: "image", label: "Image", kind: "select", options: CI_EDITOR_IMAGES, hint: "only when the person asks for a different Node.js version" },
      { name: "packages", label: "Debian packages", kind: "list", maxItems: 20, pattern: CI_PACKAGE },
      { name: "steps", label: "Steps", kind: "rows", maxItems: 20, columns: [
        { name: "name", label: "Name", kind: "text", required: true, maxLength: 80 },
        { name: "run", label: "Command", kind: "text", required: true, maxLength: 4000 },
        { name: "timeoutMinutes", label: "Limit (minutes)", kind: "number", min: 1, max: 60 },
      ] },
    ],
  },
};

export function isSetupTaskId(value: unknown): value is SetupTaskId {
  return typeof value === "string" && (SETUP_TASK_IDS as readonly string[]).includes(value);
}
