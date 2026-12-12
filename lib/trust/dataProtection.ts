/**
 * The public "How V19 protects your data" page (/trust/data) reads from here, so the plain-words
 * promise is written once. Every statement must match what the product does today
 * (docs/product/data-security.md). Never claim HIPAA, SOC 2 or any certification, never offer a
 * BAA, and never describe the AI minimization as a guarantee.
 */
export const DATA_PROTECTION_LAST_REVIEWED = "2026-12-08";

export interface DataProtectionPoint {
  id: string;
  title: string;
  body: string;
  href?: string;
  linkText?: string;
}

export interface DataProtectionSection {
  id: string;
  heading: string;
  intro: string;
  points: ReadonlyArray<DataProtectionPoint>;
}

export const DATA_PROTECTION_SECTIONS: ReadonlyArray<DataProtectionSection> = [
  {
    id: "data-stored",
    heading: "What we keep and how it is locked",
    intro: "V19 keeps the records of your changes: deploys, approvals, tickets, audit history and the settings that connect your tools. It does not need your application's own data to work.",
    points: [
      {
        id: "data-at-rest",
        title: "Stored encrypted, in the US",
        body: "Workspace records live in a Postgres database in the US that its provider encrypts at rest. Connections to it use TLS with verified certificates, and every query is limited to your workspace.",
      },
      {
        id: "data-credentials",
        title: "Credentials are sealed to your workspace",
        body: "Integration tokens, AI provider keys and V19 Secrets are encrypted with AES-256-GCM and bound to your workspace, so a copied row cannot be opened in another one. Nobody can read a stored value back in the product, us included. Each record now gets its own derived key, and keys can be replaced without downtime.",
      },
      {
        id: "data-own-key",
        title: "Use a key in your own AWS account",
        body: "Owners can encrypt the workspace's V19 Secrets, AI provider keys, the Agent's connector sign-ins and most built-in connections with their own AWS KMS key. V19 keeps only a data key wrapped by that key and reaches it through a role you create, with no AWS access keys stored. Turn the key off and, within minutes, V19 can no longer read those values. Deploy-gate connections (Azure DevOps, GitLab, Harness, Octopus) audit stream tokens (Splunk, Datadog, Elastic), outgoing webhook signing secrets, V19 Hosting alert and log drain destinations, Hosting database passwords and the signing secrets of incoming PagerDuty and Opsgenie incident webhooks, and the sign-in of connected Google Cloud projects, AWS accounts and Azure subscriptions move with the key too; only the short-lived callback of a deployment still waiting stays on V19's keys.",
      },
      {
        id: "data-hashed",
        title: "Some things are never stored at all",
        body: "Passwords, API keys and desktop sign-in tokens are kept only as hashes. Webhook signing secrets are stored encrypted, and older ones are rewritten encrypted the next time V19 delivers to that endpoint.",
      },
    ],
  },
  {
    id: "data-ai",
    heading: "Before anything reaches an AI model",
    intro: "Every Agent and AI request goes through one filter before it leaves V19.",
    points: [
      {
        id: "data-ai-minimized",
        title: "Identifiers are taken out first",
        body: "Credentials, US Social Security numbers, card numbers (checked with the Luhn rule), IBANs and labelled medical record numbers, patient ids, dates of birth and health plan member ids are replaced with a marker. The same step runs in front of every call V19 makes to a model: the Agent, the summaries and explanations around a release, the in-app helper and support replies. This lowers the chance of sending such data to a model provider. It is not a guarantee, so don't paste patient records into a chat.",
      },
      {
        id: "data-ai-choice",
        title: "You choose where it goes",
        body: "Use V19's models, your own AI provider key, or the free starter model that runs on your own computer inside the desktop app. Admins decide which models a workspace may use.",
        href: "/trust/summary#summary-ai-agents",
        linkText: "How the Agent is governed",
      },
    ],
  },
  {
    id: "data-access",
    heading: "Who at V19 can see it",
    intro: "Our back office sits behind a passkey, and what we do in it shows up in your own records.",
    points: [
      {
        id: "data-access-log",
        title: "You see when we open your workspace",
        body: "When someone at V19 opens your workspace's account summary, creates an API key for it, adds or removes a webhook endpoint, looks at an endpoint's delivery history or a pipeline run's timings and cost, or looks at or changes your run budget, it is written to your own audit log. Owners and admins see it in Audit & security under V19 access to your data, for the last 90 days.",
      },
      {
        id: "data-access-limit",
        title: "What that list does not cover",
        body: "Direct access to the database, for example through the provider's console, is not seen by the application and is not listed. We say so rather than call the list complete.",
      },
    ],
  },
  {
    id: "data-delete",
    heading: "Taking it back",
    intro: "You can take every record with you, and delete the workspace yourself.",
    points: [
      {
        id: "data-export",
        title: "Download everything, any day",
        body: "A workspace owner can download every record as one ZIP, with no row limit and a SHA-256 checksum for each file. Secrets are never included.",
        href: "/trust/leaving",
        linkText: "If you leave V19",
      },
      {
        id: "data-self-delete",
        title: "Delete the workspace yourself, with a receipt",
        body: "An owner schedules deletion in cockpit Settings → Security. Every owner is emailed, nothing is removed for 7 days and any owner can cancel until then. Afterwards V19 deletes the workspace's rows table by table and emails a receipt with the number of rows removed from each table, signed so it can be checked later. Records under an audit legal hold are not deleted, and a plan that still bills must be cancelled first.",
        href: "/docs/settings#delete-workspace",
        linkText: "Settings guide",
      },
      {
        id: "data-delete-account",
        title: "Delete your own account",
        body: "Anyone can delete their own V19 account in cockpit Settings → Security by typing their sign-in email. Nothing is removed for 7 days and they can cancel until then. Then V19 deletes their personal workspace, their memberships, desktop sessions and own chat and AI history, and finally the sign-in account, and emails a signed receipt. It is refused while they are the only owner of a shared workspace that others still use, so a team is never left without an owner. What they did in shared workspaces stays with those workspaces.",
        href: "/docs/settings#delete-account",
        linkText: "Settings guide",
      },
    ],
  },
];

export const DATA_PROTECTION_NOT_PROMISED: ReadonlyArray<string> = [
  "We are not SOC 2 audited or certified, and we do not claim HIPAA compliance or sign business associate agreements.",
  "Removing identifiers before AI lowers risk; it does not catch every way personal data can be written.",
  "Database backups keep deleted rows until they expire on the provider's normal schedule, and the deletion receipt says so.",
  "Deleting your account does not remove what you did inside shared workspaces, such as approvals and audit records; those belong to the workspace.",
  "None of this is audited. It is our own description of how the product works today.",
];
