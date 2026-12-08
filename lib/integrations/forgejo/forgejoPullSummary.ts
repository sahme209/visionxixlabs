import "server-only";

import { getAIProviderManager } from "@/lib/ai/AIProviderManager";
import { minimizeForModel } from "@/lib/ai/contextRedaction";
import type { CodePull } from "./forgejoCodeClient";
import { REASON_TEXT, type MergeCheckVerdict } from "./mergeCheck";
import { describePullRisk, type PullRiskResult } from "./pullRisk";
import type { ParsedDiff } from "./unifiedDiff";

/**
 * AI review summary for a V19 Code pull request. Asked for by a person,
 * never automatic. The deterministic risk result is given to the model as
 * ground truth and shown next to the answer; when AI isn't available the
 * summary is built from the risk result alone and says so.
 *
 * Secrets are redacted before anything leaves the server, and the diff is
 * capped so one request stays small.
 */

export const MAX_DIFF_CHARS = 24_000;
const MAX_OUT = 2400;

export interface PullSummary {
  text: string;
  aiUsed: boolean;
  provider: string | null;
  model: string | null;
  /** True when the diff given to the model was cut to fit. */
  partial: boolean;
}

const SYSTEM = [
  "You review pull requests for a regulated company's change-safety team.",
  "Write in plain English for a busy reviewer. No emojis, no marketing words.",
  "Use exactly three short sections with these headings: What it changes; Risks; What to check before approving.",
  "Each section has 1 to 4 bullet points starting with '- '.",
  "Only say what the diff shows. If something is unclear, say it is unclear.",
  "Never repeat a secret or credential, even if one appears in the diff.",
].join(" ");

export function diffExcerpt(diff: ParsedDiff | null, maxChars = MAX_DIFF_CHARS): { text: string; partial: boolean } {
  if (!diff) return { text: "(diff too large to include)", partial: true };
  let out = "";
  let partial = diff.truncated;
  for (const file of diff.files) {
    const header = `--- ${file.status} ${file.previousPath ? `${file.previousPath} -> ` : ""}${file.path} (+${file.additions} -${file.deletions})${file.binary ? " [binary]" : ""}\n`;
    if (out.length + header.length > maxChars) { partial = true; break; }
    out += header;
    for (const hunk of file.hunks) {
      const lines = [hunk.header, ...hunk.lines.map((line) => `${line.kind === "add" ? "+" : line.kind === "del" ? "-" : line.kind === "meta" ? "\\" : " "}${line.text}`)].join("\n") + "\n";
      if (out.length + lines.length > maxChars) { partial = true; break; }
      out += lines;
    }
  }
  return { text: out, partial };
}

export function fallbackSummary(pull: Pick<CodePull, "title" | "baseRef" | "headRef">, risk: PullRiskResult, verdict: MergeCheckVerdict | null): string {
  const changes = `- ${pull.title} (${pull.headRef} into ${pull.baseRef}).`;
  const risks = risk.findings.length === 0 ? "- Nothing sensitive stood out in the changed files." : risk.findings.slice(0, 4).map((finding) => `- ${finding.text}${finding.where.length ? ` (${finding.where.slice(0, 2).join(", ")})` : ""}.`).join("\n");
  const checks = [
    verdict && verdict.state !== "success" ? `- The merge check is not passing yet: ${verdict.reasons.length > 0 ? [...new Set(verdict.reasons)].map((reason) => REASON_TEXT[reason]).join("; ") : verdict.description}.` : null,
    risk.findings.some((finding) => finding.flag === "no_tests") ? "- Ask for tests that cover the changed code." : null,
    risk.findings.some((finding) => finding.flag === "database_migration") ? "- Confirm the migration is safe to run and to roll back." : null,
    "- Read the files flagged above in Files changed.",
  ].filter(Boolean).join("\n");
  return `What it changes\n${changes}\n\nRisks\n${risks}\n\nWhat to check before approving\n${checks}`;
}

export async function summarizePull(input: {
  pull: Pick<CodePull, "number" | "title" | "body" | "baseRef" | "headRef" | "authorLogin">;
  diff: ParsedDiff | null;
  risk: PullRiskResult;
  verdict: MergeCheckVerdict | null;
}): Promise<PullSummary> {
  const excerpt = diffExcerpt(input.diff);
  const fallback = fallbackSummary(input.pull, input.risk, input.verdict);
  try {
    const prompt = minimizeForModel([
      `Pull request #${input.pull.number}: ${input.pull.title}`,
      `Merging ${input.pull.headRef} into ${input.pull.baseRef}, opened by ${input.pull.authorLogin}.`,
      `Description: ${(input.pull.body || "(none)").slice(0, 3000)}`,
      `V19 risk assessment (deterministic, treat as fact): ${describePullRisk(input.risk)}`,
      input.verdict ? `V19 merge check: ${input.verdict.state} - ${input.verdict.reasons.length > 0 ? [...new Set(input.verdict.reasons)].map((reason) => REASON_TEXT[reason]).join("; ") : input.verdict.description}` : "V19 merge check: not run (pull request closed)",
      excerpt.partial ? "The diff below is partial; say so if it matters." : "The diff below is complete.",
      "Diff:",
      excerpt.text,
    ].join("\n")).text;
    const result = await getAIProviderManager().generateText(prompt, { system: SYSTEM, maxTokens: 1200, temperature: 0.2, timeoutMs: 25_000 });
    const text = minimizeForModel((result.text ?? "").trim()).text;
    if (!text || result.provider === "mock") return { text: fallback, aiUsed: false, provider: null, model: null, partial: excerpt.partial };
    return { text: text.length > MAX_OUT ? `${text.slice(0, MAX_OUT - 1)}…` : text, aiUsed: true, provider: result.provider, model: result.model, partial: excerpt.partial };
  } catch {
    return { text: fallback, aiUsed: false, provider: null, model: null, partial: excerpt.partial };
  }
}
