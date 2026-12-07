/**
 * Outside dependencies (pure): every outside product V19 runs on or lets customers connect, how far
 * V19's own version beside it has come, and what to do next. The founder page at /founder/dependencies
 * reads this; docs/product/dependency-map.md is the long-form version, and a test keeps every name here
 * present there. The monthly watch (6th of each month) updates both and bumps MAP_REVIEWED.
 *
 * Rule (Samir, 2026-12-06): the integration stays the default; V19's own version sits beside it and is
 * promoted later. Costs are approximate public list prices or our own bills, never guesses dressed as
 * facts; null means not known.
 */

export const MAP_REVIEWED = "2026-12-07";
/** The map counts as out of date this many days after the last review. */
export const REVIEW_EVERY_DAYS = 31;

/** How far V19's own version has come. "vendor" = we keep the vendor on purpose. */
export type Stage = "vendor" | "planned" | "building" | "built" | "promoted";
export const STAGE_ORDER: readonly Exclude<Stage, "vendor">[] = ["planned", "building", "built", "promoted"];
export const STAGE_LABEL: Record<Stage, string> = {
  vendor: "Staying with the vendor",
  planned: "Ours is planned",
  building: "Ours is being built",
  built: "Ours is built, not promoted",
  promoted: "Ours is promoted",
};

export type Side = "runs_on" | "customers_connect";
export type Risk = "high" | "medium" | "low";

export interface Dependency {
  id: string;
  /** Must appear in docs/product/dependency-map.md. */
  name: string;
  side: Side;
  usedFor: string;
  /** What V19 (runs_on) pays per month, in US dollars; null when unknown or not ours to pay. */
  monthlyUsd: number | null;
  costNote: string;
  risk: Risk;
  stage: Stage;
  /** V19's own version, when there is one. */
  ours?: string;
  /** The single next step, in plain words. */
  next: string;
  /** True when the next step needs Samir himself (an account, a payment, a yes). */
  needsSamir?: boolean;
  /** A date that matters for the next step (ISO day), with what happens then. */
  due?: { on: string; what: string };
  /** Where the next step is taken (a cockpit or founder page), with the link's words. */
  href?: string;
  hrefLabel?: string;
}

