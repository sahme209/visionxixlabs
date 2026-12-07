/**
 * Public "V19 vs X" comparison pages. Pure data.
 *
 * Every V19 claim here is grounded in the code audits under docs/product/parity/*-verified.md
 * (checked against source on 2026-12-01). Every rival claim is a structural fact from that
 * vendor's own public documentation. No pricing, ranking or superiority figures for a rival
 * are stated: readers are pointed to the vendor's current pages instead. Where the rival is
 * stronger, the page says so. Keep this file in sync when a parity audit changes.
 */

export interface ComparisonRow {
  topic: string;
  v19: string;
  rival: string;
}

export interface RivalComparison {
  slug: string;
  rival: string;
  title: string;
  description: string;
  /** One sentence for the page header. */
  lead: string;
  /** Where V19 is meant to be the better fit. */
  pickV19: readonly string[];
  /** Where the rival is the better fit today. Honest; keep it. */
  pickRival: readonly string[];
  rows: readonly ComparisonRow[];
  /** The audit this page is grounded in. */
  audit: { path: string; summary: string };
  /** Where a buyer goes next. */
  next: { label: string; href: string };
}

const COMMON_ROWS: readonly ComparisonRow[] = [
  {
    topic: "Who can start a production deploy",
    v19: "A signed-in person in the V19 desktop app, or CI with a deploy:request key acting as that key's owner. Every gate applies either way, a key has no emergency bypass, and nobody approves their own deploy.",
    rival: "",
  },
  {
    topic: "Changes made outside the pipeline",
    v19: "No-code watches for AWS (CloudTrail via EventBridge), Azure (Event Grid), Google Cloud audit logs and Kubernetes events, plus LaunchDarkly and Cloudflare audit logs, flag production changes that skipped V19 on the Changes page and count them in the regulator pack.",
    rival: "",
  },
  {
    topic: "Price per user",
    v19: "$0. Users, projects, environments and deployments are unlimited. You prepay for AI use and, from July 2027, for production services above your free ones.",
    rival: "",
  },
];

function rows(rival: readonly string[], specific: readonly ComparisonRow[]): ComparisonRow[] {
  return [...COMMON_ROWS.map((r, i) => ({ ...r, rival: rival[i] ?? "" })), ...specific];
}

