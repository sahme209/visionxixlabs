"use client";

/**
 * /capabilities — inventory of the AI agent kernels Axiom ships.
 *
 * Each card maps to a real pure-function kernel in lib/agents/*. The
 * "evidence" link points to the cockpit module that surfaces the
 * kernel's output. Human approval is required before any action runs.
 *
 * If a kernel here is not actually shipped in lib/agents/*, the
 * entry doesn't belong on this page. Marketing follows the build,
 * not the other way around.
 */

import { motion } from "framer-motion";
import Link from "next/link";
import { PageHero } from "@/components/marketing/PageHero";
import { CapabilityScreens } from "@/components/marketing/ProductBento";
import { useMemo, useState } from "react";

interface Capability {
  /** Display name of the agent kernel. */
  name: string;
  /** Role in the council. */
  role: "perception" | "reasoning" | "planning" | "safety" | "verification" | "memory";
  /** Closed-union: which module on the bus implements it. */
  kernel: string;
  /** What it proves — short, sales-honest. */
  proves: string;
  /** Optional cockpit deep link where its output is surfaced. */
  evidence?: { href: string; label: string };
  /** True when shipped in the most recent batch — surfaces a "new" pill. */
  isNew?: boolean;
}

const CAPABILITIES: readonly Capability[] = [
  // perception
  { name: "Detector",            role: "perception",   kernel: "lib/agents/detectorSignalEmitter",       proves: "Watches your monitoring data and flags anything worth a look.",                                 evidence: { href: "/download",       label: "agent bus" } },
  { name: "Reasoner",            role: "reasoning",    kernel: "lib/agents/reasonerHypothesisWeaver",    proves: "Connects related signals into one likely explanation, with a confidence score.",                  evidence: { href: "/download",       label: "agent bus" } },
  { name: "Simulator",           role: "reasoning",    kernel: "lib/agents/simulatorSandboxSpec",        proves: "Checks a proposed change against its inputs before anyone is asked to approve it. It is a preview, not a production rehearsal." },

  // planning
  { name: "Spec Writer",         role: "planning",     kernel: "lib/agents/specWriter",                  proves: "Turns a problem statement into a short spec: goals, non-goals, risks, how to verify and how to roll back." },
  { name: "Test Coverage Proposer", role: "planning",  kernel: "lib/agents/testCoverageProposer",        proves: "Reads a diff and suggests the tests it needs, from must-have to nice-to-have, with a reason for each." },
  { name: "Refactor Sequencer",  role: "planning",     kernel: "lib/agents/refactorSequencer",           proves: "Orders a multi-step refactor and marks each step as safe, needing a test, needing review or blocked, with a way back." },
  { name: "Migration Coordinator", role: "planning",   kernel: "lib/agents/migrationCoordinator",        proves: "Builds a step-by-step migration plan with a compatibility window, checks and a rollback for each stage." },
  { name: "GitHub Pipeline Repairer", role: "planning", kernel: "lib/agents/githubPipelineRepairer",     proves: "Works out why a GitHub Actions run failed and proposes a pull request to fix it.", isNew: true },
  { name: "Release Notes Drafter", role: "planning", kernel: "lib/agents/githubReleaseNotesDrafter",     proves: "Drafts release notes from the commits between two tags and suggests the next version number.",      isNew: true },
  { name: "Incident Timeline Weaver", role: "planning", kernel: "lib/agents/incidentTimelineWeaver",     proves: "Puts incident events in order and shows time to detect, mitigate and resolve.",          isNew: true },
  { name: "Postmortem Drafter",  role: "planning",     kernel: "lib/agents/postmortemDrafter",           proves: "Drafts a postmortem from the timeline and action items, but only after the incident is over.", isNew: true },
  { name: "Marketing Content Drafter", role: "planning", kernel: "lib/agents/marketingContentDrafter",   proves: "Drafts multi-channel social posts with closed-union risk tier. Customer mention auto-tiers high; incident → critical." },
  { name: "Social Post Scheduler", role: "planning",   kernel: "lib/agents/socialPostScheduler",         proves: "Sequences approved drafts under per-channel caps, blackout windows, dedup. Refuses critical+dual-approval on a single track." },
  { name: "Database Schema Reviewer", role: "planning", kernel: "lib/agents/databaseSchemaReviewer",     proves: "Reviews tables, columns, indexes and foreign keys, and points out missing keys, duplicate indexes and naming drift.", isNew: true },
  { name: "Slow Query Proposer",   role: "planning",   kernel: "lib/agents/slowQueryProposer",           proves: "Reads slow queries and the schema, then suggests an index, a query rewrite, partitioning, or no change.",                isNew: true },
  { name: "Idle Cloud Resource Detector", role: "planning", kernel: "lib/agents/idleCloudResourceDetector", proves: "Finds idle EBS / EIP / Lambda / Snapshot / RDS / ELB / empty S3. Production-tag refuses auto-delete; surfaces $/mo savings.",       isNew: true },
  { name: "Alert Noise Reducer",   role: "planning",   kernel: "lib/agents/alertNoiseReducer",           proves: "Looks at how often alerts fire and get acknowledged, and suggests how to cut the noise.",  isNew: true },
  { name: "HR Onboarding Planner", role: "planning",   kernel: "lib/agents/hrOnboardingPlanner",         proves: "Builds a 4-phase onboarding plan (pre-start / day-one / week-one / month-one). Refuses interns with elevated access.",                isNew: true },
  { name: "Sales Lead Enricher",   role: "planning",   kernel: "lib/agents/salesLeadEnricher",           proves: "Classifies an inbound lead — segment (enterprise / mid-market / startup / personal / education), ICP fit score, suggested plan + next action." },
  { name: "Workflow Orchestrator", role: "planning",   kernel: "lib/agents/agentWorkflowOrchestrator",   proves: "Runs checks in order and stops the rest if a safety check says no.", isNew: true },
  { name: "Meta-Reasoner",         role: "planning",   kernel: "lib/agents/metaReasonerKernel",          proves: "The agent that picks agents. Ranks the kernel catalog against an operator problem with closed-union pick / ambiguous / no_kernel verdict.",   isNew: true },
  { name: "Multi-Agent Debate",    role: "planning",   kernel: "lib/agents/multiAgentDebate",            proves: "N kernels propose, council reconciles, dissent surfaced explicitly. Safety-tier reject is a hard veto." },
  { name: "Intent Parser",         role: "reasoning",  kernel: "lib/agents/intentParser",                proves: "Turns a plain-English request into a precise action, and marks whether it is destructive.",                                  isNew: true },
  { name: "Anomaly Detector",      role: "perception", kernel: "lib/agents/anomalyDetector",             proves: "Spots spikes, dips, drift and missing data in a metric while keeping false alarms low.",                                        isNew: true },
  { name: "Change Risk Assessor",  role: "safety",     kernel: "lib/agents/changeRiskAssessor",          proves: "Scores how much of your system a change could affect. High-reach changes need more approvers.",                                  isNew: true },
  { name: "Secrets Hygiene",       role: "safety",     kernel: "lib/agents/secretsHygieneScanner",       proves: "Scans files and diffs for leaked keys and tokens, and never repeats the secret back.",        isNew: true },
  { name: "Compliance Mapper",     role: "verification", kernel: "lib/agents/complianceControlMapper",   proves: "Maps your audit events to control evidence and shows the gaps. It helps your assessment; it is not a certification.",                                  isNew: true },

  // safety
  { name: "Policy Gate",         role: "safety",       kernel: "lib/agents/policyGateEvaluator",         proves: "Checks a request against your workspace rules and answers pass, fail or unknown. It never approves on its own.",         evidence: { href: "/dashboard/charter",  label: "autonomy charter" } },
  { name: "Boundary Gate",       role: "safety",       kernel: "lib/agents/boundaryGateCatalog",         proves: "Rates how far each proposed change could reach, from low to critical.",                          evidence: { href: "/dashboard/automation-boundaries", label: "boundary catalog" } },
  { name: "Council",             role: "safety",       kernel: "lib/agents/council",                     proves: "Combines the planning and safety checks into one recommendation. A safety objection always wins.",                                 evidence: { href: "/download",       label: "agent bus" } },
  { name: "Approver",            role: "safety",       kernel: "lib/agents/approverPacketAssembler",     proves: "Gathers everything a reviewer needs to decide. Approving does not run the change by itself.",               evidence: { href: "/dashboard/approvals",       label: "approvals" } },

  // verification
  { name: "Verifier",            role: "verification", kernel: "lib/agents/verifierPostExecChecker",     proves: "Records whether the checks you set up passed after a change.",                                  evidence: { href: "/dashboard/audit",           label: "audit log" } },
  { name: "Auditor",             role: "verification", kernel: "lib/agents/auditorRationaleWriter",      proves: "Records why a decision was made, so it can be reviewed later.",                    evidence: { href: "/dashboard/audit",           label: "audit log" } },
  { name: "Improver",            role: "verification", kernel: "lib/agents/improverProposalSynthesizer", proves: "Suggests better plans based on what happened last time.",     evidence: { href: "/dashboard/agent-proposals", label: "method proposals" } },
  { name: "Confidence Calibrator", role: "verification", kernel: "lib/agents/confidenceCalibrator",      proves: "Tracks how often suggestions were approved, rejected or rolled back, and recommends trusting a check more or less.", isNew: true },

  // memory
  { name: "Activity Aggregator", role: "memory",       kernel: "lib/agents/agentActivityAggregator",     proves: "Shows what each check did in one timeline.",                                  evidence: { href: "/dashboard/agent-activity",  label: "agent activity" } },
  { name: "Memory Consolidator", role: "memory",       kernel: "lib/agents/agentMemoryConsolidator",     proves: "Keeps a tidy history of what V19 has observed, and drops old, irrelevant records.", isNew: true },
];