export const DEPENDENCIES: readonly Dependency[] = [
  // What V19 runs on
  { id: "vercel", name: "Vercel (hosting, crons, edge)", side: "runs_on", usedFor: "Website, cockpit, API and crons", monthlyUsd: 22, costNote: "$20 Pro seat plus about $1 to $2 of build time since builds moved to GitHub", risk: "medium", stage: "building", ours: "V19 Hosting on our AWS server", next: "Seven-day check of the hidden copy at next.visionxixlabs.com, then switch DNS with Samir's yes and Fatima's approval", needsSamir: true, due: { on: "2026-12-13", what: "seven-day check ends" } },
  { id: "vercel-settings", name: "App settings kept in Vercel", side: "runs_on", usedFor: "Server releases read the website's settings from Vercel", monthlyUsd: null, costNote: "Inside the Vercel plan", risk: "high", stage: "planned", ours: "V19 Secrets", next: "Move the server's settings into V19 Secrets before Vercel is cancelled, or the server loses them", href: "/control/secrets", hrefLabel: "Open V19 Secrets" },
  { id: "neon-billing", name: "Neon Postgres", side: "runs_on", usedFor: "Main database (billed through the Vercel Marketplace)", monthlyUsd: null, costNote: "Not shown separately on the Vercel bill", risk: "high", stage: "vendor", next: "Move Neon billing to Neon directly before leaving Vercel; the database itself stays on Neon", needsSamir: true },
  { id: "vercel-analytics", name: "Vercel Web Analytics", side: "runs_on", usedFor: "Website page views", monthlyUsd: 0, costNote: "Inside the Vercel plan", risk: "low", stage: "built", ours: "V19 Hosting Analytics tab", next: "Switch at the DNS cutover" },
  { id: "aws-website", name: "AWS website server", side: "runs_on", usedFor: "Staging and the hidden production copy (t4g.small, us-east-2)", monthlyUsd: 18.3, costNote: "Server, disk and address; budget alerts at $10, $16 and $20", risk: "low", stage: "vendor", next: "Nothing; rented servers are the plan. Watch the budget alert" },
  { id: "oracle-free", name: "Oracle Always Free", side: "runs_on", usedFor: "Planned free machines for V19 Code and the runner", monthlyUsd: 0, costNote: "$0; Oracle can reclaim idle machines", risk: "medium", stage: "vendor", next: "The retry keeps asking for capacity every round; nothing to do until a machine exists" },
  { id: "github", name: "GitHub (repos, PRs)", side: "runs_on", usedFor: "Our source code and pull requests", monthlyUsd: 0, costNote: "$0", risk: "high", stage: "built", ours: "V19 Code", next: "First real move is CarPilot once the forge server exists; V19's own code moves only on Samir's yes", href: "/control/integrations/forgejo", hrefLabel: "Open V19 Code" },
  { id: "github-actions", name: "GitHub Actions", side: "runs_on", usedFor: "Tests, builds and releases", monthlyUsd: 0, costNote: "$0 standard runners; long queues on release days", risk: "medium", stage: "building", ours: "V19 Runner", next: "Main and release builds move to the on-demand AWS runner; pull request tests stay on GitHub", href: "/control/runners", hrefLabel: "Open runners" },
  { id: "ghcr", name: "GHCR (container registry)", side: "runs_on", usedFor: "Website server image", monthlyUsd: 0, costNote: "$0", risk: "low", stage: "built", ours: "Package registry in V19 Code (one setting)", next: "Copy the running and previous images across before switching, so rollback still works" },
  { id: "releases", name: "GitHub Releases (sahme209/axiom-releases)", side: "runs_on", usedFor: "Desktop downloads and the update feed", monthlyUsd: 0, costNote: "$0", risk: "medium", stage: "planned", ours: "V19 Hosting files or V19 Code releases", next: "Later, after V19 Code is the primary home" },
  { id: "models", name: "Frontier models (Anthropic, OpenAI, Gemini, DeepInfra off)", side: "runs_on", usedFor: "Agent, support and setup help", monthlyUsd: null, costNote: "Paid from customer credits or their own keys", risk: "medium", stage: "building", ours: "V19 AI", next: "Keep training V19 AI on free GPUs; frontier models stay for build work" },
  { id: "gpu", name: "Kaggle GPUs, Hugging Face", side: "runs_on", usedFor: "Training and hosting V19 AI", monthlyUsd: 0, costNote: "$0 free tiers", risk: "medium", stage: "vendor", next: "Own GPUs only when revenue pays for them" },
  { id: "renovate", name: "Renovate / Dependabot", side: "runs_on", usedFor: "Dependency updates", monthlyUsd: 0, costNote: "$0", risk: "low", stage: "planned", ours: "Updates inside V19 Code", next: "Runs as a scheduled job once the forge server exists" },
  { id: "outreach", name: "Apollo, social networks", side: "runs_on", usedFor: "Outreach and posting", monthlyUsd: 0, costNote: "$0 free tiers", risk: "low", stage: "building", ours: "Marketing autopilot", next: "Recurring posting runs on V19's own AI" },
  { id: "resend", name: "Resend", side: "runs_on", usedFor: "Sending and receiving email", monthlyUsd: 0, costNote: "Free tier", risk: "low", stage: "vendor", next: "Keep; our own mail servers would land in spam" },
  { id: "s3", name: "AWS S3", side: "runs_on", usedFor: "Sealed 7-year audit archive", monthlyUsd: 24, costNote: "About $290 a year, approved", risk: "low", stage: "vendor", next: "Keep; durability is what we pay for" },
  { id: "chat", name: "Slack, Teams", side: "runs_on", usedFor: "Approvals and notices in chat", monthlyUsd: 0, costNote: "$0", risk: "low", stage: "vendor", next: "Keep" },
  { id: "sign-in", name: "Amazon Cognito, Google, GitHub sign-in", side: "runs_on", usedFor: "Customer sign-in", monthlyUsd: 0, costNote: "About $0 at our volume", risk: "low", stage: "vendor", next: "Keep as options beside our own SSO" },

  // What customers connect inside V19
  { id: "c-scm", name: "Source control", side: "customers_connect", usedFor: "GitHub, GitLab, Forgejo", monthlyUsd: null, costNote: "GitHub Team $4 per user a month", risk: "high", stage: "built", ours: "V19 Code", next: "Rehearse CarPilot end to end on a real server", href: "/control/integrations/forgejo", hrefLabel: "Open V19 Code" },
  { id: "c-ci", name: "CI", side: "customers_connect", usedFor: "GitHub Actions, Jenkins, CircleCI, Buildkite, Azure Pipelines", monthlyUsd: null, costNote: "Per-minute runner billing", risk: "medium", stage: "building", ours: "V19 Runner", next: "A week side by side on our own repo, then offer it", href: "/control/runners", hrefLabel: "Open runners" },
  { id: "c-hosting", name: "Hosting", side: "customers_connect", usedFor: "Vercel, AWS, Azure, GCP", monthlyUsd: null, costNote: "Vercel Pro $20 per user a month plus usage", risk: "medium", stage: "built", ours: "V19 Hosting", next: "Our own website moves first; that is the proof customers ask for", href: "/control/hosting", hrefLabel: "Open V19 Hosting" },
  { id: "c-batch", name: "Batch / data pipelines", side: "customers_connect", usedFor: "Airflow, Dagster, Prefect, Argo, Control-M, Databricks, Kubernetes jobs", monthlyUsd: null, costNote: "Astronomer or Dagster Cloud usage", risk: "medium", stage: "built", ours: "V19 Batch", next: "Offer it to teams that have no scheduler yet" },
  { id: "c-monitoring", name: "Monitoring, uptime, errors", side: "customers_connect", usedFor: "Datadog, New Relic, Grafana, Sentry, Checkly and more", monthlyUsd: null, costNote: "Datadog Infra Pro about $15 a host a month", risk: "medium", stage: "built", ours: "V19 Watch", next: "Add our own website as the first Watch service after cutover", href: "/control/watch", hrefLabel: "Open V19 Watch" },
  { id: "c-oncall", name: "Incident and on-call", side: "customers_connect", usedFor: "PagerDuty, Opsgenie, incident.io, Grafana OnCall and more", monthlyUsd: null, costNote: "PagerDuty about $21 to $41 per user a month", risk: "high", stage: "built", ours: "V19 On-call", next: "Opsgenie support ends 5 April 2027: its customers must move, so offer V19 On-call to them first", due: { on: "2027-04-05", what: "Opsgenie support ends" }, href: "/control/on-call", hrefLabel: "Open V19 On-call" },
  { id: "c-flags", name: "Feature flags", side: "customers_connect", usedFor: "LaunchDarkly, Unleash", monthlyUsd: null, costNote: "LaunchDarkly per connection and per monthly user", risk: "medium", stage: "built", ours: "V19 Flags", next: "Pitch it as the governed flag flip; keep the integrations as default", href: "/control/flags", hrefLabel: "Open V19 Flags" },
  { id: "c-secrets", name: "Secrets", side: "customers_connect", usedFor: "Vault, AWS, Azure and GCP secret managers, Doppler", monthlyUsd: null, costNote: "Doppler about $21 per user a month", risk: "high", stage: "built", ours: "V19 Secrets", next: "Use it for our own server settings first (the Vercel settings item above)", href: "/control/secrets", hrefLabel: "Open V19 Secrets" },
  { id: "c-status", name: "Status pages", side: "customers_connect", usedFor: "Statuspage and others", monthlyUsd: null, costNote: "Statuspage about $29 to $399 a month", risk: "low", stage: "planned", ours: "Customer status pages on our /status engine", next: "Fold into V19 Watch" },
  { id: "c-iac", name: "Infrastructure as code", side: "customers_connect", usedFor: "Terraform, OpenTofu", monthlyUsd: null, costNote: "HCP Terraform per managed resource", risk: "medium", stage: "planned", ours: "V19 IaC runs", next: "Next own product to start: remote state, governed plan and apply, drift checks" },
  { id: "c-registry", name: "Artifact registry", side: "customers_connect", usedFor: "ECR, GHCR, Artifactory", monthlyUsd: null, costNote: "Artifactory per GB and seat", risk: "low", stage: "built", ours: "Package registry in V19 Code", next: "Comes with V19 Code" },
  { id: "c-tickets", name: "Ticketing / change records", side: "customers_connect", usedFor: "Jira, Linear, ServiceNow", monthlyUsd: null, costNote: "ServiceNow ITSM per seat", risk: "low", stage: "built", ours: "V19 change records", next: "Position change records as the ServiceNow change alternative; no full Jira" },
  { id: "c-chat", name: "Chat", side: "customers_connect", usedFor: "Slack, Teams, Discord", monthlyUsd: null, costNote: "n/a", risk: "low", stage: "vendor", next: "Keep the integrations" },
];

