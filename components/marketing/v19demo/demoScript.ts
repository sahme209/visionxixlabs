/**
 * Sample script for the public, in-page V19 demo. Pure data: nothing here talks to an account,
 * a repository or a provider. Wording follows the real app (top bar, page tabs, Needs you,
 * Agent Build mode) so the website and the product say the same thing.
 */

export type DemoTab = "home" | "deployments" | "agent";

export const DEMO_WORKSPACE = "Northwind Bank";
export const DEMO_REPO = "northwind/payments-api";
export const DEMO_BRANCH = "v19/webhook-retries";
export const DEMO_PROMPT = "Add retries with backoff to the payments webhook, then ship it to production.";

/** Tabs shown in the demo's tab row, in the same order as the desktop app. */
export const DEMO_TABS: ReadonlyArray<{ id: DemoTab | null; label: string }> = [
  { id: "home", label: "Home" },
  { id: "deployments", label: "Deployments" },
  { id: null, label: "Tickets" },
  { id: "agent", label: "Agent" },
  { id: null, label: "Runbooks" },
  { id: null, label: "Repositories" },
  { id: null, label: "Settings" },
];

export interface AgentStep {
  id: string;
  title: string;
  detail: string;
  /** "free": Build mode runs it without asking. "gated": waits for a person. */
  kind: "free" | "gated";
}

/**
 * Build mode: the Agent works freely on its own v19/* branch; merges, deploys, production and
 * CI/CD files always wait for a person (see docs/agent-build-mode and the Agent Build mode PR).
 */
export const AGENT_STEPS: readonly AgentStep[] = [
  { id: "read", title: "Read 6 files", detail: "src/webhooks/stripe.ts, src/lib/http.ts and 4 more", kind: "free" },
  { id: "branch", title: `Created branch ${DEMO_BRANCH}`, detail: "Agent branch in development · no approval needed", kind: "free" },
  { id: "commit", title: "Committed 2 files", detail: "+48 −6 · exponential backoff, capped at 5 tries", kind: "free" },
  { id: "tests", title: "Ran the tests", detail: "112 passed · 0 failed · 41s", kind: "free" },
  { id: "pr", title: "Opened pull request #214", detail: `${DEMO_BRANCH} → main`, kind: "free" },
  { id: "deploy", title: "Deploy to production", detail: "Production, merges and CI files always wait for a second person.", kind: "gated" },
];

export const DEMO_DIFF: ReadonlyArray<{ sign: "+" | "-" | " "; text: string }> = [
  { sign: " ", text: "export async function deliver(event: WebhookEvent) {" },
  { sign: "-", text: "  return post(event.url, event.body);" },
  { sign: "+", text: "  return withRetry(() => post(event.url, event.body), {" },
  { sign: "+", text: "    attempts: 5," },
  { sign: "+", text: "    backoff: (n) => Math.min(30_000, 500 * 2 ** n)," },
  { sign: "+", text: "  });" },
  { sign: " ", text: "}" },
];

export const PIPELINE = [
  { env: "Development", note: "Deployed 4 min ago" },
  { env: "Staging", note: "Smoke tests passed" },
  { env: "Production", note: "Waiting for approval" },
] as const;

export const RECEIPT_DIGEST = "sha256:9f2c41d0…e41a";
