/**
 * What the marketing autopilot talks about (pure). Every topic is built from V19's own records:
 * the reviewed image cards, the public changelog, the published films and a set of reviewed
 * article outlines. Drafts may only use the facts listed here, so nothing is invented.
 */
import type { ChangelogEntry } from "@/lib/marketing/changelog";

export type TopicKind = "card" | "feature" | "film" | "article";

export interface ArticleOutline {
  title: string;
  tags: readonly string[];
  intro: string;
  sections: ReadonlyArray<{ heading: string; body: string }>;
}

export interface Topic {
  id: string;
  kind: TopicKind;
  headline: string;
  points: readonly string[];
  /** Page on visionxixlabs.com the post links to. */
  link: string;
  /** Public JPEG of a product screen with sample data. */
  imageUrl?: string;
  videoUrl?: string;
  article?: ArticleOutline;
}

const SITE = "https://visionxixlabs.com";
/** Cards are served from the public repository so a post never depends on a website deploy. */
export const CARD_BASE = "https://raw.githubusercontent.com/sahme209/visionxixlabs/main/public/marketing/cards";
const card = (n: string) => `${CARD_BASE}/v19-card-${n}.jpg`;

export const CARD_TOPICS: readonly Topic[] = [
  { id: "card-01", kind: "card", headline: "See every production change in one place", link: `${SITE}/why`, imageUrl: card("01"),
    points: ["Every release, approval and rollback is recorded with who did it.", "Approvals, freezes and rollbacks work the same for people and AI agents."] },
  { id: "card-02", kind: "card", headline: "Your own approval is refused", link: `${SITE}/why`, imageUrl: card("02"),
    points: ["Production waits for a second, different person.", "V19 records who asked, who approved and what ran."] },
  { id: "card-03", kind: "card", headline: "A bad release comes back on its own", link: `${SITE}/docs/rollback`, imageUrl: card("03"),
    points: ["When a release fails its health check in production, V19 restores the last good version.", "Every step is written to the audit log."] },
  { id: "card-04", kind: "card", headline: "Quarter-end freeze, enforced", link: `${SITE}/docs/releaseops`, imageUrl: card("04"),
    points: ["Production refuses new releases until the release manager lifts the freeze.", "The refusal and the lift are both recorded."] },
  { id: "card-05", kind: "card", headline: "Let AI agents build freely in dev. Ship governed.", link: `${SITE}/docs/agent-gateway`, imageUrl: card("05"),
    points: ["Coding agents work on their own branches.", "Anything that reaches staging or production still needs people."] },
  { id: "card-06", kind: "card", headline: "Just-in-time access with signed reviews", link: `${SITE}/why`, imageUrl: card("06"),
    points: ["Request elevated access for a set time and get it approved.", "Review who had what access, all in one place."] },
];

export const FILM_TOPICS: readonly Topic[] = [
  { id: "film-launch", kind: "film", headline: "V19 in two minutes", link: `${SITE}/why`, videoUrl: "https://youtu.be/1fyFva4e7cY",
    points: ["How V19 keeps every production change approved, recorded and reversible."] },
  { id: "film-two-person", kind: "film", headline: "Two-person approval, shown live", link: `${SITE}/why`, videoUrl: "https://youtube.com/shorts/t_luSKx6Djs",
    points: ["An engineer tries to approve their own release and V19 refuses it."] },
  { id: "film-rollback", kind: "film", headline: "A bad release, rolled back on its own", link: `${SITE}/docs/rollback`, videoUrl: "https://youtube.com/shorts/7Zj_SbOY61c",
    points: ["A failing health check brings back the last good version."] },
  { id: "film-freeze", kind: "film", headline: "A change freeze that holds", link: `${SITE}/docs/releaseops`, videoUrl: "https://youtube.com/shorts/1OG7_aoxPIY",
    points: ["Production refuses releases until the freeze is lifted."] },
];

/**
 * Reviewed article outlines for DEV. Mostly teaching, with a short honest V19 section at the end.
 * The template writer publishes these as written; V19 AI may reword them within the same facts.
 */