export interface DependencyMove {
  dep: Dependency;
  /** Days until the due date; negative when it has passed. */
  daysLeft: number | null;
  urgency: "overdue" | "soon" | "samir" | "risk" | "later";
}

export interface DependencyBoard {
  reviewed: string;
  /** Days since the last review, and whether the monthly check is overdue. */
  reviewedDaysAgo: number;
  stale: boolean;
  /** The steps that matter now, most urgent first. Vendor items with nothing to do are left out. */
  moves: DependencyMove[];
  runsOn: Dependency[];
  customersConnect: Dependency[];
  /** Known monthly spend on what V19 runs on, and how many items have no known cost. */
  monthlyUsd: number;
  unknownCosts: number;
  /** How many items have V19's own version built or promoted. */
  ownBuilt: number;
  ownTotal: number;
}

const DAY = 86_400_000;
const dayStart = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const RANK: Record<DependencyMove["urgency"], number> = { overdue: 0, soon: 1, samir: 2, risk: 3, later: 4 };

function urgencyOf(dep: Dependency, daysLeft: number | null): DependencyMove["urgency"] {
  if (daysLeft !== null && daysLeft < 0) return "overdue";
  if (daysLeft !== null && daysLeft <= 30) return "soon";
  if (dep.needsSamir) return "samir";
  if (dep.risk === "high" && dep.stage !== "built" && dep.stage !== "promoted") return "risk";
  return "later";
}

