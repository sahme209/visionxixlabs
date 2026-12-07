/**
 * What V19 takes the place of, for the homepage "One system" section. Pure data.
 *
 * Every line states what V19 does today and links to the page that shows it. The last list says
 * what V19 does NOT take over, so the claim stays exact: V19 replaces the release process and the
 * tools that ran it, not your code host, your cloud or the machines your jobs run on. No price,
 * ranking or superiority statement about another vendor belongs here (see rivalComparisons.ts).
 */

export interface ReplacedTool {
  id: string;
  /** What a team has today. */
  before: string;
  /** Named examples of it. Kept factual: these are product names, nothing more. */
  examples: string;
  /** What V19 does in its place. */
  now: string;
  detail: string;
  link: { label: string; href: string };
}

export const REPLACES_HEADING = "One system where you had four.";

export const REPLACES_LEAD =
  "A release used to cross a deploy tool, a change-ticket queue, approval settings in CI and a folder of audit evidence. V19 does all four jobs in one place, so the approval, the ticket, the deploy and the proof are one record.";

export const REPLACED_TOOLS: readonly ReplacedTool[] = [
  {
    id: "deploy-tool",
    before: "A deploy tool",
    examples: "Harness, Octopus Deploy",
    now: "V19 runs the release",
    detail: "Environments, promotion order, staged rollout with an automatic halt, and rollback. Paste a Harness pipeline or an Octopus process and V19 sets up your environments.",
    link: { label: "Move your pipelines", href: "/switch" },
  },
  {
    id: "change-tickets",
    before: "A change-ticket queue",
    examples: "ServiceNow or Jira change requests",
    now: "V19 change tickets",
    detail: "Risk is scored from facts and the reasons are shown. High risk needs two approvers, the requester can't approve, and each ticket closes itself from what the deploy did.",
    link: { label: "How change requests work", href: "/docs/change-requests" },
  },
  {
    id: "ci-approvals",
    before: "Approval settings in CI",
    examples: "GitHub environment reviewers",
    now: "Gates that know the risk",
    detail: "Change windows, freezes, separation of duties and approval by risk, for deploys and for config, flag, database and access changes alike.",
    link: { label: "V19 and GitHub Actions", href: "/compare/github-actions" },
  },
  {
    id: "evidence",
    before: "Audit evidence by hand",
    examples: "Spreadsheets, screenshots, exports",
    now: "The record writes itself",
    detail: "An evidence pack for every release, and for any period a list of each production change with the ones no approval explains counted.",
    link: { label: "What your auditor gets", href: "/change-safety#cs-audit" },
  },
];

/** What stays where it is. Said next to the claim so nobody reads more into it. */
export const STAYS_YOURS: readonly string[] = [
  "Your code stays on GitHub or GitLab.",
  "Your cloud accounts stay yours; V19 runs no agent in your network.",
  "Deploy jobs still run on your own CI runners.",
  "Jira, ServiceNow and your monitoring can stay connected while you move.",
];
