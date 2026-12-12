/**
 * The one text filter in front of every model call. Pure.
 *
 * Credentials first (`redact`, the wide provider-key list), then the governed
 * minimization (`minimizeForModel`: remaining credential shapes, then SSNs,
 * checked card and IBAN numbers, labelled medical record numbers, health plan
 * ids and dates of birth). Idempotent, so text that already passed the
 * governed Agent path is unchanged. Lowers risk; it is not a guarantee.
 *
 * Every file that sends text to a model must use this (or `minimizeForModel`
 * directly); `lib/ai/__tests__/modelInputCoverage.test.ts` checks.
 */
import { redact } from "@/lib/security/redaction";
import { minimizeForModel } from "./contextRedaction";

export function safeForModel(input: string): string {
  if (typeof input !== "string" || input.length === 0) return input;
  return minimizeForModel(redact(input)).text;
}

/** The same filter over an options object's `system`, `prompt` and message contents. Returns a copy. */
export function safeOptionsForModel<T extends { system?: string; prompt?: string; messages?: ReadonlyArray<{ content: string }> }>(opts: T): T {
  return {
    ...opts,
    ...(typeof opts.system === "string" ? { system: safeForModel(opts.system) } : {}),
    ...(typeof opts.prompt === "string" ? { prompt: safeForModel(opts.prompt) } : {}),
    ...(Array.isArray(opts.messages) ? { messages: opts.messages.map((m) => (typeof m.content === "string" ? { ...m, content: safeForModel(m.content) } : m)) } : {}),
  };
}