/** Builds the founder board for a moment in time. Pure: same inputs, same board. */
export function dependencyBoard(deps: readonly Dependency[], now: Date, reviewed = MAP_REVIEWED): DependencyBoard {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const reviewedDaysAgo = Math.max(0, Math.round((today - dayStart(reviewed)) / DAY));
  const moves: DependencyMove[] = deps
    .filter((d) => d.stage !== "vendor" || d.needsSamir || d.due)
    .map((dep) => {
      const daysLeft = dep.due ? Math.round((dayStart(dep.due.on) - today) / DAY) : null;
      return { dep, daysLeft, urgency: urgencyOf(dep, daysLeft) };
    })
    .sort((a, b) => RANK[a.urgency] - RANK[b.urgency]
      || (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity)
      || (a.dep.side === b.dep.side ? 0 : a.dep.side === "runs_on" ? -1 : 1));
  const runsOn = deps.filter((d) => d.side === "runs_on");
  const own = deps.filter((d) => d.stage !== "vendor");
  return {
    reviewed,
    reviewedDaysAgo,
    stale: reviewedDaysAgo > REVIEW_EVERY_DAYS,
    moves,
    runsOn,
    customersConnect: deps.filter((d) => d.side === "customers_connect"),
    monthlyUsd: Math.round(runsOn.reduce((s, d) => s + (d.monthlyUsd ?? 0), 0) * 100) / 100,
    unknownCosts: runsOn.filter((d) => d.monthlyUsd === null).length,
    ownBuilt: own.filter((d) => d.stage === "built" || d.stage === "promoted").length,
    ownTotal: own.length,
  };
}
