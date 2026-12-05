/**
 * The public "Why V19?" page. Pure data.
 *
 * One claim, then the follow-up questions a buyer asks, in the order they ask them. Every answer
 * states what V19 does today, and `standing` says plainly where the answer is thin or missing.
 * Never add a certification claim, an uptime promise or a customer number V19 doesn't have.
 * Keep in sync with the internal memo "Why should we use V19?" (5 December 2026) and with the
 * code each `proof` link points to.
 */

export type WhyStanding = "holds" | "partly" | "not_yet";

export interface WhyQuestion {
  id: string;
  q: string;
  a: string;
  standing: WhyStanding;
  proof?: { label: string; href: string };
}

export interface WhyGroup {
  id: string;
  title: string;
  questions: readonly WhyQuestion[];
}

export const WHY_CLAIM = "Your tools can show the changes they approved. V19 shows the changes nobody approved.";

export const WHY_LEAD =
  "Auditors and regulators don't ask whether the changes in your pipeline were approved. They ask whether every change to production was, and whether you can prove the list is complete. Each tool you own sees only its own path. V19 joins the approval, the deploy and your cloud's own audit log, and counts every production change no approval explains.";

export const WHY_STANDING_LABEL: Record<WhyStanding, string> = {
  holds: "V19 does this today",
  partly: "Partly, today",
  not_yet: "Not yet",
};

