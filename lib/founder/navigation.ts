/**
 * Founder console navigation (pure): the pages grouped the way the founder works through the day,
 * which one is open, and what the command bar offers for a typed query. Shared by the sidebar and
 * the ⌘K command bar so both always list the same pages.
 */

export type FounderGroup = "Today" | "Customers" | "Money" | "Operations";
export const GROUP_ORDER: readonly FounderGroup[] = ["Today", "Customers", "Money", "Operations"];

export interface FounderPage {
  href: string;
  label: string;
  group: FounderGroup;
  /** One line shown in the command bar. */
  hint: string;
  /** Extra words the command bar matches on. */
  keywords: string;
  /** Second key after "g", for example "g w" opens Workspaces. */
  key?: string;
}

export const FOUNDER_PAGES: readonly FounderPage[] = [
  { href: "/founder", label: "Company today", group: "Today", hint: "What to do next, the numbers and the path to $2B", keywords: "home overview dashboard moves valuation", key: "h" },
  { href: "/founder/week", label: "This week", group: "Today", hint: "The last 7 days against the 7 before", keywords: "weekly review summary", key: "k" },
  { href: "/founder/operations", label: "Run the business", group: "Today", hint: "Needs attention, billing follow-ups, health and to-dos", keywords: "operations attention todo checklist security billing", key: "o" },
  { href: "/founder/outreach", label: "Reach out today", group: "Today", hint: "Accounts where a personal note comes next, each with its draft", keywords: "outreach follow up email draft contact customers churn save reach", key: "n" },
  { href: "/founder/workspaces", label: "Workspaces", group: "Customers", hint: "Every customer workspace, searchable", keywords: "customers accounts search health", key: "w" },
  { href: "/founder/funnel", label: "Funnel and accounts", group: "Customers", hint: "Each workspace in its stage, and the biggest leak", keywords: "funnel conversion activation stalled", key: "f" },
  { href: "/founder/channels", label: "Where customers come from", group: "Customers", hint: "Sign-up channels followed to money", keywords: "channels acquisition marketing utm source", key: "c" },
  { href: "/founder/usage", label: "Product usage", group: "Customers", hint: "Deployments, V19 Hosting and which features customers use", keywords: "usage deployments hosting servers rollouts adoption engagement features secrets flags runner merge queue goals", key: "u" },
  { href: "/founder/support", label: "Support", group: "Customers", hint: "V19 Support conversations and what waits on you", keywords: "support tickets help email chat", key: "s" },
  { href: "/founder/support/quality", label: "V19 AI drafts", group: "Customers", hint: "How close V19 AI's support drafts are to what you sent, and training pairs", keywords: "v19 ai drafts quality edit diff training fine-tune pairs model support replies", key: "q" },
  { href: "/founder/feedback", label: "Customer feedback", group: "Customers", hint: "What customers said with the feedback button, and where they got stuck", keywords: "feedback nps sentiment frustrated complaints happy messages voice of customer", key: "v" },
  { href: "/founder/money", label: "Money by month", group: "Money", hint: "Key SaaS numbers, what came in, refunds and paying workspaces", keywords: "revenue money payments refunds csv mrr arr run rate arpa churn nrr grr retention quick ratio ltv lifetime value saas metrics", key: "m" },
  { href: "/founder/cohorts", label: "Cohort retention", group: "Money", hint: "Money and customers kept, by the month they first paid", keywords: "cohort retention churn nrr kept triangle", key: "r" },
  { href: "/founder/ai", label: "AI margins", group: "Money", hint: "AI cost against what customers paid, by model and workspace", keywords: "ai margin cost models tokens llm provider gross margin unit economics", key: "e" },
  { href: "/founder/plan", label: "Growth model", group: "Money", hint: "Change the drivers and see when each milestone lands", keywords: "plan model forecast scenario arr 2b milestone what if", key: "g" },
  { href: "/founder/investors", label: "Investor update", group: "Money", hint: "A draft update from this month's records", keywords: "investors update letter", key: "i" },
  { href: "/founder/marketing", label: "Marketing autopilot", group: "Operations", hint: "Posts on LinkedIn, X, Instagram and DEV, written and sent by V19", keywords: "marketing social posts linkedin twitter x instagram dev articles schedule queue v19 ai recurring", key: "p" },
  { href: "/founder/automation", label: "Done automatically", group: "Operations", hint: "Every step V19 took on its own", keywords: "automation autopilot audit log", key: "a" },
  { href: "/founder/engine", label: "Engine", group: "Operations", hint: "Every scheduled job: what ran, what failed, what is late", keywords: "engine cron jobs scheduled background health failing late timeout queue watchdog", key: "j" },
  { href: "/founder/crashes", label: "Desktop crashes", group: "Operations", hint: "Crash reports from the desktop app", keywords: "crashes desktop errors", key: "d" },
  { href: "/founder/dependencies", label: "Outside dependencies", group: "Operations", hint: "Every outside product we rely on, and our own version beside it", keywords: "dependencies vendors vercel github neon lock-in replace own version cost risk", key: "x" },
  { href: "/founder/blueprint", label: "Operations map", group: "Operations", hint: "How the company runs, department by department", keywords: "blueprint map departments", key: "b" },
  { href: "/back-office", label: "Passkeys and lock", group: "Operations", hint: "Passkeys that unlock this console, and lock it now", keywords: "security passkey lock step-up webauthn 2fa sign out back office" },
  { href: "/founder/tools", label: "More tools", group: "Operations", hint: "The older admin pages", keywords: "tools admin", key: "t" },
];

