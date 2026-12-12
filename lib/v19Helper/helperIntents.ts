/**
 * Plain-words answers to the questions people ask the V19 AI helper most (its own starter
 * questions included). Pure. Each answer is written for the helper, checked against the docs
 * page it links, and names where to go on the surface the person is using. Used when V19's own
 * model isn't reachable, so the helper answers the question instead of reciting a docs entry.
 *
 * Keep each answer true to its `href` page; when a screen or a docs page changes, change it here.
 */
import type { HelperPage, HelperSurface } from "./helperKernel";

export type HelperIntentAnswer = { answer: string; href: string; title: string; open?: string };

type Intent = {
  id: string;
  test: RegExp;
  answer: (surface: HelperSurface) => HelperIntentAnswer;
};

const INTENTS: readonly Intent[] = [
  {
    id: "who",
    test: /^(who|what) are you\b|\bare you (an? )?(ai|bot|robot|human|person|real)\b/i,
    answer: () => ({
      answer: "I'm V19 AI, an AI assistant built into V19. I can explain what's on a page, point you to the right place and draft a request for the V19 Agent. I can be wrong, and I never approve, deploy or change anything myself.",
      href: "/docs/getting-started", title: "Getting started with V19",
    }),
  },
  {
    id: "setup_first",
    test: /\b(set ?up|do|start|begin|configure)\b.*\bfirst\b|\bfirst steps?\b|\bwhere (do|should) i (start|begin)\b|\bget(ting)? started\b|\bhow do i start\b/i,
    answer: surface => surface === "desktop"
      ? {
          answer: "Start with three things. Connect GitHub under Settings → Integrations so V19 can see your repositories. Add your environments under Settings → Environments and choose who approves each one. Then ship a first change from Deployments → Deploy. Add other integrations only when your workflow needs them.",
          href: "/docs/getting-started", title: "Getting started with V19", open: "settings",
        }
      : {
          answer: "Start with three things. Connect GitHub under Integrations so V19 can see your repositories. Set up your environments and who approves them under Governance. Then install the V19 desktop app, where you ship your first change from Deployments → Deploy.",
          href: "/docs/getting-started", title: "Getting started with V19", open: "/control/integrations",
        },
  },
  {
    id: "password",
    test: /\b(change|reset|forgot|forgotten|new|update|lost)\b.*\bpassword\b|\bpassword\b.*\b(change|reset|forgot|update)\b/i,
    answer: () => ({
      answer: "There's no password form inside V19: you change it with a reset link. Sign out, choose Forgot password? on the sign-in page and enter your email. V19 sends a link that works once and expires in an hour, and you choose the new password there. If you sign in with Google, GitHub or company sign-in, change it with that provider instead.",
      href: "/docs/settings#security", title: "Understand the Security tab",
    }),
  },
  {
    id: "two_step",
    test: /\b(two[- ]?(step|factor)|2fa|mfa|multi[- ]?factor|authenticator( app)?|totp)\b/i,
    answer: surface => ({
      answer: `${surface === "desktop" ? "That's in the cockpit in your browser: " : ""}Settings & sessions → Security → Two-step sign-in → Set up two-step sign-in. You scan a code with an authenticator app such as 1Password, Google Authenticator or Microsoft Authenticator, and keep the recovery codes it gives you. It covers password sign-ins; Google, GitHub and company sign-in use your provider's own protection. Owners can also require it for everyone who signs in with a password.`,
      href: "/docs/settings#security", title: "Understand the Security tab", ...(surface === "cockpit" ? { open: "/control/settings" } : {}),
    }),
  },
  {
    id: "delete_workspace",
    test: /\b(delete|close|shut down)\b.*\b(this|my|our|the|a)\s+workspace\b/i,
    answer: surface => ({
      answer: `${surface === "desktop" ? "That's in the cockpit in your browser: " : ""}Settings & sessions → Security → Delete this workspace (workspace owners only). Type the workspace ID to schedule it. Every owner is emailed, nothing is removed for 7 days and any owner can cancel until then. Cancel a paid plan first, and your personal workspace can't be deleted this way (delete your account instead). Afterwards the owners get a signed receipt of what was removed.`,
      href: "/docs/settings#security", title: "Understand the Security tab", ...(surface === "cockpit" ? { open: "/control/settings" } : {}),
    }),
  },
  {
    id: "delete_account",
    test: /\b(delete|remove|close|erase)\b.*\b(my )?(account|profile)\b|\bleave v19\b/i,
    answer: surface => ({
      answer: `${surface === "desktop" ? "That's in the cockpit in your browser: " : ""}Settings & sessions → Security → Delete my account. Type your sign-in email to schedule it. You're emailed a link to cancel, and nothing is removed for 7 days. If you're the only owner of a shared workspace other people still use, make someone else an owner first. What you did in shared workspaces stays with those workspaces, and you get a signed receipt.`,
      href: "/docs/settings#security", title: "Understand the Security tab", ...(surface === "cockpit" ? { open: "/control/settings" } : {}),
    }),
  },
  {
    id: "cancel_plan",
    test: /\bcancel\b.*\b(plan|subscription|billing|v19)\b|\b(downgrade|unsubscribe)\b.*\b(plan|subscription)?|\bstop (paying|billing|the subscription)\b/i,
    answer: surface => ({
      answer: `${surface === "desktop" ? "That's in the cockpit in your browser: " : ""}Usage & billing → Invoices → Secure billing portal, where owners and admins manage the subscription and payment details. V19 itself is free to explore, so cancelling a paid plan doesn't remove your workspace, and paid credits never expire.`,
      href: "/docs/usage-billing#invoices", title: "Invoices and payment details", ...(surface === "cockpit" ? { open: "/control/usage-billing" } : {}),
    }),
  },
  {
    id: "sso",
    test: /\b(sso|single sign[- ]?on|saml|oidc|okta|entra|azure ad|google workspace|company sign[- ]?in|identity provider|scim)\b/i,
    answer: surface => ({
      answer: `Company sign-in works with Microsoft Entra ID, Okta, Google Workspace and other OIDC or SAML providers. In your provider, register V19 as an app; then in the cockpit add the connection with your issuer, your email domains and a role rule for each group, and prove you own each domain with a DNS record. Nobody can sign in that way until all four steps pass. The Set up company sign-in guide has the steps for each provider.`,
      href: "/docs/members#sso", title: "Company sign-in", ...(surface === "cockpit" ? { open: "/control/settings" } : {}),
    }),
  },
  {
    id: "secrets",
    test: /\b(add|create|store|save|keep|rotate|change|update|restore|delete|where)\b.*\bsecrets?\b|\bsecrets?\b.*\b(add|rotate|store|version)\b|\bv19 secrets\b/i,
    answer: surface => ({
      answer: surface === "desktop"
        ? "Secrets live in the cockpit under Secrets, and Deployments → Deploy → Secrets here shows their versions, rotation and which workloads still run an old value. Each new value becomes a numbered version you can restore within 30 days, and a change to production goes through the same approvals as a deploy. Never paste a secret value into this chat."
        : "Open Secrets. A secret belongs to one environment or to all of them; each new value becomes a numbered version you can restore within 30 days, and you can set Rotate every N days to get an email when one is due. A change to production goes through the same approvals as a deploy. Never paste a secret value into this chat.",
      href: "/docs/secrets#change", title: "Add, rotate, restore or delete", open: surface === "desktop" ? "deployment-requests" : "/control/secrets",
    }),
  },
  {
    id: "flags",
    test: /\bfeature flags?\b|\b(add|create|new|turn (on|off)|flip|roll ?out)\b.*\bflags?\b|\bflags?\b.*\b(add|create|turn on|roll ?out)\b|\bv19 flags\b/i,
    answer: surface => ({
      answer: `Create flags in the cockpit under Flags, then turn them on or off in the desktop app under Changes → Flags. You choose the environment and the steps, for example 10%, then 50%, then 100%. In production each step is a governed change, so approvals, freezes and change windows apply, and if V19 Watch sees the service failing the flag turns itself back off.`,
      href: "/docs/flags#change", title: "Turn a flag on, in steps", open: surface === "desktop" ? "changes" : "/control/flags",
    }),
  },
  {
    id: "runner",
    test: /\bv19 runner\b|\b(run|running)\b.*\btests?\b.*\b(v19|runner|own server|my server)\b|\brunners?\b.*\b(set ?up|add|turn on)\b/i,
    answer: surface => ({
      answer: `Add a server under Hosting → Add server (add --runner-only to the install command for a machine that only runs tests). Then in Runners set the CPUs and memory and choose Run test jobs here; owners and admins can do this. Finally add .v19/ci.json to the repository and push a commit, and its tests run on your server.${surface === "desktop" ? " Hosting and Runners are in the cockpit." : ""}`,
      href: "/docs/runners#set-up", title: "Set up V19 Runner", ...(surface === "cockpit" ? { open: "/control/runners" } : {}),
    }),
  },
  {
    id: "custom_domain",
    test: /\b(custom|own|my|our)\b.*\bdomains?\b|\b(add|point|connect|use)\b.*\bdomains?\b|\bdomains?\b.*\b(https|certificate|dns)\b/i,
    answer: surface => ({
      answer: `Every V19 Hosting app gets a working HTTPS address right away. For your own domain, point an A record at the server's public IP. The app's Domains tab${surface === "desktop" ? " in the cockpit's Hosting" : ""} shows whether the domain points there yet and, once the certificate is issued, who issued it and when it expires.`,
      href: "/docs/hosting#domains", title: "Domains and HTTPS", ...(surface === "cockpit" ? { open: "/control/hosting" } : {}),
    }),
  },
  {
    id: "byok",
    test: /\bbyok\b|\bbring (my|our|your) own key\b|\b(own|my|our)\b.*\b(anthropic|openai|claude|ai|provider|model)\b.*\bkey\b|\b(anthropic|openai)\b.*\b(api )?key\b/i,
    answer: surface => ({
      answer: `${surface === "desktop" ? "That's in the cockpit: " : ""}AI & Agents → Bring your own key. Add your company's Anthropic or OpenAI key; it's stored encrypted and never shown again, and your provider bills you directly. The first $50 of own-key usage each month has no V19 fee; after that V19 charges 10% of the provider's list price from your prepaid balance.`,
      href: "/docs/offline-ai#free-local-model", title: "Free starter AI on this device", ...(surface === "cockpit" ? { open: "/control/ai-agents" } : {}),
    }),
  },
  {
    id: "desktop_update",
    test: /\b(update|upgrade)\b.*\b(desktop|app|v19)\b|\b(new|latest) version\b/i,
    answer: () => ({
      answer: "From version 0.1.34 the desktop app updates itself. It checks shortly after it starts and every six hours; when an update is ready, a notice at the top of the window offers Update and restart. Nothing installs until you choose it, and V19 reopens where you left off. If you installed from the Microsoft Store, the Store keeps it updated.",
      href: "/docs/desktop-install#updates", title: "Desktop updates",
    }),
  },
  {
    id: "deploy_slot",
    test: /\b(book|reserve|schedule)\b.*\b(slot|deploy|deployment|time)\b|\bdeploy calendar\b|\bslots?\b.*\bdeploy/i,
    answer: surface => ({
      answer: `Open Deployments → Calendar${surface === "cockpit" ? " in the desktop app" : ""} and book a slot: environment, what, start and length. V19 checks it against the change windows, freezes and other bookings as you type and offers clear times. A slot is a plan, not a permission; only an environment that requires a booked slot holds deploys outside one.`,
      href: "/docs/change-requests#scheduled", title: "Deploy calendar", ...(surface === "desktop" ? { open: "deployment-requests" } : {}),
    }),
  },
  {
    id: "who_approves",
    test: /\bwho (can|may|should|is allowed to|has to) approve\b|\bwho approves\b|\b(can|may) i approve\b|\bapprove my own\b/i,
    answer: () => ({
      answer: "Owners, admins, operators and security reviewers can record an approval. Nobody can approve their own request: someone else must. The person who asked can always cancel it.",
      href: "/docs/governance-approvals#who", title: "Who can approve",
    }),
  },
  {
    id: "deploy_failed",
    test: /\b(deploy|deployment|release|run)\b.*\b(failed|fails|failing|broke|broken|stuck|hanging|not finishing)\b|\bwhy did (my|the) (deploy|deployment|release)\b/i,
    answer: surface => ({
      answer: `Open Deployments → Runs${surface === "cockpit" ? " in the desktop app" : ""}: it follows running and recent deployments, and the failed-run count in the sidebar opens the newest failed one so you can see where it stopped. If production needs to be back now, Deployments → Deploy shows the last good version with Prepare rollback to this version; a rollback still goes through checks and approvals.`,
      href: "/docs/rollback#rollback-last-good", title: "Roll back to the last good version", ...(surface === "desktop" ? { open: "deployment-requests" } : { open: "/control/runs" }),
    }),
  },
  {
    id: "api_key",
    test: /\b(get|create|make|new|generate|add)\b.*\bapi keys?\b|\bapi keys?\b.*\b(create|get|where)\b/i,
    answer: surface => ({
      answer: `${surface === "desktop" ? "In the cockpit, open" : "Open"} API keys and choose New key. Name it, pick its permissions and when it expires (7 to 90 days); Start from fills in a common set such as a coding agent or a CI pipeline. The key is shown once, so copy it then, and never paste it into a chat.`,
      href: "/docs/api-keys#create", title: "Create a key", ...(surface === "cockpit" ? { open: "/control/api-keys" } : {}),
    }),
  },
  {
    id: "agent_gateway",
    test: /\bagent gateway\b|\b(govern|connect|guard|control)\b.*\b(claude code|cursor|copilot|codex|coding agents?|ai agents?)\b/i,
    answer: surface => ({
      answer: `The Agent gateway puts your own coding agents, like Claude Code, Cursor or Copilot, under V19's approvals. Create an API key with governance:read and governance:request, then add V19 to the agent as an MCP server. Before a consequential action the agent asks V19: low-risk work goes ahead, deploys, merges and other risky changes wait for a person, and reading production secrets is refused. It's a cooperative check, not a sandbox.`,
      href: "/docs/agent-gateway#connect", title: "Connect your coding agent", ...(surface === "cockpit" ? { open: "/control/agent-gateway" } : {}),
    }),
  },
  {
    id: "insights",
    test: /\bdora\b|\b(delivery|deploy(ment)?) (metrics|insights|stats|frequency)\b|\blead time\b|\b(mttr|time to (recover|restore))\b|\bhow often (do )?we (ship|deploy)\b/i,
    answer: surface => ({
      answer: `${surface === "desktop" ? "In the cockpit, " : ""}Insights shows how often the workspace ships and how quickly it recovers: runs per week, success rate and median time over the last 30 days, open incidents and the median time to mitigate and resolve over 90 days, plus lead time from commit to a successful deploy per repository. Figures come only from recorded runs and incidents.`,
      href: "/docs/workspaces#insights", title: "Delivery insights for the workspace", ...(surface === "cockpit" ? { open: "/control/insights" } : {}),
    }),
  },
  {
    id: "host_app",
    test: /\bhost\b.*\b(app|site|website|service|api)\b|\bv19 hosting\b|\b(new|create|add)\b.*\bhosting\b/i,
    answer: surface => ({
      answer: `V19 Hosting runs your apps on a server you rent. ${surface === "desktop" ? "In the cockpit, open" : "Open"} Hosting, add a server and run the one install command it shows on it. Then choose New app, pick a GitHub repository and how it's built (V19 can recognise the framework, no Dockerfile needed), and Create and deploy starts the first deploy. Each app gets an HTTPS address right away.`,
      href: "/docs/hosting#apps", title: "Create an app", ...(surface === "cockpit" ? { open: "/control/hosting" } : {}),
    }),
  },
  {
    id: "aws",
    test: /\b(connect|link|add|set ?up|deploy to|use)\b.*\b(aws|amazon web services|ecs)\b/i,
    answer: surface => ({
      answer: `V19 deploys to AWS through a role you create, never a stored access key. Add the V19 deploy workflow to your repository, create an AWS role that trusts only that GitHub repository (OIDC), then in the desktop app's Settings → Environments give the environment its region, ECS cluster, service and role ARN. Try it on a non-production service first.`,
      href: "/docs/aws-setup", title: "AWS setup", ...(surface === "desktop" ? { open: "settings" } : {}),
    }),
  },
  {
    id: "rollback",
    test: /\broll(ing)? ?back\b|\brevert\b.*\b(deploy|release)\b|\bundo\b.*\b(deploy|release)\b/i,
    answer: surface => ({
      answer: `In Deployments → Deploy${surface === "cockpit" ? " in the desktop app" : ""}, choose the repository: V19 shows the last good version for that environment. Choose Prepare rollback to this version to fill the form. A rollback is an ordinary deployment, so checks, the change window and approvals still apply.`,
      href: "/docs/rollback#rollback-last-good", title: "Roll back to the last good version", ...(surface === "desktop" ? { open: "deployment-requests" } : {}),
    }),
  },
  {
    id: "ship",
    test: /\bhow (do|can|should) (i|we)\b.*\b(ship|deploy|release)\b|\bhow to (ship|deploy|release)\b|\bget (something|it|this|a change|my change|code)\b.*\b(approved|shipped|deployed|to production|live)\b/i,
    answer: surface => ({
      answer: `Open Deployments → Deploy${surface === "cockpit" ? " in the desktop app" : ""}, pick the repository, environment and version, and check readiness. If that environment needs approval, the request waits in Deployments → Approvals until an approver says yes. V19 then runs the deploy and keeps the whole record as evidence.`,
      href: "/docs/approval-workflow", title: "Approval workflow", ...(surface === "desktop" ? { open: "deployment-requests" } : {}),
    }),
  },
  {
    id: "environment",
    test: /\b(add|create|set ?up|new|configure)\b.*\benvironments?\b|\bwhere\b.*\benvironments?\b/i,
    answer: surface => surface === "desktop"
      ? {
          answer: "Owners and admins add environments under Settings → Environments. Each one is a place verified commits deploy to, with its own approvals, rules and change window. It then shows up as a target in Deployments → Deploy.",
          href: "/docs/aws-setup#target", title: "Map a V19 environment", open: "settings",
        }
      : {
          answer: "Owners and admins set up environments and their approval rules under Governance, or in the desktop app under Settings → Environments. Each one is a place verified commits deploy to, with its own approvals, rules and change window.",
          href: "/docs/aws-setup#target", title: "Map a V19 environment", open: "/control/governance",
        },
  },
  {
    id: "invite",
    test: /\b(add|invite)\b.*\b(teammate|team ?mate|member|person|people|colleague|user|someone)\b/i,
    answer: surface => surface === "desktop"
      ? {
          answer: "Owners and admins invite people from Settings → Members: enter their email, choose a role (Operator by default) and choose Send invitation. V19 emails the link, and you can copy it to send yourself.",
          href: "/docs/members#invite", title: "Invite a teammate", open: "settings",
        }
      : {
          answer: "Owners and admins invite people on Members: enter their email, choose a role (Operator by default) and choose Send invitation. V19 emails the link, and you can copy it to send yourself.",
          href: "/docs/members#invite", title: "Invite a teammate",
        },
  },
  {
    id: "audit_log",
    test: /\baudit\b.*\b(log|trail|record)s?\b|\bwho (approved|deployed|changed)\b/i,
    answer: surface => ({
      answer: surface === "desktop"
        ? "The audit log lives on Audit & Security in the cockpit. From the desktop app, open Settings → View audit log and V19 opens it for your workspace in the browser. Owners, admins, security reviewers and read-only members can read it."
        : "The audit log is on Audit & Security. Owners, admins, security reviewers and read-only members can read it, and it can be exported as evidence.",
      href: "/docs/audit-logs#desktop-settings", title: "View the audit log", ...(surface === "cockpit" ? { open: "/control/audit-security" } : {}),
    }),
  },
  {
    id: "platforms",
    test: /\b(windows|mac ?os|macbook|mac|linux)\b.*\b(work|run|support|install|available)|\b(work|run|supported|available)s?\b.*\b(windows|mac ?os|mac|linux)\b|\b(install|download|get)\b.*\b(app|desktop|windows|mac|linux)\b|\bwhich (os|platforms?)\b/i,
    answer: () => ({
      answer: "The V19 desktop app runs on macOS, Windows and Linux. On Windows the simplest way is V19 Studio from the Microsoft Store, which Microsoft signs and keeps updated; there's also a direct installer. Download links for every platform are on the website's download page.",
      href: "/docs/desktop-install", title: "Install the desktop app",
    }),
  },
  {
    id: "github",
    test: /\b(connect|link|add|set ?up|install)\b.*\bgit ?hub\b|\bgit ?hub\b.*\b(connect|connection|connected|app|access|repos?|work|working|broken|fail(s|ed|ing)?)\b/i,
    answer: surface => surface === "desktop"
      ? {
          answer: "Connect GitHub under Settings → Integrations. It installs the V19 GitHub App, and you choose which repositories it can see on GitHub. They then show up under Repositories and in Deployments → Deploy.",
          href: "/docs/integration-setup#github", title: "GitHub App", open: "settings",
        }
      : {
          answer: "Connect GitHub on Integrations. It installs the V19 GitHub App, and you choose which repositories it can see on GitHub. They then show up under Code and in the desktop app's Deployments → Deploy.",
          href: "/docs/integration-setup#github", title: "GitHub App", open: "/control/integrations",
        },
  },
  {
    id: "agent",
    test: /\bwhat('s| is| does)\b.*\b(the )?(v19 )?agent\b(?! gateway)|\bhow (does|do i use|can i use|to use) the (v19 )?agent\b/i,
    answer: surface => ({
      answer: `The V19 Agent is the AI you work with in the desktop app's Agent tab: it reads code and files, researches and prepares changes on its own branches. Anything that changes a real system, like a deploy or a merge, goes through your workspace's approvals, and it can't approve its own request.${surface === "cockpit" ? " Admins choose its models and switches under AI & Agents." : ""}`,
      href: "/docs/agent-gateway", title: "Agent gateway", open: surface === "desktop" ? "agent" : "/control/ai-agents",
    }),
  },
  {
    id: "reach",
    test: /\bwhat('s| is| does)\b.*\breach\b|\bwhat this touches\b|\bwhat (does|will|would) (this|the|a) change (touch|reach)\b/i,
    answer: surface => ({
      answer: `Reach is the line under every approval that says what the change touches. Open What this touches to see the apps that will run it, who the environment serves, the secrets and live flags there, the code that changed and how recent releases went. V19 reads the changed files and names what's worth a look, but it never says a change is safe, and you still decide. It's under ${surface === "desktop" ? "Deployments → Approvals" : "Governance → Approvals and on the Agent gateway page"}.`,
      href: "/docs/governance-approvals#reach", title: "See what a change touches before you approve", open: surface === "desktop" ? "deployment-requests" : "/control/governance",
    }),
  },
  {
    id: "agent_models",
    test: /\b(which|what) (ai )?models?\b.*\b(agent|use|pick|choose|available)\b|\b(change|switch|pick|choose|set)\b.*\b(the )?(agent'?s? )?model\b/i,
    answer: surface => ({
      answer: `${surface === "desktop" ? "Owners and admins choose that in the cockpit in your browser: " : ""}AI agents → Approved model routing sets which models people can pick in the Agent and which one is the default. Use is paid from workspace credits, or from your own key under Bring your own key. Background goals can use a separate, cheaper model from the same approved list.`,
      href: "/docs/agent-goals#ai-agents-page", title: "The AI agents page in the cockpit", ...(surface === "cockpit" ? { open: "/control/ai-agents" } : {}),
    }),
  },
  {
    id: "agent_activity",
    test: /\bwhat (did|has) the (v19 )?agent (do|done)\b|\b(see|check|find|review)\b.*\b(what|everything) the (v19 )?agent (did|has done|changed)\b|\bagent('s)? (activity|history|actions)\b/i,
    answer: surface => ({
      answer: surface === "desktop"
        ? "For one chat, open the Agent tab and look at its Details panel. For everything the Agent did across the workspace, open Audit & security in the cockpit in your browser: each action is recorded there."
        : "Audit & security keeps every action the Agent took across the workspace. For one chat, the desktop Agent's Details panel shows what it did there.",
      href: "/docs/agent-goals#ai-agents-page", title: "The AI agents page in the cockpit", open: surface === "desktop" ? "agent" : "/control/audit-security",
    }),
  },
  {
    id: "app_slow",
    test: /\b(app|v19|it|page|cockpit|site)\b.*\b(slow|laggy|lagging|sluggish|freez(es|ing)|hang(s|ing)?|not loading)\b|\b(slow|laggy)\b.*\b(app|v19|cockpit)\b/i,
    answer: surface => ({
      answer: `First check the V19 status page at /status: if something is degraded there, it's on our side and it says so. ${surface === "desktop" ? "If it's only the desktop app, make sure it's up to date (Update and restart when it offers one) and restart it." : "If it's only this page, reload it, and try another browser to rule out an extension."} If it's still slow, tell V19 Support which page and what you were doing.`,
      href: "/docs/troubleshooting", title: "Troubleshooting",
    }),
  },
  {
    id: "jira",
    test: /\b(connect|link|add|set ?up|use|integrate)\b.*\b(jira|servicenow)\b|\b(jira|servicenow)\b.*\b(connect|integrat|set ?up)/i,
    answer: surface => ({
      answer: `${surface === "desktop" ? "That's in the cockpit in your browser: " : ""}Integrations → Jira or ServiceNow. Once connected, their change tickets show under Tickets beside V19's own, and you can start a release draft from one. To make deploys to an environment need an approved Jira ticket, set its change-ticket rule in Governance.`,
      href: "/docs/change-requests#v19-change-tickets", title: "V19 change tickets", ...(surface === "cockpit" ? { open: "/control/integrations" } : {}),
    }),
  },
  {
    id: "attention",
    test: /\bneeds? (my )?attention\b|\bwhat('s| is) waiting\b|\bwhat should i (do|look at) (now|next|first)\b|\bneeds? me\b/i,
    answer: () => ({
      answer: "The Needs you bell in the top bar lists what's waiting on you across every screen, like approvals and reviews. When it says Nothing needs you, you're clear.",
      href: "/docs/surfaces", title: "Where things are",
    }),
  },
];

/** A plain-words answer for a common question, or null when it isn't one. */
export function helperIntentAnswer(question: string, surface: HelperSurface): (HelperIntentAnswer & { id: string }) | null {
  const q = question.trim();
  if (q.length > 240) return null;
  const intent = INTENTS.find(i => i.test.test(q));
  return intent ? { id: intent.id, ...intent.answer(surface) } : null;
}

/** Ids the curated answers may open, so a test can hold them to the real page lists. */
export function helperIntentOpenIds(surface: HelperSurface): string[] {
  return INTENTS.flatMap(i => { const o = i.answer(surface).open; return o ? [o] : []; });
}

/** "What can I do here?" on a page: what the page is for, from its own description. */
export function pagePurposeAnswer(page: HelperPage): string | null {
  if (page.id === "home") return "Home is where you start: it shows what's happening across your workspace and lets you plan a release.";
  if (page.label === "this page") return null;
  if (page.hint && /\s/.test(page.hint) && /^[A-Z]/.test(page.hint)) {
    const hint = page.hint.replace(/[.]$/, "");
    return `On ${page.label} you can ${hint.charAt(0).toLowerCase()}${hint.slice(1)}.`;
  }
  return null;
}