export const WHY_GROUPS: readonly WhyGroup[] = [
  {
    id: "the-claim",
    title: "The claim",
    questions: [
      {
        id: "why-v19",
        q: "Why should we use V19?",
        a: "To prove that every production change was approved, including the ones that never went through your pipeline. Today you can prove it only for what passed through each tool. V19's regulator pack lists, for a period, every production change it recorded, every change your cloud logged that no approval explains, and who followed each one up.",
        standing: "holds",
        proof: { label: "What your auditor gets", href: "/change-safety#cs-audit" },
      },
      {
        id: "why-every-change",
        q: "Why does every change matter, not just deploys?",
        a: "Because that is where the big losses came from. A generated file at Cloudflare in 2025, a replicated policy record at Google Cloud in 2025 and a content update at CrowdStrike in 2024 all skipped the release pipeline. And an auditor who can't confirm the change list is complete can't rely on any sample taken from it.",
        standing: "holds",
        proof: { label: "What one change has cost", href: "/change-safety#cs-incidents" },
      },
      {
        id: "why-now",
        q: "Why now?",
        a: "EU financial firms have been under DORA's change-management rules since January 2025, which require the approving function to be independent of the people requesting and making the change. And AI agents now change production too. V19 puts an agent's production action through the same request, approval and record as a person's.",
        standing: "holds",
        proof: { label: "The agent gateway", href: "/docs/agent-gateway" },
      },
    ],
  },
  {
    id: "the-alternatives",
    title: "Against what you already have",
    questions: [
      {
        id: "why-not-github-servicenow",
        q: "We have GitHub environments and ServiceNow. Why not that?",
        a: "They answer \"did a reviewer approve this job?\" and \"was this ticket approved?\". Neither knows whether the approved thing is what shipped, or what changed in the cloud console at 2 a.m. V19 binds the deploy approval to the exact commit, refuses a deploy whose image isn't the one CI built, and reads the cloud's own audit log for everything else. It works alongside both: GitHub stays where your code lives, and V19 checks the Jira or ServiceNow ticket before a deploy.",
        standing: "holds",
        proof: { label: "V19 and GitHub Actions", href: "/compare/github-actions" },
      },
      {
        id: "why-not-harness-octopus",
        q: "Why not Harness or Octopus?",
        a: "Both are strong release tools, and each governs what runs through it. Neither reports on changes that went around it, because their model is that everything runs through them. V19 is the referee beside every path. Today V19 gates deploys that run in GitHub Actions; Harness and Octopus deploys can be reported to V19's change API but aren't gated by it.",
        standing: "partly",
        proof: { label: "Compare honestly", href: "/compare/harness" },
      },
      {
        id: "why-not-build",
        q: "Couldn't we build this with CloudTrail, a SIEM and a script?",
        a: "Yes, and some large banks have. It takes a team to keep the join between commit, ticket, approver and cloud event working, and that join is exactly what your auditor samples. V19 gives you that join on a free plan. If you already have one that passes audit, V19's core adds less for you.",
        standing: "holds",
      },
    ],
  },
  {
    id: "trust",
    title: "Trusting a young company",
    questions: [
      {
        id: "why-trust",
        q: "Why trust a startup with production?",
        a: "Not blindly, so V19 asks for little trust. It installs no agent in your network, deploys run in your own GitHub Actions runners with your own credentials, and you can start in watch-only mode, which changes nothing. But V19 has no SOC 2 report and no third-party penetration test yet; the Trust Center lists both as not done.",
        standing: "not_yet",
        proof: { label: "Trust Center", href: "/trust" },
      },
      {
        id: "why-go-away",
        q: "What happens if V19 goes away?",
        a: "Your deploy workflows are plain files in your repositories and run without V19 once the V19 protection rule is removed. Owners can export the workspace's records as JSON, and scheduled evidence packs are already delivered to your own storage bucket. A single-server self-hosted version exists. There is no source-code escrow yet.",
        standing: "partly",
        proof: { label: "Data handling and retention", href: "/trust" },
      },
      {
        id: "why-down",
        q: "What if V19 is down during a release?",
        a: "Today, a deploy to a GitHub environment protected by V19 waits until V19 answers; GitHub fails the job after 30 days. A repository admin can remove the protection rule to release without V19, and that release then has no V19 record. V19 makes no uptime commitment; its live status and history are public.",
        standing: "not_yet",
        proof: { label: "Status", href: "/status" },
      },
    ],
  },
  {
    id: "money-and-time",
    title: "Money and time",
    questions: [
      {
        id: "why-roi",
        q: "What's the return?",
        a: "Three lines you can check with your own figures: hours your change board spends on low-risk changes that V19 can approve by rule, hours spent assembling change evidence for audits, and outage minutes that a staged rollout stops early. V19 has no customer-measured savings to show yet; the calculator uses your numbers.",
        standing: "partly",
        proof: { label: "Estimate your saving", href: "/change-safety#estimate" },
      },
      {
        id: "why-cost",
        q: "What does it cost?",
        a: "Nothing to start, with unlimited users, projects and deployments. You prepay for AI as you use it and, from 1 July 2027, for production services above your free ones. You are never charged more than you prepaid.",
        standing: "holds",
        proof: { label: "Plans", href: "/plans" },
      },
      {
        id: "why-adopt",
        q: "How long does it take to adopt?",
        a: "Start watch-only: one CloudFormation template on AWS or one script on Google Cloud sends audit events to V19, and the Changes page shows production changes no approval explains. Then gate one service, then turn on the regulator pack for a period. These steps come from our own setup; we don't have customer timings yet.",
        standing: "partly",
        proof: { label: "Set up change watching", href: "/docs/audit-logs#changes-outside-v19" },
      },
      {
        id: "why-slow",
        q: "Won't this slow our engineers down?",
        a: "It is meant to replace a weekly change board, not add to it. Low-risk changes with full evidence can be approved by rule; risky ones go to the people you name. Research by DORA found heavyweight external change approval slows delivery with no evidence that it lowers change failure.",
        standing: "holds",
        proof: { label: "The approval workflow", href: "/docs/approval-workflow" },
      },
    ],
  },
  {
    id: "audit",
    title: "For your auditor",
    questions: [
      {
        id: "why-complete",
        q: "How do we know the change list is complete?",
        a: "Production changes come from your cloud's own audit log: AWS CloudTrail, Azure Activity Log, Google Cloud audit logs, Kubernetes audit events, LaunchDarkly and Cloudflare. Any change no V19 record explains is listed as an exception, with who acknowledged it. A daily check raises an alert when a log feed goes quiet. Completeness covers only the accounts that send their logs.",
        standing: "holds",
        proof: { label: "Changes made outside V19", href: "/docs/audit-logs#changes-outside-v19" },
      },
      {
        id: "why-trust-evidence",
        q: "Why trust evidence made by the vendor of the control?",
        a: "The pack lists the raw rows and every exception, never says a control passed, and carries a digest that changes if any row changes. It can be delivered on a schedule to your own S3, Azure Blob or Google Cloud Storage bucket. The mapping to each framework is V19's reading, for your auditor to confirm. V19 does not make you compliant.",
        standing: "holds",
        proof: { label: "Framework crosswalk", href: "/change-safety/crosswalk" },
      },
    ],
  },
];