const ROLE_FILTERS: ReadonlyArray<{ id: Capability["role"] | "all"; label: string }> = [
  { id: "all",          label: "All release controls" },
  { id: "perception",   label: "Perception" },
  { id: "reasoning",    label: "Reasoning" },
  { id: "planning",     label: "Planning" },
  { id: "safety",       label: "Safety" },
  { id: "verification", label: "Verification" },
  { id: "memory",       label: "Memory" },
];

// This is a deployment-governance product page, not an internal module index.
// Keep the public inventory limited to the logic that can participate in a
// governed release journey. Other kernels can remain internal until they have
// a truthful product surface and an end-to-end customer workflow.
const RELEASE_KERNELS = new Set<string>([
  "lib/agents/detectorSignalEmitter",
  "lib/agents/reasonerHypothesisWeaver",
  "lib/agents/simulatorSandboxSpec",
  "lib/agents/specWriter",
  "lib/agents/testCoverageProposer",
  "lib/agents/refactorSequencer",
  "lib/agents/migrationCoordinator",
  "lib/agents/githubPipelineRepairer",
  "lib/agents/githubReleaseNotesDrafter",
  "lib/agents/incidentTimelineWeaver",
  "lib/agents/postmortemDrafter",
  "lib/agents/databaseSchemaReviewer",
  "lib/agents/slowQueryProposer",
  "lib/agents/alertNoiseReducer",
  "lib/agents/agentWorkflowOrchestrator",
  "lib/agents/intentParser",
  "lib/agents/anomalyDetector",
  "lib/agents/changeRiskAssessor",
  "lib/agents/secretsHygieneScanner",
  "lib/agents/complianceControlMapper",
  "lib/agents/policyGateEvaluator",
  "lib/agents/boundaryGateCatalog",
  "lib/agents/council",
  "lib/agents/approverPacketAssembler",
  "lib/agents/verifierPostExecChecker",
  "lib/agents/auditorRationaleWriter",
  "lib/agents/improverProposalSynthesizer",
  "lib/agents/confidenceCalibrator",
  "lib/agents/agentActivityAggregator",
  "lib/agents/agentMemoryConsolidator",
]);