export const RIVAL_COMPARISONS: readonly RivalComparison[] = [
  {
    slug: "harness",
    rival: "Harness",
    title: "V19 instead of Harness: one system for every production change",
    description: "V19 takes the place of Harness for teams whose hard problem is change control: approvals, change tickets and audit evidence on every production change. Where each one fits, and what V19 does not do yet.",
    lead: "Harness is a broad delivery platform with its own execution engine. V19 takes its place when the hard part is change control: it runs the release, with its own change tickets, approvals and evidence, and puts every production change through one approved, recorded path. Deploy jobs run in the GitHub Actions you already have, so there are no delegates to install.",
    pickV19: [
      "You already deploy with GitHub Actions and want approvals, change windows, tickets and evidence around it, not a second CI system.",
      "You need one path for code, config, feature flag, database and IAM changes, with staged rollout and an automatic halt.",
      "You are a regulated company and want each change tied to who approved it, which ticket, and what happened afterwards.",
      "You do not want to pay per user.",
    ],
    pickRival: [
      "You want one vendor to run your builds and deploys on its own delegates, including VM, WinRM and Tanzu targets V19 has no template for.",
      "You rely on GitOps application syncing: V19 reads Argo CD and Flux but never syncs or rolls them back.",
      "You need machine-learning verification of deploy health, stage templates and template reconciliation across repositories.",
      "You need database schema rollback steps or Terraform rollback built in.",
    ],
    rows: rows(
      [
        "Pipelines can be triggered by people, schedules, webhooks and API calls, subject to the pipeline's own approval stages.",
        "Harness governs changes that run through its pipelines.",
        "Check Harness's current pricing page; it offers free and paid editions.",
      ],
      [
        { topic: "Where deploys run", v19: "In your own GitHub Actions, using workflows V19 generates (Kubernetes rolling, blue/green and canary; Helm; Kustomize; Lambda; Cloud Run; Azure Functions; ECS) or one you name.", rival: "On Harness's execution engine, through delegates you install in your infrastructure." },
        { topic: "Automatic rollback", v19: "Kubernetes, Helm and serverless templates undo on failed readiness. An exhausted SLO error budget blocks production deploys, and a reported health regression halts a staged change.", rival: "Built-in rollback steps per deployment type, plus continuous verification." },
        { topic: "Moving over", v19: "Paste Harness NextGen pipeline YAML; V19 creates the environments and maps the steps. Production services are free for 6 months after your first import.", rival: "" },
      ],
    ),
    audit: { path: "docs/product/parity/harness-verified.md", summary: "We checked 311 Harness features against V19's code on 3 December 2026: 142 fully covered, 76 partly, 31 missing and 62 outside V19's scope." },
    next: { label: "Import a Harness pipeline", href: "/switch" },
  },
  {
    slug: "octopus-deploy",
    rival: "Octopus Deploy",
    title: "V19 instead of Octopus Deploy: releases without a server to run",
    description: "V19 takes the place of Octopus Deploy for teams that want approvals, change tickets and audit evidence on every production change without running a release server. Where each one fits, and what V19 does not do yet.",
    lead: "Octopus is a mature release and deployment server with its own agents and workers. V19 takes its place with nothing to host and no agent: it runs the release through the GitHub Actions you already have, with its own change tickets, approvals and staged rollout, and records every production change in one place.",
    pickV19: [
      "Your builds and deploys already live in GitHub Actions and you do not want to install and maintain agents or workers.",
      "You want config, flag, database and IAM changes to follow the same approvals, windows and staged rollout as code.",
      "You need to see production changes that skipped the pipeline entirely, in AWS, Azure or Kubernetes.",
      "You want unlimited users without a per-seat or per-target price.",
    ],
    pickRival: [
      "You deploy to Windows servers, IIS or on-premises machines through installed agents (Tentacles).",
      "You need tenanted deployments at large scale, ephemeral environments or self-hosted, private-network installation today.",
      "You want automatic promotion, guided failure and push-triggered releases built into the release server.",
      "You need a large library of ready-made step templates beyond ECS, Kubernetes, Helm and serverless.",
    ],
    rows: rows(
      [
        "Releases can be deployed by users with the right permissions, by triggers and by the API, subject to lifecycle and manual intervention steps.",
        "Octopus governs releases that run through its deployment processes.",
        "Check Octopus's current pricing page for cloud and server editions.",
      ],
      [
        { topic: "Where deploys run", v19: "In your own GitHub Actions runners. V19 dispatches the workflow after its gates pass: policy, branch rules, checks, rings, change windows and freezes, approvals and change tickets.", rival: "On Octopus workers and Tentacle agents you install, or on Octopus Cloud's dynamic workers." },
        { topic: "Change windows and freezes", v19: "Per-environment change windows and freezes. Overriding one is a recorded emergency bypass that needs a second owner or admin when the workspace has one.", rival: "Deployment freezes and lifecycle phases." },
        { topic: "Moving over", v19: "Paste an Octopus deployment process (Config-as-Code OCL or API JSON); V19 creates the environments. Production services are free for 6 months after your first import.", rival: "" },
      ],
    ),
    audit: { path: "docs/product/parity/octopus-verified.md", summary: "We checked 454 Octopus features against V19's code on 3 December 2026: 181 fully covered, 107 partly, 34 missing and 132 outside V19's agentless design." },
    next: { label: "Import an Octopus process", href: "/switch" },
  },
  {
    slug: "github-actions",
    rival: "GitHub Actions environments",
    title: "V19 and GitHub Actions: V19 runs the release, GitHub runs the jobs",
    description: "V19 takes over the release process from GitHub environments: one approved path for every production change, tickets, change windows, staged rollout and audit evidence. Your code and your workflow jobs stay on GitHub.",
    lead: "GitHub stays where your code lives and where your jobs run. V19 takes over deciding what may ship: it answers GitHub's deployment protection rules as a GitHub App and replaces environment reviewers with change windows, tickets, approval by risk and a record of every production change.",
    pickV19: [
      "You need approvals that depend on risk, change tickets in Jira or ServiceNow, change windows and freezes, not only required reviewers.",
      "You want config, flag, database and IAM changes governed too, not just workflow runs.",
      "Auditors ask who approved what, against which ticket, and what happened after; you want that as an exportable record.",
      "You want production changes made outside GitHub flagged automatically.",
    ],
    pickRival: [
      "Required reviewers, a wait timer and branch rules on an environment are enough for your team. They are built in and free on many plans.",
      "You do not need records outside GitHub, and nobody outside engineering reviews your changes.",
    ],
    rows: rows(
      [
        "Anyone who can run the workflow on an allowed branch, after the environment's required reviewers approve.",
        "Environments govern workflow jobs that target them; changes made elsewhere are not covered.",
        "Included with GitHub plans; check GitHub's current pricing for Actions minutes.",
      ],
      [
        { topic: "How they fit", v19: "V19 is a custom deployment protection rule App: GitHub asks V19 before a job targeting a protected environment runs.", rival: "Environments, required reviewers, wait timers and branch policies are built into GitHub." },
        { topic: "Self-approval", v19: "Blocked. An emergency bypass is recorded and needs a second owner or admin when the workspace has one.", rival: "Prevent self-review is an environment setting." },
        { topic: "Evidence", v19: "Each change keeps its approvals, ticket, checks, rollout stages and outcome, exportable as an audit bundle.", rival: "Deployment history and the workflow run log in GitHub." },
      ],
    ),
    audit: { path: "docs/product/parity/github-verified.md", summary: "We checked 371 GitHub features against V19's code on 1 December 2026. GitHub remains the main place for code and builds; V19 covers 145 of them fully, 52 partly and leaves 169 code-hosting and CI features to GitHub." },
    next: { label: "Download V19", href: "/download" },
  },
];

export function rivalComparison(slug: string): RivalComparison | null {
  return RIVAL_COMPARISONS.find((c) => c.slug === slug) ?? null;
}
