/**
 * "Let the Agent set this up": the setup forms the Agent can fill (pure, no IO).
 *
 * Each task describes one existing form: its fields, which values are allowed and which fields
 * are secrets. Secrets are never proposed or sent to the model; the Agent tells the user how to
 * get them instead. The form itself still saves, so every permission check, rule and audit entry
 * of the form applies unchanged.
 */

export type SetupFieldKind = "text" | "url" | "number" | "boolean" | "select" | "multiselect" | "datetime" | "secret";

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
  pattern?: RegExp;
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
}

export const SETUP_TASK_IDS = [
  "hosting_new_app",
  "hosting_add_server",
  "code_connect_server",
  "branch_deploy_rule",
  "deployment_freeze",
  "privileged_access_request",
] as const;
export type SetupTaskId = (typeof SETUP_TASK_IDS)[number];

const BRANCH = /^[\w./*-]{1,120}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/;
const PATH = /^\/[\w./~%-]{0,200}$/;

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
};

export function isSetupTaskId(value: unknown): value is SetupTaskId {
  return typeof value === "string" && (SETUP_TASK_IDS as readonly string[]).includes(value);
}