/** The page the path belongs to: the longest matching prefix, so /founder/workspaces/abc is Workspaces. */
export function activePage(pathname: string): FounderPage | null {
  const path = pathname.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  let best: FounderPage | null = null;
  for (const p of FOUNDER_PAGES) {
    if ((path === p.href || path.startsWith(`${p.href}/`)) && (!best || p.href.length > best.href.length)) best = p;
  }
  return best;
}

export function pageForKey(key: string): FounderPage | null {
  return FOUNDER_PAGES.find((p) => p.key === key.toLowerCase()) ?? null;
}

export type Command =
  | { kind: "page"; id: string; label: string; hint: string; href: string; group: FounderGroup }
  | { kind: "search"; id: string; label: string; hint: string; href: string };

/**
 * Commands for a typed query, best match first. Pages match on label, hint or keywords (every word
 * must match somewhere); a query that could be a workspace id or a member email also offers a
 * workspace search, first when it looks like an email or an id.
 */
export function commandResults(query: string, limit = 8): Command[] {
  const q = query.trim().toLowerCase();
  const pages: Command[] = [];
  const scored: Array<{ c: Command; score: number }> = [];
  for (const p of FOUNDER_PAGES) {
    const c: Command = { kind: "page", id: p.href, label: p.label, hint: p.hint, href: p.href, group: p.group };
    if (!q) { pages.push(c); continue; }
    const label = p.label.toLowerCase(), hay = `${label} ${p.hint.toLowerCase()} ${p.keywords}`;
    const words = q.split(/\s+/);
    if (!words.every((w) => hay.includes(w))) continue;
    const score = label.startsWith(q) ? 0 : label.includes(q) ? 1 : 2;
    scored.push({ c, score });
  }
  const matched = q ? scored.sort((a, b) => a.score - b.score).map((s) => s.c) : pages;
  const raw = query.trim();
  const looksLikeAccount = raw.length >= 3 && raw.length <= 120 && (raw.includes("@") || /^[A-Za-z0-9_-]{4,64}$/.test(raw.replace(/^…/, "")));
  if (!looksLikeAccount) return matched.slice(0, limit);
  const search: Command = { kind: "search", id: "search", label: `Find workspaces matching “${raw}”`, hint: raw.includes("@") ? "By member email" : "By workspace id", href: `/founder/workspaces?q=${encodeURIComponent(raw)}` };
  const strong = raw.includes("@") || /\d/.test(raw) || matched.length === 0;
  return (strong ? [search, ...matched] : [...matched, search]).slice(0, limit);
}
