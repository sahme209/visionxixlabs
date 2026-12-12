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
          answer: "Owners and admins invite people from Settings → Permissions: enter their email, choose a role (Operator by default) and choose Send invitation. V19 emails the link, and you can copy it to send yourself.",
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
    test: /\bwhat('s| is| does)\b.*\b(the )?(v19 )?agent\b|\bhow does the agent work\b/i,
    answer: surface => ({
      answer: `The V19 Agent is the AI you work with in the desktop app's Agent tab: it reads code and files, researches and prepares changes on its own branches. Anything that changes a real system, like a deploy or a merge, goes through your workspace's approvals, and it can't approve its own request.${surface === "cockpit" ? " Admins choose its models and switches under AI & Agents." : ""}`,
      href: "/docs/agent-gateway", title: "Agent gateway", open: surface === "desktop" ? "agent" : "/control/ai-agents",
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
