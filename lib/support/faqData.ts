/**
 * Public FAQ, shared by /docs/faq and the Ask V19 support agent.
 * One source of truth: edit answers here, never in two places.
 */
export const FAQ_GROUPS: ReadonlyArray<{ title: string; items: ReadonlyArray<{ q: string; a: string }> }> = [
  {
    title: "The basics",
    items: [
      {
        q: "What is V19?",
        a: "Change safety for regulated teams. V19 is one system for every production change: it runs the deploy, keeps the change ticket, asks a second person to approve, ties that approval to exactly the commit that shipped, and keeps the evidence your auditors ask for. You use it in the V19 desktop app, with setup and admin pages in the web cockpit.",
      },
      {
        q: "What is the main workflow?",
        a: "Connect GitHub, pick a repository and an environment, and start a deploy or a merge. V19 shows what changes and how risky it is, asks someone other than you to approve it, then runs it with a staged rollout that halts on its own if things go wrong. The Agent can do the same work for you, and it never approves its own changes.",
      },
      {
        q: "Does V19 replace my existing tooling?",
        a: "It replaces the tools you stitched together around a release: the deploy tool (such as Harness or Octopus Deploy), the change-ticket queue, the approval rules in CI and the folder of audit evidence. Your code stays on GitHub and your cloud stays yours. You can also move gradually: V19 can gate deploys that still run in Azure DevOps, GitLab, Harness or Octopus.",
      },
    ],
  },
  {
    title: "Connections",
    items: [
      {
        q: "Which production deployment path is released?",
        a: "V19 deploys through your own GitHub Actions workflows. For AWS ECS, the workflow signs in to your AWS role with short-lived credentials, waits until the service is healthy, and rolls back to the previous version if it isn't. Deploys that run in Azure DevOps, GitLab, Harness or Octopus can wait on a V19 approval before they go.",
      },
      {
        q: "What permissions does V19 need?",
        a: "GitHub access is minted for one selected repository through the installed GitHub App. AWS credentials are not stored by V19; the deployment workflow uses GitHub OIDC and the role configured for the selected environment.",
      },
      {
        q: "Are credentials stored?",
        a: "The released AWS deployment path stores no long-lived AWS access key in V19. GitHub Actions obtains short-lived AWS credentials through OIDC. Provider tokens and desktop sessions remain tenant-scoped and are handled by the service, not entered into chat.",
      },
      {
        q: "How do I revoke access?",
        a: "Remove the GitHub App installation or repository grant, and remove or disable the configured AWS role trust relationship. The desktop Integration Center shows the server-verified connection state.",
      },
    ],
  },
  {
    title: "Agent and approvals",
    items: [
      {
        q: "Can the Agent change a repository by itself?",
        a: "Only where your admin allows it. With Build mode on, the Agent can write freely on its own development branches. Anything that reaches production, and any change to your CI or deploy files, waits for a person to approve it. The Agent can never approve its own work.",
      },
      {
        q: "What is recorded?",
        a: "Every Agent tool call receives an audit record, including low-risk reads. Proposed writes record their inputs, risk, status, approval or rejection, execution result, and timestamps.",
      },
      {
        q: "Why might the Agent refuse to run?",
        a: "AI is opt-in per workspace. The runtime checks AI credit and provider policy before calling a model, and fails closed if either check is not satisfied. A model also has to be enabled in workspace settings.",
      },
      {
        q: "Does the Agent remember repository context?",
        a: "Yes. Each conversation keeps the repository, branch and environment you picked, and the Agent can keep notes for your workspace between conversations.",
      },
    ],
  },
  {
    title: "Execution & approval",
    items: [
      {
        q: "Does V19 apply changes automatically?",
        a: "Read-only checks may execute inline. Medium- and high-risk changes require explicit approval, and production context can only increase risk. The Agent cannot approve its own proposal.",
      },
      {
        q: "What if an execution fails?",
        a: "A staged rollout halts on its own when health checks fail, and the deploy rolls back where your target supports it (AWS ECS does). If a rollback can't run automatically, V19 keeps the failure on screen so a person can deploy the last good version.",
      },
      {
        q: "Can an admin bypass production controls?",
        a: "Not by default. An owner can turn on an emergency path ahead of time for when V19 itself can't be reached. Every use is recorded, alerts your team and shows up for review. See /docs/break-glass.",
      },
    ],
  },
  {
    title: "Deployment and Airflow",
    items: [
      {
        q: "How does environment selection work?",
        a: "Each environment can map to an AWS region, role ARN, ECS cluster, and ECS service. Selecting an environment gives the Agent and deployment workflow that governed target instead of asking the user to type cloud coordinates into chat.",
      },
      {
        q: "How does Airflow participate?",
        a: "A configured Airflow connection can expose DAGs for click-based selection and dependency checks. Scheduling or triggering a governed action must still pass the configured approval, retry, notification, and audit boundaries.",
      },
      {
        q: "What happens after an ECS dispatch?",
        a: "The tenant workflow captures the previous task definition, performs the deployment, waits on ECS steady-state validation, and automatically restores the previous task definition if the new service does not stabilize.",
      },
    ],
  },
  {
    title: "Desktop",
    items: [
      {
        q: "Is there a desktop app?",
        a: "Yes. The signed V19 desktop app for macOS and Windows is where daily work happens. Get it from /download.",
      },
      {
        q: "What does the desktop app do that the web doesn't?",
        a: "Daily work (deploys, approvals, tickets, the Agent) lives in the desktop app. Setup, admin and audit pages (members, approval rules, integrations, billing, evidence for auditors) live in the web cockpit, and the desktop app links straight to them.",
      },
      {
        q: "Where do I download?",
        a: "Visit /download. It picks the right installer for your computer.",
      },
    ],
  },
  {
    title: "Pricing & access",
    items: [
      {
        q: "How is V19 priced?",
        a: "V19 is free to explore with unlimited users and no seats. You pay from a prepaid balance for AI and, from 1 July 2027, for production services above your free ones ($15 a month each above 10, 25 free for early sign-ups). For AI: exact per-model rates, the cost shown before each action, and never a charge beyond what you prepaid. Owners and admins buy packs under Control → Usage & billing; credits never expire. See /plans for the rate card.",
      },
      {
        q: "Can I review the product before paying?",
        a: "Yes. The interactive demonstration is labeled as scripted sample data, documentation is public, and V19 imposes no monthly deployment cap for customer-managed runners. Your CI and cloud providers may charge separately.",
      },
      {
        q: "Which identity options are available?",
        a: "Email, Google and GitHub sign-in, plus company single sign-on with SAML or OIDC (Okta, Microsoft Entra, Google Workspace and others). With SSO, V19 picks the connection from the work email and gives roles only from your rules. See /docs/sso-setup.",
      },
    ],
  },
];