const RELEASE_CAPABILITIES = CAPABILITIES.filter((capability) => RELEASE_KERNELS.has(capability.kernel));

const ROLE_TONE: Record<Capability["role"], string> = {
  perception:   "text-zinc-300 bg-white/[0.035] border-white/10",
  reasoning:    "text-zinc-300 bg-white/[0.035] border-white/10",
  planning:     "text-zinc-300 bg-white/[0.035] border-white/10",
  safety:       "text-zinc-300 bg-white/[0.035] border-white/10",
  verification: "text-zinc-300 bg-white/[0.035] border-white/10",
  memory:        "text-zinc-300 bg-white/[0.035] border-white/10",
};

const PLAYBOOK_RESPONSIBILITIES = [
  ["01", "Understand the change", "Bring typed request, repository, environment, and signal context into a record people can review."],
  ["02", "Prepare the playbook", "Keep intended steps, checks, recovery context, and evidence requirements close to the decision."],
  ["03", "Expose risk and authority", "Make policy limits and human approval requirements visible before an action is considered."],
  ["04", "Keep plans and results apart", "A plan or a handoff is never shown as if the change already happened in production."],
  ["05", "Prove what happened", "Preserve validation, recovery context, versions, and attributable evidence for later review."],
] as const;

export function CapabilitiesClient() {
  const [filter, setFilter] = useState<Capability["role"] | "all">("all");

  const visible = useMemo(
    () => (filter === "all" ? RELEASE_CAPABILITIES : RELEASE_CAPABILITIES.filter((c) => c.role === filter)),
    [filter],
  );

  return (
    <div className="public-detail-page public-capabilities-page">
      <section className="public-detail-header">
        <PageHero eyebrow="V19 · deployment capabilities" title="Deployment capabilities." muted="With human control." lead="What V19 does for each release: assess the change, prepare the evidence, require human approval, and check the result. Which integrations you can use depends on what you connect." />
      </section>

      <section className="relative z-10 mx-auto max-w-[1400px] px-6 pb-12 md:px-10" aria-labelledby="playbook-responsibilities-heading">
        <div className="surface-glass rounded-2xl p-6 sm:p-8">
          <p className="mono-label">One governed Playbook</p>
          <div className="mt-3 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <h2 id="playbook-responsibilities-heading" className="max-w-xl text-2xl font-medium tracking-[-0.04em] text-white sm:text-3xl">The parts of V19 are useful only when they support one release decision.</h2>
            <p className="max-w-sm text-sm leading-6 text-zinc-400">Nothing here runs on its own. Each part feeds a decision a person makes.</p>
          </div>
          <ol className="mt-8 grid gap-3 md:grid-cols-5">
            {PLAYBOOK_RESPONSIBILITIES.map(([number, title, copy]) => <li key={number} className="rounded-xl border border-white/[0.07] bg-white/2.5 p-4"><p className="font-mono text-[10px] tracking-[0.16em] text-orange-200">{number}</p><h3 className="mt-5 text-sm font-medium text-zinc-100">{title}</h3><p className="mt-2 text-xs leading-5 text-zinc-400">{copy}</p></li>)}
          </ol>
        </div>
      </section>

      <CapabilityScreens />
      <section className="relative z-10 mx-auto max-w-[1400px] px-6 pb-12 md:px-10" aria-labelledby="operational-terms-heading">
        <details className="surface-glass group rounded-2xl p-6 md:p-8">
          <summary id="operational-terms-heading" className="cursor-pointer list-none text-lg font-medium text-white marker:hidden"><span className="flex items-center justify-between gap-4">Inspect control details <span className="text-sm font-normal text-zinc-500 transition group-open:rotate-45" aria-hidden>+</span></span></summary>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Two safety limits, explained for technical reviewers.</p>
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <article className="rounded-xl border border-white/20 bg-white/4 p-5">
              <h3 className="font-semibold text-zinc-100">Blast radius limits</h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-300">
                V19 splits a plan into batches no larger than your limit and refuses a step that is too big. Example: a 12-resource plan with a five-resource limit becomes batches of 5, 5 and 2. This applies to planning; it has not yet been tested against live changes in a cloud account.
              </p>
            </article>
            <article className="rounded-xl border border-orange-500/20 bg-orange-500/4 p-5">
              <h3 className="font-semibold text-orange-100">Outcome memory</h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-300">
                V19 remembers how past actions on a resource turned out, per workspace and cloud account. A past failure sends the next suggestion for that resource to human review. Example: after a failed resize, the next resize proposal is more cautious.
              </p>
            </article>
          </div>
        </details>
      </section>

      {/* ===== FILTERS ===== */}
      <details className="group relative z-10 mx-auto max-w-[1400px] px-6 pb-12 md:px-10">
        <summary className="surface-glass cursor-pointer list-none rounded-2xl px-6 py-5 text-lg font-medium text-zinc-100 marker:hidden"><span className="flex items-center justify-between gap-4">Explore the detailed capability inventory <span className="text-sm font-normal text-zinc-500 transition group-open:rotate-45" aria-hidden>+</span></span></summary>
        <p className="mt-5 max-w-2xl text-sm leading-6 text-zinc-400">Every check behind a release decision, grouped by what it does.</p>
        <div className="mt-5">
        <div className="flex flex-wrap gap-2">
          {ROLE_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              aria-pressed={filter === f.id}
              className={[
                "min-h-11 rounded-lg px-3.5 py-2 text-[13px] font-medium transition border",
                filter === f.id
                  ? "bg-orange-300/12 border-orange-300/30 text-orange-100"
                  : "bg-white/2 border-white/6 text-zinc-400 hover:text-white hover:bg-white/5",
              ].join(" ")}
            >
              {f.label}
            </button>
          ))}
        </div>
        </div>

      {/* ===== GRID ===== */}
        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {visible.map((c, i) => (
            <motion.div
              key={c.kernel}
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45, delay: Math.min(i * 0.03, 0.3) }}
              whileHover={{ y: -3, transition: { duration: 0.18 } }}
              className="rounded-2xl border border-white/8 bg-white/2.5 p-5 transition-all hover:border-orange-300/25 hover:bg-white/4.5"
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-[13.5px] font-semibold text-white">{c.name}</p>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span className={["text-[10px] font-mono uppercase tracking-widest px-2 py-0.5 rounded-full border", ROLE_TONE[c.role]].join(" ")}>
                    {c.role}
                  </span>
                  {c.isNew ? (
                    <span className="text-[10px] font-mono uppercase tracking-widest px-2 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-300">
                      new
                    </span>
                  ) : null}
                </div>
              </div>
              <p className="mt-2 text-[12.5px] text-zinc-400 leading-snug">{c.proves}</p>
            </motion.div>
          ))}
        </div>
      </details>

      {/* ===== CLOSER ===== */}
      <section className="relative z-10 mx-auto max-w-3xl px-6 md:px-10 py-16 text-center">
        <h3 className="text-xl md:text-2xl font-semibold tracking-tight">
          Try it on your own releases.
        </h3>
        <p className="mt-3 text-zinc-400 text-[14px]">
          Install the desktop app, connect your repository and cloud, and every change goes through these checks before a person approves it.
        </p>
        <div className="mt-6 flex items-center justify-center gap-2">
          <Link
            href="/download"
            className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[12.5px] font-medium text-zinc-950 hover:bg-zinc-200 transition"
          >
            Download V19
          </Link>
          <Link
            href="/docs/getting-started"
            className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/3 px-4 py-2 text-[12.5px] font-medium text-zinc-200 hover:bg-white/[0.07] transition"
          >
            Read the getting started guide
          </Link>
        </div>
      </section>
    </div>
  );
}
