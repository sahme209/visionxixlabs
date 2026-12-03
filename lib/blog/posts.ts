/**
 * Blog data layer.
 *
 * Static typed post list — Vision XIX Labs ships product updates +
 * engineering essays directly from the codebase so authoring stays in
 * version control. Replace with a CMS when post volume warrants.
 */

export type BlogCategory = "Product Updates" | "Engineering" | "Industry Insights" | "Trust & Security";

export interface BlogAuthor {
  name: string;
  role: string;
  avatar?: string;
}

export interface BlogPost {
  slug: string;
  title: string;
  excerpt: string;
  /** ISO date string. */
  publishedAt: string;
  category: BlogCategory;
  author: BlogAuthor;
  /** Estimated read time in minutes. */
  readMinutes: number;
  /** Featured post pinned to the top of the index. */
  featured?: boolean;
  /** Markdown-ish content blocks. Each block is a paragraph or heading. */
  body: string[];
  /** Written before the rename to V19; the archive note shows above it. */
  archived?: boolean;
  /** Public sources for the facts in the post, listed under it. */
  sources?: { label: string; href: string }[];
  /** One follow-up page on this site, linked under the post. */
  next?: { label: string; href: string };
}

// ---------------------------------------------------------------------------
// Authors
// ---------------------------------------------------------------------------

const TEAM: Record<string, BlogAuthor> = {
  samir:   { name: "Samir Ahmed",       role: "Founder, Vision XIX Labs" },
  axiom:   { name: "Axiom Engineering", role: "Vision XIX Labs Engineering" },
};

// ---------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------

/**
 * These posts were written in May 2026, when V19 was called Axiom and had a web dashboard.
 * They are kept as an archive (archived: true); this note sits above each of them so nobody reads them as current.
 */
