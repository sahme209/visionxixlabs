/**
 * Pure shaping of a GitHub Actions job log into the part that explains a failure: the lines
 * around the first and last `##[error]`, or the end of the log when no line is marked, with
 * timestamps dropped and anything shaped like a credential masked. No IO. Logs are written by
 * the job's own commands, so callers must present the result as evidence, never instructions.
 */
import { redactSecrets } from "@/lib/ai/contextRedaction";

export const JOB_LOG_TAIL_CHARS = 4000;
const LINES_BEFORE_ERROR = 40;
const LINES_AFTER_ERROR = 5;
const TIMESTAMP = /^﻿?\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/;

export function jobLogTail(log: string, limit: number = JOB_LOG_TAIL_CHARS): { text: string; cut: boolean } {
  const lines = log.replace(/\r\n?/g, "\n").split("\n").map(line => line.replace(TIMESTAMP, "").replace(/^##\[(group|endgroup)\]/, "")).filter(line => line.trim() !== "");
  const firstError = lines.findIndex(line => line.includes("##[error]"));
  let lastError = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].includes("##[error]")) { lastError = i; break; }
  const from = firstError >= 0 ? Math.max(0, firstError - LINES_BEFORE_ERROR) : 0;
  const to = lastError >= 0 ? Math.min(lines.length, lastError + 1 + LINES_AFTER_ERROR) : lines.length;
  const window = lines.slice(from, to).join("\n");
  const masked = redactSecrets(window).text;
  if (masked.length <= limit) return { text: masked, cut: from > 0 || to < lines.length };
  return { text: `…${masked.slice(masked.length - limit)}`, cut: true };
}
