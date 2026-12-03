import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("@/lib/ai/AIProviderManager", () => ({ getAIProviderManager: () => ({ generateText: m.generate }) }));
import { diffExcerpt, summarizePull } from "../forgejoPullSummary";
import { parseUnifiedDiff } from "../unifiedDiff";
import { assessPullRisk } from "../pullRisk";

const diff = parseUnifiedDiff("diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+const key = \"AKIAABCDEFGHIJKLMNOP\";\n");
const pull = { number: 3, title: "Add login", body: "", baseRef: "main", headRef: "feature", authorLogin: "dana" };
const risk = assessPullRisk({ files: [{ path: "a.ts", status: "modified", additions: 1, deletions: 1 }] });

beforeEach(() => vi.clearAllMocks());

describe("summarizePull", () => {
  it("sends a redacted prompt grounded in the risk check", async () => {
    m.generate.mockResolvedValue({ text: "What it changes\n- Adds login", provider: "anthropic", model: "m", latencyMs: 1 });
    const result = await summarizePull({ pull, diff, risk, verdict: null });
    expect(result).toMatchObject({ aiUsed: true, text: "What it changes\n- Adds login", partial: false });
    const prompt = String(m.generate.mock.calls[0][0]);
    expect(prompt).not.toContain("AKIAABCDEFGHIJKLMNOP");
    expect(prompt).toContain("V19 risk assessment (deterministic, treat as fact)");
  });

  it("falls back to the risk check when AI is unavailable or fails", async () => {
    m.generate.mockResolvedValueOnce({ text: "x", provider: "mock", model: null, latencyMs: 0 });
    expect((await summarizePull({ pull, diff, risk, verdict: null })).aiUsed).toBe(false);
    m.generate.mockRejectedValueOnce(new Error("down"));
    const fallback = await summarizePull({ pull, diff, risk, verdict: null });
    expect(fallback.aiUsed).toBe(false);
    expect(fallback.text).toContain("What to check before approving");
  });

  it("marks a cut diff as partial", () => {
    expect(diffExcerpt(diff, 20).partial).toBe(true);
    expect(diffExcerpt(null).partial).toBe(true);
  });
});
