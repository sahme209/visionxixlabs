import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { safeForModel } from "../modelInput";

describe("safeForModel", () => {
  it("removes credentials and personal or health identifiers", () => {
    const out = safeForModel("token ghp_abcdefghijklmnopqrstuvwxyz0123 for patient MRN: A1234567, SSN 123-45-6789, DOB: 1980-02-03, card 4111 1111 1111 1111");
    expect(out).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123");
    expect(out).not.toContain("A1234567");
    expect(out).not.toContain("123-45-6789");
    expect(out).not.toContain("1980-02-03");
    expect(out).not.toContain("4111 1111 1111 1111");
    expect(out).toContain("[REDACTED:us_ssn]");
  });
  it("is idempotent and leaves ordinary text alone", () => {
    const once = safeForModel("deploy 4f2a9c1 by dana@example.com, MRN: A1234567, password=hunter2hunter2hunter2");
    expect(safeForModel(once)).toBe(once);
    expect(safeForModel("Deploy web to production at 14:00, build 20261212.")).toBe("Deploy web to production at 14:00, build 20261212.");
    expect(safeForModel("")).toBe("");
  });
});

/**
 * Every file that sends text to a model endpoint must filter it. A file passes
 * when it uses `safeForModel`, `minimizeForModel` or `boundedAIInput` (which
 * applies `safeForModel` to prompt and system), or is listed below with the
 * reason it needs none.
 */
const MODEL_ENDPOINT = /\/chat\/completions|\/v1\/messages|\/v1\/responses|generateContent|chat\.completions\.create|messages\.create|\/api\/generate\b|\/api\/chat\b/;
const FILTERED = /\bsafeForModel\(|\bsafeOptionsForModel\(|\bminimizeForModel\(|\bboundedAIInput\(|\bboundedStructuredAIInput\(/;
const NO_FILTER_NEEDED: Record<string, string> = {
  // Provider adapters: reached only through AIProviderManager, which filters prompt and system first.
  "lib/ai/providers/GeminiProvider.ts": "behind AIProviderManager",
  "lib/ai/providers/AnthropicProvider.ts": "behind AIProviderManager",
  "lib/ai/providers/directChatStream.ts": "behind AIProviderManager",
  "lib/ai/providers/openaiCompat.ts": "behind AIProviderManager",
  "lib/ai/customerHostedTransport.ts": "transport only; callers filter",
  // V19's own marketing posts: V19's text about V19, no customer data.
  "lib/founder/marketing/marketingRun.server.ts": "no customer data",
  // Not model calls: Slack's chat API and a validation list of paths.
  "lib/integrations/slack/slackAdapter.ts": "Slack API, not a model",
  "lib/integrations/slack/slackNotificationTransport.ts": "Slack API, not a model",
  "lib/validation/platformValidationMatrix.ts": "list of names, no call",
};

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__" || name === "__smoke__" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("every model call filters its text", () => {
  const files = [...walk("lib", []), ...walk("app", [])].map((f) => f.replace(/\\/g, "/"));
  const callers = files.filter((f) => MODEL_ENDPOINT.test(readFileSync(f, "utf8")));

  it("finds the model callers", () => {
    expect(callers.length).toBeGreaterThan(3);
  });
  it("each one filters or is listed with a reason", () => {
    const unfiltered = callers.filter((f) => !FILTERED.test(readFileSync(f, "utf8")) && !(f in NO_FILTER_NEEDED));
    expect(unfiltered).toEqual([]);
  });
  it("the list holds no stale or filtered entries", () => {
    for (const f of Object.keys(NO_FILTER_NEEDED)) expect(callers, f).toContain(f);
  });
  it("the shared manager and the input bound use the filter", () => {
    for (const f of ["lib/ai/AIProviderManager.ts", "lib/ai/inputByteBound.ts", "lib/ai/providers/VercelGatewayProvider.ts", "lib/ai/providers/anthropicByokDirect.ts", "lib/ai/providers/sonnet55Messages.ts", "lib/supportAgent/polish.server.ts", "lib/v19Helper/helperServer.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toMatch(/\bsafeForModel\(/);
      expect(src, f).not.toMatch(/[^A-Za-z]redact\(/);
    }
  });
});
