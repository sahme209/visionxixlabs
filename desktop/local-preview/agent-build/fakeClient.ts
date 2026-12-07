import { FILES } from "./files";
import { AWS_ECS_DEPLOY_WORKFLOW_FILENAME as WF } from "../../../lib/releaseops/awsEcsDeployWorkflowTemplate";
const sha = "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b";
const repo = "northwind-bank/payments-api";
const t = (m: number) => new Date(Date.UTC(2026, 11, 5, 9, m)).toISOString();
const conversation = {
  id: "c1", title: "Add rate limiting to payments API",
  turns: [
    { id: "t1", role: "user", content: "What's the difference between a token bucket and a sliding window rate limiter? Which fits a payments API?", actionProposalId: null, createdAt: t(1) },
    { id: "t2", role: "assistant", content: "A **token bucket** refills tokens at a fixed rate and lets short bursts through up to the bucket size. A **sliding window** counts requests over the last N seconds, so limits are smoother but bursts are capped harder.\n\nFor a payments API, use a token bucket per API key: card checkouts arrive in bursts (a merchant's batch at closing), and you still get a hard ceiling per second. Keep the state in Redis so every instance shares it.", actionProposalId: null, createdAt: t(2) },
    { id: "t3", role: "user", content: "Attached file: ratelimit-spec.md\n```\n# Rate limit spec\n- 100 requests/sec per API key, burst 200\n- Return 429 with Retry-After\n- Exempt /health\n```\n\nImplement this spec in the payments API and open a PR.", actionProposalId: null, createdAt: t(4) },
    { id: "t4", role: "assistant", content: "Done. I worked on my own branch, so nothing needed an approval:\n\n- Created branch `v19/rate-limit-token-bucket` from `main`\n- Committed 3 files: `src/middleware/rateLimit.ts`, `src/app.ts`, `test/rateLimit.test.ts`\n- Opened pull request #412 into `main`\n\nThe limiter is a Redis token bucket (100/s, burst 200), returns 429 with `Retry-After`, and skips `/health`. Merging and deploying wait for a person.", actionProposalId: null, createdAt: t(6) },
    { id: "t5", role: "user", content: "Great, now deploy it to production.", actionProposalId: null, createdAt: t(7) },
    { id: "t6", role: "assistant", content: "Production deploys always need a person's approval, so I've prepared the request instead of running it. Review it below: an approver can run it once PR #412 is merged, tagged v2.14.0 and checks pass.", actionProposalId: "a4", createdAt: t(8) },
  ],
  actions: [
    { id: "a1", toolName: "create_github_branch", argsJson: { repositoryFullName: repo, baseBranch: "main", newBranchName: "v19/rate-limit-token-bucket" }, riskLevel: "medium", status: "executed", resultJson: { ref: "refs/heads/v19/rate-limit-token-bucket" }, errorMessage: null, createdAt: t(5) },
    { id: "a2", toolName: "commit_github_files", argsJson: { repositoryFullName: repo, branch: "v19/rate-limit-token-bucket", message: "Add token bucket rate limiting", files: FILES.map(({ path, content }) => ({ path, content })), _review: { kind: "github_files", files: FILES.map(({ path, base }) => ({ path, baseSha: base ? "c".repeat(40) : null, baseContent: base, htmlUrl: null })) } }, riskLevel: "medium", status: "executed", resultJson: { sha, fileCount: 3, htmlUrl: `https://github.com/${repo}/commit/${sha}` }, errorMessage: null, createdAt: t(5) },
    { id: "a3", toolName: "open_github_pull_request", argsJson: { repositoryFullName: repo, head: "v19/rate-limit-token-bucket", base: "main", title: "Add token bucket rate limiting" }, riskLevel: "medium", status: "executed", resultJson: { number: 412, htmlUrl: `https://github.com/${repo}/pull/412` }, errorMessage: null, createdAt: t(6) },
    { id: "a4", requiresIndependentReviewer: true, toolName: "trigger_aws_deploy", argsJson: { repositoryFullName: repo, environmentId: "env-prod", sourceRef: "v2.14.0", sourceKind: "tag",
      _restartSource: { kind: "github_immutable_restart_source_v1", repositoryFullName: repo, repositoryId: "804211937", tagName: "v2.14.0", ref: "refs/tags/v2.14.0", tagObjectSha: sha, tagObjectType: "commit", sourceCommitSha: sha, releaseId: "212004871", publishedAt: "2026-12-05T09:07:00Z", workflowFile: WF, workflowBlobSha: "b7e2d1c0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4", workflowContentSha256: "3c9a1f0e2d4b6a8c0e1f3a5b7c9d1e2f4a6b8c0d2e4f6a8b0c1d3e5f7a9b1c2d" },
      _review: { kind: "ecs_restart_target", environmentId: "env-prod", environmentTier: "prod", roleArn: "arn:aws:iam::123456789012:role/v19-deploy", region: "us-east-1", ecsCluster: "payments-prod", ecsService: "payments-api", targetUpdatedAt: "2026-12-05T09:07:30Z" } }, riskLevel: "high", status: "proposed", resultJson: null, errorMessage: null, createdAt: t(8), passport: { agent: "V19 Agent", model: "anthropic/claude-sonnet-5.5", tools: ["trigger_aws_deploy"], digest: "sha256:9f2c…e41a" } },
  ],
};
const ok = (data: unknown) => Promise.resolve({ ok: true, data });
const base: Record<string, unknown> = {
  config: { apiBase: "https://visionxixlabs.com", sessionToken: "preview" },
  subscribeContext: () => () => {}, getContextRevision: () => 1,
  listAgentConversations: () => ok({ conversations: [{ id: "c1", title: conversation.title, turnCount: 6, createdAt: t(1), updatedAt: t(8) }] }),
  getAgentConversation: () => ok(conversation),
  aiProviderStatus: () => ok({ providers: [{ provider: "vercel_gateway", models: [
    { id: "anthropic/claude-sonnet-5.5", label: "Claude Sonnet 5.5", tier: "standard" },
    { id: "anthropic/claude-opus-5.5", label: "Claude Opus 5.5", tier: "premium" },
    { id: "openai/gpt-5.5", label: "GPT-5.5", tier: "premium" },
    { id: "google/gemini-3-pro", label: "Gemini 3 Pro", tier: "standard" } ] }],
    policy: { enabled: true, allowedProviders: ["vercel_gateway"], modelSelections: { vercel_gateway: "anthropic/claude-sonnet-5.5" }, fallbackOrder: ["vercel_gateway"] } }),
  listAgentSkills: () => ok({ skills: [] }),
  listAgentRoutines: () => ok({ routines: [
    { id: "rt1", kind: "schedule", name: "Morning deploy summary", instruction: "Summarise last night's failed deploys", when: "Weekdays at 9:00 AM (America/New_York)", status: "active", nextRunAt: "2026-12-07T14:00:00Z", lastRunAt: "2026-12-05T14:00:00Z", lastResult: "ok", lastSummary: "No failed deploys overnight. 4 deploys to staging, 1 to production, all succeeded.", runs: 6, conversationId: "c-rt1", createdByUserId: "u_alex" },
    { id: "rt2", kind: "watch", name: "Production error rate", instruction: "Tell me if production's error rate goes above 2%", when: "Every 15 minutes", status: "active", nextRunAt: "2026-12-05T23:15:00Z", lastRunAt: "2026-12-05T23:00:00Z", lastResult: "ok", lastSummary: "Error rate 0.4% over the last 15 minutes.", runs: 52, conversationId: "c-rt2", createdByUserId: "u_alex" },
    { id: "rt3", kind: "schedule", name: "Weekly dependency check", instruction: "Check payments-api for outdated dependencies and propose updates", when: "Mondays at 8:00 AM (America/New_York)", status: "paused", nextRunAt: null, lastRunAt: "2026-11-30T13:00:00Z", lastResult: "proposal", lastSummary: "Proposed updating 3 dependencies; waiting for your approval.", runs: 1, conversationId: "c-rt3", createdByUserId: "u_alex" },
  ] }),
  manageAgentRoutine: () => ok({}),
  listAgentGoals: () => ok({ enabled: true, goals: [
    { id: "g1", title: "Green tests on checkout", goal: "Keep going until the checkout tests pass, open a pull request and email me", repositoryFullName: "acme/web", status: "active", legs: 4,
      plan: [{ text: "Reproduce the failing test", status: "completed" }, { text: "Fix the rounding in totals", status: "completed" }, { text: "Run the tests in a sandbox", status: "in_progress" }, { text: "Open a pull request", status: "pending" }],
      lastSummary: "Committed the rounding fix on v19/checkout-tests; sandbox run queued.", startedAt: new Date(Date.now() - 25 * 60_000).toISOString(), deadlineAt: new Date(Date.now() + 95 * 60_000).toISOString(), finishedAt: null,
      conversationId: "c-goal-1", createdByUserId: "u1", mine: true, usage: { modelCalls: 14, inputTokens: 180_000, outputTokens: 2400, model: "anthropic/claude-haiku-4.5" } },
    { id: "g2", title: "Upgrade the date library", goal: "Move acme/api to the new date library", repositoryFullName: "acme/api", status: "waiting_person", legs: 2,
      plan: [{ text: "List call sites", status: "completed" }, { text: "Replace helpers", status: "pending" }],
      lastSummary: "Should I keep the old time zone helper for the reports module?", startedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), deadlineAt: new Date(Date.now() + 3_600_000).toISOString(), finishedAt: null,
      conversationId: "c-goal-2", createdByUserId: "u1", mine: true, usage: { modelCalls: 6, inputTokens: 52_000, outputTokens: 900, model: null } },
  ] }),
  manageAgentGoal: () => ok({}),
  listGithubRepositories: () => ok({ repositories: [{ id: "r1", fullName: repo, defaultBranch: "main", visibility: "private" }] }),
  listGithubBranches: () => ok({ branches: [{ name: "main", protected: true }, { name: "v19/rate-limit-token-bucket", protected: false }] }),
  listGithubFiles: () => ok({ files: [], truncated: false }),
  listEnvironments: () => ok({ environments: [{ id: "env-dev", name: "Development", tier: "dev" }, { id: "env-prod", name: "Production", tier: "prod" }] }),
  listWorkspaceMembers: () => ok({ members: [] }),
  readAgentActionEligibility: () => ok({ eligible: false, reason: "independent_reviewer_required" }),
};
export const desktopClient = new Proxy(base, { get: (o, k: string) => k in o ? o[k] : k.startsWith("subscribe") ? () => () => {} : () => Promise.resolve({ ok: false, error: "preview_unavailable" }) });
// ?live=1: a fresh build in progress. Writes appear as the conversation is re-read.
if (new URLSearchParams(location.search).has("live")) {
  let reads = 0;
  const liveTurns = conversation.turns.slice(0, 2);
  const [branch, commit, pr] = conversation.actions;
  const one = (index: number) => ({ ...commit, id: `c${index}`, argsJson: { ...(commit.argsJson as Record<string, unknown>), files: [{ path: FILES[index].path, content: FILES[index].content }], _review: { kind: "github_files", files: [{ path: FILES[index].path, baseSha: null, baseContent: FILES[index].base, htmlUrl: null }] } }, resultJson: { sha, fileCount: 1, htmlUrl: `https://github.com/${repo}/commit/${sha}` } });
  const steps: unknown[][] = [[], [], [branch], [branch, one(0)], [branch, one(0), one(1)], [branch, one(0), one(1), one(2)], [branch, one(0), one(1), one(2), pr]];
  base.getAgentConversation = () => { const actions = steps[Math.min(reads++, steps.length - 1)]; return ok({ ...conversation, turns: liveTurns, actions }); };
  base.sendAgentMessage = (_id: string, _m: string, _p: unknown, _c: unknown, _model: unknown, streaming?: { onDraft: (text: string) => void }) => {
    const text = "Got it. I'll add a Redis token bucket as Express middleware, wire it in before the payments routes, and cover the 429 and /health cases with tests. Writing the files on v19/rate-limit-token-bucket now";
    let i = 0; const timer = setInterval(() => { i = Math.min(text.length, i + 6); streaming?.onDraft(text.slice(0, i)); if (i >= text.length) clearInterval(timer); }, 30);
    return new Promise(() => {});
  };
}
// ?empty=1: a fresh conversation, to check the empty state.
if (new URLSearchParams(location.search).has("empty")) {
  base.listAgentConversations = () => ok({ conversations: [{ id: "c2", title: null, turnCount: 0, createdAt: t(9), updatedAt: t(9) }] });
  base.getAgentConversation = () => ok({ id: "c2", title: null, turns: [], actions: [] });
}
// ?details=1: an answer that used web research and repository evidence, to check the side panel.
if (new URLSearchParams(location.search).has("details")) {
  const research = [
    { id: "w1", toolName: "search_web", argsJson: { query: "redis token bucket rate limiter express 2026" }, riskLevel: "low", status: "executed", resultJson: { kind: "web_search", query: "redis token bucket rate limiter express 2026", results: [
      { url: "https://redis.io/docs/latest/develop/use-cases/rate-limiter/", title: "Rate limiting with Redis" },
      { url: "https://expressjs.com/en/advanced/best-practice-security.html", title: "Express security best practices" },
      { url: "https://datatracker.ietf.org/doc/html/rfc6585#section-4", title: "RFC 6585: 429 Too Many Requests" } ] }, errorMessage: null, createdAt: t(2) },
    { id: "w2", toolName: "read_web_page", argsJson: { url: "https://redis.io/docs/latest/develop/use-cases/rate-limiter/" }, riskLevel: "low", status: "executed", resultJson: { kind: "web_page", url: "https://redis.io/docs/latest/develop/use-cases/rate-limiter/", title: "Rate limiting with Redis" }, errorMessage: null, createdAt: t(2) },
    { id: "e1", toolName: "read_github_file", argsJson: { repositoryFullName: repo, branch: "main", path: "src/app.ts" }, riskLevel: "low", status: "executed", resultJson: { path: "src/app.ts", content: "import express from 'express';\nexport const app = express();\n" }, errorMessage: null, createdAt: t(3) },
  ];
  base.getAgentConversation = () => ok({ ...conversation, turns: conversation.turns.slice(0, 2), actions: research });
}
// ?app=1: App control. Playbooks exist and a request returns an app run (?run=ask for the confirm card).
if (new URLSearchParams(location.search).has("app")) {
  const mode = new URLSearchParams(location.search).get("run") === "ask" ? "ask" : "auto";
  base.listAgentPlaybooks = () => ok({ playbooks: [
    { id: "p1", name: "Start a staging deploy", description: "Opens Deployments and fills in a staging deploy of main", plan: { summary: "Start a staging deploy", steps: [{ action: "open_view", view: "deployment-requests" }, { action: "click", target: "deploy.new", note: "Click “New deploy”" }, { action: "type", target: "deploy.title", text: "Release {Version}", note: "Type “Release {Version}” into “Title”" }, { action: "select", target: "deploy.env", value: "{Environment}", note: "Choose “{Environment}” in “Environment”" }] } },
    { id: "p2", name: "File a bug ticket", description: "", plan: { summary: "File a bug ticket", steps: [{ action: "open_view", view: "tickets" }, { action: "click", target: "deploy.new" }] } },
  ] });
  base.updateAgentPlaybook = (id: string, input: { name: string; description: string; steps: unknown[] }) => ok({ playbook: { id, name: input.name, description: input.description, plan: { summary: input.name, steps: input.steps } } });
  base.reportAppRun = () => ok({ id: "run1", status: "executed" });
  base.sendAgentMessage = () => ok({ reply: "I'll start a staging deploy of main for you in Deployments.", proposal: null, usage: { decisionSteps: 1, inputTokens: 900, outputTokens: 80, totalTokens: 980 },
    appRun: { id: "run1", mode, plan: { summary: "Start a staging deploy of main", steps: [
      { action: "click", target: "deploy.new" },
      { action: "type", target: "deploy.title", text: "Release 2.14 to staging" },
      { action: "select", target: "deploy.env", value: "Staging" },
      { action: "wait", ms: 4000, note: "Wait for the deploy form to check the release" } ] } } });
}
if (new URLSearchParams(location.search).has("fleet")) {
  // Several agents: new agents get their own empty chat; sends keep "working" for a while.
  let next = 2;
  const fresh = new Map<string, { id: string; title: string | null; turns: unknown[]; actions: unknown[] }>();
  base.createAgentConversation = () => { const id = `c${next++}`; fresh.set(id, { id, title: null, turns: [], actions: [] }); return ok({ id, title: null, createdAt: t(9) }); };
  const original = base.getAgentConversation as (id: string) => Promise<unknown>;
  base.getAgentConversation = (id: string) => fresh.has(id) ? ok(fresh.get(id)) : original(id);
  base.sendAgentMessage = (id: string, message: string, _p: unknown, _c: unknown, _m: unknown, streaming?: { onDraft: (text: string) => void; onActivity?: (a: unknown) => void }) => {
    const entry = fresh.get(id); if (entry) entry.title = message.slice(0, 60);
    streaming?.onActivity?.({ step: 1, toolName: "read_github_file", state: "running" });
    return new Promise(resolve => setTimeout(() => resolve({ ok: true, data: { reply: "Done: the flaky test now waits for the session cookie. Committed on v19/fix-login-test.", proposal: null, usage: { decisionSteps: 3, inputTokens: 1200, outputTokens: 200, totalTokens: 1400 } } }), 600000));
  };
}
