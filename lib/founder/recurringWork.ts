/**
 * Recurring work inventory (pure data): every repeating job that Claude threads did for the company,
 * and who runs it now. Samir's rule (2026-12-06): mechanical, recurring work runs on V19's own
 * backend and V19's own AI at no extra cost, so it keeps working without a Claude membership.
 * Claude stays for deep build work; a person stays where a platform requires one.
 * Update the `owner` of a row in the same pull request that moves the job.
 */

export type WorkOwner = "v19" | "v19_soon" | "claude" | "person";

export interface RecurringJob {
  id: string;
  job: string;
  cadence: string;
  owner: WorkOwner;
  /** Where it runs today, or what moving it needs. */
  how: string;
  href?: string;
}

export const OWNER_LABEL: Record<WorkOwner, string> = {
  v19: "V19 runs it",
  v19_soon: "Moving to V19 next",
  claude: "Needs Claude",
  person: "Needs you",
};

export const RECURRING_JOBS: readonly RecurringJob[] = [
  { id: "social-posts", job: "LinkedIn, X and Instagram posts", cadence: "Tue, Thu, Sat 1:23 PM ET", owner: "v19", href: "/founder/marketing",
    how: "Marketing autopilot drafts from V19's records, V19 AI rewords, official APIs post. Each channel starts once its keys are connected." },
  { id: "devto-articles", job: "Technical article on DEV", cadence: "Saturdays", owner: "v19", href: "/founder/marketing",
    how: "Reviewed outlines, reworded by V19 AI, published with the DEV API." },
  { id: "support", job: "Customer support replies", cadence: "Every message", owner: "v19", href: "/founder/support",
    how: "V19 Support answers email, chat and the contact form; V19 AI can reword replies." },
  { id: "status", job: "Status checks and incidents", cadence: "Hourly", owner: "v19", how: "Status sample, automatic incidents and subscriber emails." },
  { id: "ops-watchdog", job: "Ops watchdog and weekly report", cadence: "Hourly, Mondays", owner: "v19", href: "/founder/automation", how: "Repairs stuck jobs, flags unusual activity, emails the weekly report." },
  { id: "billing-notices", job: "Billing and onboarding emails", cadence: "Daily", owner: "v19", href: "/founder/automation", how: "Trial-ending, failed-payment and onboarding emails." },
  { id: "founder-autopilot", job: "Company map upkeep", cadence: "Hourly", owner: "v19", href: "/founder/blueprint", how: "Marks steps live and notes attention from live signals." },
  { id: "hn-picks", job: "Weekday Hacker News threads worth joining", cadence: "Weekdays from 7 AM ET", owner: "v19", href: "/founder/marketing",
    how: "The marketing cron reads the free HN search API, ranks recent threads and suggests an angle. A person decides whether to comment." },
  { id: "outreach-followups", job: "Outreach follow-up emails", cadence: "Per batch (e.g. Dec 7, Dec 13)", owner: "v19_soon",
    how: "Drafts and sends can move to V19 email with your approval queue. Today Claude sends from your Gmail." },
  { id: "feature-cards", job: "New image cards from merged features", cadence: "After each merge", owner: "v19_soon",
    how: "GitHub Actions can render the card template with Playwright for free and add it to the marketing queue." },
  { id: "docs-screens", job: "Docs screenshots for merged changes", cadence: "After each merge", owner: "v19_soon",
    how: "Screenshots can be taken by a free GitHub Actions job; the written guide still needs Claude." },
  { id: "pr-loop", job: "Watching and merging green pull requests", cadence: "Continuous", owner: "v19_soon",
    how: "V19's pull request view and v19/merge-check already exist; auto-merge of V19's own green PRs is the next step." },
  { id: "directory-listings", job: "New directory listings (G2, Capterra, Slant, Indie Hackers)", cadence: "One-off", owner: "claude",
    how: "Sign-ups need a browser and judgement; there are no posting APIs." },
  { id: "page-invites", job: "LinkedIn page invites", cadence: "Monthly credits", owner: "claude", how: "LinkedIn has no API for page invites." },
  { id: "ph-replies", job: "Product Hunt launch-day replies", cadence: "Dec 9 only", owner: "claude", how: "Replies post from your own Product Hunt account." },
  { id: "reels", job: "Instagram reels with in-app music", cadence: "When new films exist", owner: "person", how: "Instagram's music library is only in the phone app." },
  { id: "releases", job: "Production releases", cadence: "Per release", owner: "person", how: "Runs in the V19 app; your approval tap stays a person's decision by design." },
  { id: "build-work", job: "Building features, design and research rounds", cadence: "Continuous", owner: "claude", how: "Deep work that needs a frontier model." },
];

export function jobsByOwner(): Record<WorkOwner, RecurringJob[]> {
  const out: Record<WorkOwner, RecurringJob[]> = { v19: [], v19_soon: [], claude: [], person: [] };
  for (const j of RECURRING_JOBS) out[j.owner].push(j);
  return out;
}