export const ARTICLE_TOPICS: readonly Topic[] = [
  article("article-two-person", "Two-person approval: the five ways teams accidentally bypass it", ["devops", "security", "cicd", "productivity"],
    "Most teams say production changes need a second person. In practice the rule leaks in a handful of predictable places.",
    [
      ["The approver is the author", "If the tool only checks that someone approved, the person who opened the change can often approve it from a second account or a shared admin login. The check that matters is that the approver is a different person from the requester."],
      ["Approval of one thing, deployment of another", "An approval given on Monday for a pull request is not an approval of the build that ships on Thursday. Bind the approval to the exact artifact or commit that is deployed."],
      ["Emergency paths with no follow-up", "Break-glass access is necessary, but every use should be flagged and reviewed afterwards by someone else."],
      ["Automation that approves for people", "Bots and AI agents that can merge or deploy need the same rule as people: they can propose, a person approves."],
      ["Records nobody can find", "If the evidence of who approved what lives in five tools, an auditor will ask for it in a spreadsheet. Keep one record per change."],
    ],
    "V19 enforces these for production: your own approval is refused, approvals are tied to the exact release, and every step is recorded. It is free to start at visionxixlabs.com."),
  article("article-freezes", "Change freezes that actually hold", ["devops", "sre", "cicd", "release"],
    "A change freeze announced in a chat channel is a request, not a control. Here is what makes one hold.",
    [
      ["Enforce it where deployments happen", "The pipeline or deployment tool should refuse the release, not a person reading a calendar."],
      ["Name who can lift it", "A freeze needs an owner. Only that role can lift it, and lifting it is recorded."],
      ["Cover every path", "Manual deploys, hotfix pipelines and scripts with production credentials are the usual side doors."],
      ["Schedule the predictable ones", "Quarter-end and holiday freezes are known months ahead. Put them in as scheduled freezes."],
    ],
    "In V19, a frozen environment refuses new releases until the freeze is lifted, and both the refusal and the lift land in the audit log."),
  article("article-rollback", "Rolling back on health checks without waking anyone up", ["devops", "sre", "kubernetes", "monitoring"],
    "The fastest rollback is the one nobody has to decide on at 3 AM.",
    [
      ["Decide the signal before the release", "Pick the health check and the threshold up front, such as error rate in the first minutes after a release."],
      ["Keep the last good version ready", "Rollback should restore a known build, not rebuild from source under pressure."],
      ["Record every step", "Write down what failed, what was restored and when, so the follow-up review starts from facts."],
      ["Test the rollback path", "A rollback that has never run is a hope. Rehearse it in staging."],
    ],
    "V19 restores the last good version when a production health check fails and records each step."),
  article("article-ai-agents", "AI coding agents in your CI/CD: where to draw the line", ["ai", "devops", "security", "cicd"],
    "AI agents can now open pull requests, run commands and ask to deploy. The question is not whether to use them but where a person must still decide.",
    [
      ["Let them build freely in development", "Branches, sandboxes and dev environments are where agents are most useful and least risky."],
      ["Gate the paths to production", "Staging and production changes should need a person's approval, the same as for a human engineer."],
      ["Give short-lived credentials", "An approved action should get a credential that expires, not a stored long-lived key."],
      ["Record what the agent did", "Keep the request, the approval and the result together so a reviewer can follow it."],
    ],
    "V19's Agent Build mode lets agents work on their own branches while anything reaching staging or production needs people."),
  article("article-audit-evidence", "Audit evidence for releases without the spreadsheet", ["devops", "compliance", "security", "productivity"],
    "When an auditor asks who approved a production change, the answer should take seconds.",
    [
      ["One record per change", "Request, approval, the exact build, the deployment and any rollback belong in one record."],
      ["Capture it as it happens", "Evidence assembled after the fact is slow and easy to dispute."],
      ["Make records tamper-evident", "Signed or sealed logs show that nothing was edited later."],
      ["Export in the auditor's format", "A clean export beats screenshots."],
    ],
    "V19 records every production change as it happens and can export the record. It does not claim any certification."),
  article("article-drift", "Configuration drift: the change nobody approved", ["devops", "infrastructure", "sre", "security"],
    "Drift is any difference between what was approved and what is actually running.",
    [
      ["Know what was approved", "You cannot detect drift without a record of the approved state."],
      ["Compare on a schedule", "Check production against the approved state regularly, not only during incidents."],
      ["Treat drift as a change", "An unexplained difference should open a review, the same as a request would."],
      ["Close the side doors", "Most drift comes from console edits and scripts with standing credentials."],
    ],
    "V19 compares what runs in production with what was approved and flags changes nobody approved."),
];

function article(id: string, title: string, tags: string[], intro: string, sections: Array<[string, string]>, v19: string): Topic {
  return {
    id, kind: "article", headline: title, link: `${SITE}/why`, points: sections.map(([h]) => h),
    article: { title, tags, intro, sections: [...sections.map(([heading, body]) => ({ heading, body })), { heading: "Where V19 fits", body: v19 }] },
  };
}

/** Curated changelog entries become feature topics, newest first. */
export function featureTopics(entries: readonly ChangelogEntry[]): Topic[] {
  return entries.map((e) => ({
    id: `feature-${e.date}-${slug(e.title)}`, kind: "feature" as const, headline: e.title, link: `${SITE}${e.href}`,
    points: [e.summary, ...e.items.slice(0, 2)],
  }));
}

function slug(s: string): string { return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40); }

/** Everything a draft may say about a topic, as one string for the number check. */
export function topicFacts(t: Topic): string {
  const a = t.article ? [t.article.title, t.article.intro, ...t.article.sections.flatMap((s) => [s.heading, s.body])] : [];
  return [t.headline, ...t.points, t.link, ...a].join("\n");
}

/**
 * Short posts rotate cards, then features, with a film every fourth time. Articles rotate on their
 * own. Unused topics come first; when all have been used, the least recently used comes back.
 */
export function pickTopic(pool: readonly Topic[], used: readonly string[]): Topic | null {
  if (pool.length === 0) return null;
  const fresh = pool.find((t) => !used.includes(t.id));
  if (fresh) return fresh;
  for (const id of used) { const t = pool.find((x) => x.id === id); if (t) return t; }
  return pool[0];
}

export function shortPostPool(features: readonly Topic[], slotNumber: number): readonly Topic[] {
  return slotNumber % 4 === 3 ? [...FILM_TOPICS, ...CARD_TOPICS, ...features] : [...CARD_TOPICS, ...features, ...FILM_TOPICS];
}