export const BLOG_ARCHIVE_NOTE =
  "Archived post from May 2026, when V19 was called Axiom. Some details have changed since: the web dashboard became the desktop app and web cockpit, and Windows is now in the Microsoft Store. See What's new for the current product.";

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "the-server-that-was-missed-and-the-migration-that-moved-everyone",
    title: "The server that was missed, and the migration that moved everyone",
    excerpt: "Knight Capital lost $460 million in 45 minutes after new code reached seven of eight servers. TSB moved all of its customers to a new platform at once. What each release lacked, and what to check in your own.",
    publishedAt: "2026-12-01",
    category: "Industry Insights",
    author: TEAM.samir,
    readMinutes: 5,
    body: [
      "Not every expensive change skips the pipeline. Some go through a release process that has no check for the thing that went wrong. Here are two well-documented cases, both from finance, both described in a regulator's own findings.",
      "## Knight Capital, August 2012: new code on seven of eight servers",
      "Knight Capital deployed new code to the servers that routed its stock orders. According to the SEC, a technician did not copy the new code to one of the eight servers, and nobody else reviewed the deployment. The new code reused a flag that, on the missed server, switched on old code that should no longer have run. Over 45 minutes it sent millions of orders, and Knight lost more than $460 million. The SEC found that Knight had no written procedure requiring a second person to review a deployment.",
      "**What it needed:** a check that every target actually runs the version that was released, before the change is switched on, and a second person on the release. A deploy that reports success on seven of eight servers has not succeeded.",
      "## TSB, April 2018: one migration for every customer",
      "TSB moved its customers to a new banking platform in a single migration. Many customers could not use their accounts properly for weeks. The UK regulators fined TSB £48.65 million, and TSB paid £32.7 million in redress to customers. The regulators' findings centre on how the change was governed and how the risk of the new platform was managed.",
      "**What it needed:** a staged migration with a real way back. Move a small group first, check that they can bank normally, then widen. Keep the old path ready until the new one has proved itself on real customers.",
      "## What to check in your own releases",
      "Does a release confirm what version every target is running, or only that the deploy command finished? Does any production change need a second person, and is that recorded? Do big changes, including data migrations, reach a small group first? Is there a tested way back, and who decides to use it?",
      "V19 can block a production deploy until checks you choose report back (for example a health check or the build digest), can require two approvals, sends every governed change to a small first group (in production, 10% or less by default) and halts and rolls back when the health check fails. It does this for the changes that go through it. Changes made elsewhere show up only when their audit logs reach V19.",
    ],
    sources: [
      { label: "SEC press release 2013-222 (Knight Capital)", href: "https://www.sec.gov/news/press-release/2013-222" },
      { label: "FCA, TSB fined £48.65m", href: "https://www.fca.org.uk/news/press-releases/tsb-fined-48m-operational-resilience-failings" },
    ],
    next: { label: "Estimate what change outages cost your company", href: "/change-safety#estimate" },
  },
  {
    slug: "three-outages-that-skipped-the-pipeline",
    title: "Three outages that skipped the pipeline",
    excerpt: "CrowdStrike, Google Cloud and Cloudflare each had careful code release processes. The changes that took them down were content, policy data and a database permission. Here is what each change needed and did not get.",
    publishedAt: "2026-12-01",
    category: "Industry Insights",
    author: TEAM.samir,
    readMinutes: 6,
    featured: true,
    body: [
      "The most expensive outages of the last two years did not come from a bad code deploy. The companies involved roll code out carefully. What broke them was a change that travelled on a different, faster path: a content file, a row of policy data, a database permission. This post looks at each one using the companies' own reports, and at the controls that would have applied if those changes had gone through the same path as code.",
      "## CrowdStrike, July 2024: a content update sent everywhere at once",
      "CrowdStrike pushed a content update for its Falcon sensor to Windows machines. Content updates did not go through the staged rollout the sensor code itself used, so it reached customer machines everywhere at the same time, and those machines crashed. Parametrix estimated the losses for Fortune 500 companies, excluding Microsoft, at about $5.4 billion.",
      "**What it needed:** the same staged rollout as code. Send the change to a small first group, wait, check health, then widen. A first stage of a few percent of machines would have shown the crash on a small group instead of all of them.",
      "## Google Cloud, June 2025: policy data replicated in seconds",
      "Google added a new code path to Service Control, the system that checks API requests, in May 2025. The binary went through Google's region-by-region rollout, but the new path never ran during that rollout, because only a particular policy change would trigger it. On 12 June a policy change with unintended blank fields was written to the policy tables and, in Google's words, replicated globally within seconds. The new path hit a null pointer and the binaries went into a crash loop. Google's report says the change was not feature-flag protected, and lists making every change to critical binaries flag-protected and off by default as a fix. API requests across many Google Cloud products failed for hours.",
      "**What it needed:** two things. Data that changes production behaviour should roll out in stages like code, not replicate everywhere at once. And new behaviour should ship switched off behind a flag, so the first real trigger reaches one region, not all of them.",
      "## Cloudflare, November 2025: a permission change that doubled a file",
      "Cloudflare changed permissions on a database system. That made a query return duplicate rows, which doubled the size of a generated feature file used by its bot management system. The file was published to the whole network, and the proxy software, which had a size limit for that file, failed. Cloudflare's post-mortem describes about six hours of impact.",
      "**What it needed:** a check on the generated file before it shipped (a size and shape contract would have rejected a file twice the expected size), and a staged publish so a bad file reaches part of the network first.",
      "## The pattern",
      "In all three, the code release process worked as designed. The change that caused the outage was not code, so it did not go through that process. It moved faster than code and reached everything at once.",
      "That is the gap V19 is built for. Any production change can go through one path: code, configuration and content files, feature flags, database changes, access changes, and changes made by AI agents. Each one gets a staged first group (in production, 10% or less by default, with a 15-minute wait), a health check before it widens, an automatic halt and rollback when the check fails, and a recorded approval. Generated files can be checked against a contract before they ship.",
      "To be direct about the limit: V19 governs the changes it is told about. It sees a change made somewhere else only when that system's audit log is delivered to it. When it does, it flags the change as one that skipped the path, so you can find these routes before one of them causes an outage.",
      "## Where to start",
      "Start by watching. Send your cloud audit logs to V19 and look at the production changes that did not come through any pipeline. Most teams find more than they expect. Then put the riskiest of those routes through staged rollout, one at a time.",
    ],
    sources: [
      { label: "Parametrix estimate via Axios, July 2024", href: "https://www.axios.com/2024/07/24/fortune-500-crowdstrike-outage-impact" },
      { label: "Google Cloud incident report, 12 June 2025", href: "https://status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW" },
      { label: "Cloudflare, 18 November 2025 outage", href: "https://blog.cloudflare.com/18-november-2025-outage/" },
    ],
    next: { label: "Estimate what change outages cost your company", href: "/change-safety#estimate" },
  },
  {
    slug: "introducing-axiom-agent",
    title: "Introducing Axiom Agent — an autonomous operations system for every cloud",
    excerpt: "We're shipping the first AGI-oriented cloud operations OS. AWS, Azure, GCP, GitHub, security, simulation, governance — one control plane, one desktop app, one honest source of truth.",
    publishedAt: "2026-05-15",
    category: "Product Updates",
    author: TEAM.samir,
    readMinutes: 6,
    archived: true,
    body: [
      "## Why we built Axiom",
      "Cloud operations is fragmented. AWS for the cloud. Datadog for monitoring. PagerDuty for incidents. GitHub Actions for releases. Linear or Jira for tracking what to do next. Slack threads for approvals. Every team builds the same wiring from scratch and every team gets it wrong in the same places — drift, missing rollback, no audit, no real governance.",
      "Axiom Agent is the operating system underneath all of that. One typed control plane reads from every provider, every signal — security, releases, validation, compliance — and projects a single, honest state into one dashboard. Every action moves through the same governed flow: observe → reason → simulate → policy check → approval → preflight → execute → verify → audit.",
      "## What ships today",
      "**Control plane:** `/api/control-plane/state` aggregates multi-cloud overview, security posture, release readiness, validation matrix, remediation candidates, orchestration, approvals, and memory feedback into one typed envelope. Every value carries source mode (live / preview / planned / blocked) and confidence.",
      "**Remediation pipeline:** every security finding becomes a typed remediation candidate paired with Terraform preview, CLI preview, rollback plan, verification checklist, and an execution-readiness decision. No fake fixes. No silent applies.",
      "**Simulation:** every candidate runs through a digital twin before any approval can land. Before/after diff with redaction. Blast radius (3-hop BFS over dependencies). Risk delta, blockers, rollback feasibility, verification readiness.",
      "**Orchestration + approvals:** typed state machine over 19 stages. Hard ordering rules. Approval policy with 10 strict rules → role + quorum + TTL. Execution locks + idempotency. The Terraform plan/apply boundary is its own typed decision per provider.",
      "**Desktop workstation:** Tauri 2 + React, signed + notarized on macOS, GPG-signed on every platform. Projects the same control plane locally. Local apply remains intentionally blocked until governance + signed binaries + audit pipeline are all green.",
      "## Honest about what isn't ready",
      "Live cloud apply is intentionally disabled. Live Azure + GCP credential validation is preview-mode until @azure/identity and google-auth-library are wired. Windows binaries are unsigned (no free path bypasses SmartScreen). Cost telemetry is partial. Reliability scoring is a placeholder until backup + replica + multi-region signals are integrated. The Trust Center says all of that in plain English — every value is labelled with its real source mode.",
      "## Try it",
      "Open https://visionxixlabs.com/dashboard for the web app. Or download the desktop app at https://visionxixlabs.com/download — macOS Apple Silicon + Intel ship signed and notarized, Windows ships unsigned with a one-time SmartScreen prompt, Linux ships GPG-signed across AppImage, .deb, and .rpm.",
    ],
  },

  {
    slug: "the-agi-operations-loop",
    title: "The AGI operations loop — observe, reason, plan, approve, verify, remember",
    excerpt: "Most 'AI for ops' products are chatbots that hallucinate Terraform. Axiom is structurally different. Here's the typed reasoning + safety contract the operations brain runs under.",
    publishedAt: "2026-05-14",
    category: "Engineering",
    author: TEAM.axiom,
    readMinutes: 8,
    archived: true,
    body: [
      "## What the loop actually does",
      "Every iteration of Axiom's autonomous loop has the same shape: observe the platform state, identify gaps + risks, classify impact, pick the highest-leverage safe action, check policy + security boundaries, dispatch to a typed runner, validate the output, write a trace + audit + memory event, then continue. The dispatch step is intentionally paused — the brain never runs a destructive action without explicit operator approval.",
      "## Hard safety contract",
      "The loop refuses to escalate. No destructive autonomy. No secret exposure. No silent execution. No fake live state. Every audit event records the policy decision and the readiness factors that allowed the step. Preview-mode sources are physically prevented from reaching execution-only stages.",
      "## Composition over chat",
      "The brain doesn't generate Terraform from a prompt. It composes typed signals — capability coverage map, validation report, command center state, security reasoning, release readiness, planning candidates — into a structured BrainOperationsResult with explicit evidence references. No hidden chain-of-thought; every conclusion pins to a source id.",
      "## What this unlocks",
      "Trustable automation. The operator can ask 'why' and get a citation, not a hallucination. The auditor can replay every decision against the same typed inputs. The brain knows what it can and cannot do — the capability coverage map is the single source of truth for which actions are live, preview, or planned across every provider.",
    ],
  },

  {
    slug: "closed-loop-remediation",
    title: "Closed-loop remediation — Terraform, rollback, verification, approval, audit",
    excerpt: "Most security scanners surface findings and leave the rest to humans. Axiom converts every finding into a typed governed remediation candidate with a real Terraform preview, rollback plan, and verification checklist.",
    publishedAt: "2026-05-13",
    category: "Engineering",
    author: TEAM.axiom,
    readMinutes: 7,
    archived: true,
    body: [
      "## Findings aren't fixes",
      "A scanner that says 'your S3 bucket is public' is half the job. The other half is: what's the safe fix? Can it be rolled back? How will we verify it? Who has to approve it? What audit record gets written?",
      "## The full bundle",
      "Every Axiom remediation candidate ships with: a Terraform preview that you can review locally, a CLI preview (aws/az/gcloud/gh) with dry-run availability and required permissions, a rollback plan with complexity classification + data-loss/downtime risk, a verification checklist with concrete expected-state lines, and an execution-readiness decision that maps to the orchestration state machine.",
      "## Honest manual-review fallback",
      "When the generator can't safely express a remediation as Terraform — e.g. a remediation requires customer-specific CIDR ranges, or a key rotation that touches dependent systems — the bundle is honestly labelled `manualReviewRequired: true` rather than fabricating fake HCL. No fake fixes.",
      "## Built on the digital twin",
      "Every candidate runs through the simulation center before approval can advance the orchestration. The twin computes blast radius (3-hop BFS over recorded dependencies), risk delta, and field-level diff with forbidden-key redaction. The simulation result is the evidence the approver sees.",
    ],
  },

  {
    slug: "shipping-the-desktop-app",
    title: "Shipping the desktop app — Tauri 2, signed + notarized on macOS, GPG everywhere else",
    excerpt: "Notes from building a signed cross-platform desktop release pipeline that publishes from CI without leaking secrets and without lying about what's actually signed.",
    publishedAt: "2026-05-15",
    category: "Engineering",
    author: TEAM.axiom,
    readMinutes: 5,
    archived: true,
    body: [
      "## What it took",
      "Apple Developer ID Application certificate + app-specific password for notarytool, configured as 6 GitHub repository secrets. macOS DMGs now ship signed + notarized — double-click installs cleanly with no Gatekeeper prompt.",
      "## What we couldn't do for free",
      "Windows EV code signing costs $300–700/yr. We're shipping unsigned Windows binaries today — SmartScreen shows a one-time 'More info → Run anyway' prompt. The workflow is pre-wired to flip to signed automatically when an EV cert is configured.",
      "## What was free",
      "GPG signing. Every binary in every release ships with a detached `.asc` signature alongside it. Users who want strict origin verification can `gpg --import` the public key (published at the public release repo) and `gpg --verify <file>.asc <file>`.",
      "## Honest distribution",
      "We split into two repos — `visionxixlabs` (private, all code) and `axiom-releases` (public, only binaries). CI in the private repo builds, signs (where certs are configured), and pushes artefacts to the public repo via a cross-repo PAT. The `/download` page reads the public release manifest live; no rebuilds when a new release lands.",
      "## What's labelled honestly",
      "Every download tile on the website carries its real install friction note. macOS: 'Signed + notarized — double-click to install'. Windows: 'Unsigned — SmartScreen → More info → Run anyway'. Linux: 'GPG-signed; chmod +x for AppImage'. No platform claims signed when it isn't.",
    ],
  },

  {
    slug: "approval-policy-design",
    title: "Designing an approval operating system — 10 strict rules, 6 approver roles, TTL by risk",
    excerpt: "If automation can't be trusted to wait for approval, it can't be trusted in production. Here's the typed policy engine that gates every Axiom remediation.",
    publishedAt: "2026-05-12",
    category: "Trust & Security",
    author: TEAM.axiom,
    readMinutes: 6,
    archived: true,
    body: [
      "## The 10 rules",
      "1. High-risk changes require approval. 2. Production-impacting changes require approval. 3. IAM/security changes require approval. 4. Public-exposure changes require approval. 5. Cost-impacting changes may require finance approval. 6. ReleaseOps production changes require approval. 7. Desktop local execution requires approval. 8. Unknown impact requires manual review. 9. Preview-mode operations cannot be approved for live execution. 10. Rejected approvals cannot be reused.",
      "## Six approver roles",
      "Operator, Approver, Security Reviewer, Finance Reviewer, Production Owner, Two-Approver Quorum. The policy engine maps every change automatically — security_hardening always pulls in Security Reviewer; cost_optimization above low-risk pulls in Finance Reviewer; production touches pull in Production Owner.",
      "## TTL by risk",
      "Critical = 12h. High = 24h. Medium = 48h. Low = 72h. Expired approvals cannot be decided — only superseded by a fresh request. This is the simplest typed defence against stale approvals being silently re-used.",
      "## What it isn't",
      "A workflow tool. The approval engine doesn't try to be Linear or Jira. It's the structured decision record that gates the orchestration state machine — approve, reject, expire, supersede. The UI surfaces are deliberately minimal so the policy stays auditable.",
    ],
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function getAllPosts(): BlogPost[] {
  return [...BLOG_POSTS].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

export function getPostBySlug(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((p) => p.slug === slug);
}

export function getPostsByCategory(category: BlogCategory): BlogPost[] {
  return getAllPosts().filter((p) => p.category === category);
}

export function listCategories(): BlogCategory[] {
  return ["Product Updates", "Engineering", "Industry Insights", "Trust & Security"];
}
