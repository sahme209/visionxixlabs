#!/usr/bin/env node
/**
 * V19 AI eval harness. Sends each test example to a model, validates the reply
 * with the product contract (lib/ai/v19ai/v19AiContract.ts) and scores it.
 *
 *   node ml/v19-ai/eval.mjs --backend ollama --model qwen3:4b [--limit 40] [--data ml/v19-ai/data/test.jsonl]
 *   node ml/v19-ai/eval.mjs --backend openai --base-url http://localhost:1234/v1 --model v19-ai
 *   node ml/v19-ai/eval.mjs --backend oracle      # scorer sanity check: must be 100%
 *   node ml/v19-ai/eval.mjs --backend baseline    # trivial constant answers: the floor to beat
 *
 * Writes <out>/<label>.json (every example) and prints a markdown summary row.
 * --limit takes an even spread across the four tasks. No retries: a malformed
 * reply scores 0, exactly as it would fail in the product.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { V19_AI_TASKS, buildV19AiRequest, parseV19AiOutput, scoreV19AiOutput, zeroScore } from "../../lib/ai/v19ai/v19AiContract.ts";

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "true"]] : acc), []));
const backend = args.backend ?? "oracle";
const model = args.model ?? backend;
const label = (args.label ?? `${backend}-${model}`).replace(/[^a-zA-Z0-9._-]+/g, "_");
const baseUrl = (args["base-url"] ?? (backend === "ollama" ? "http://127.0.0.1:11434" : "http://127.0.0.1:1234/v1")).replace(/\/+$/, "");
const timeoutMs = Number(args.timeout ?? 300_000);
const maxTokens = Number(args["max-tokens"] ?? 1024);
const outDir = resolve(args.out ?? join(here, "reports"));

const all = readFileSync(resolve(args.data ?? join(here, "data", "test.jsonl")), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const limit = Number(args.limit ?? all.length);
const perTask = Math.ceil(limit / V19_AI_TASKS.length);
const examples = V19_AI_TASKS.flatMap((t) => all.filter((e) => e.task === t).slice(0, perTask)).slice(0, limit);

const BASELINE = {
  risk_score: { severity: "medium", score: 40, recommended_gate: "single_approval", affected_services: [], regulated_reach: false, rationale: "Constant baseline answer." },
  policy_explain: { verdict: "block", failed_rules: [], explanation: "Constant baseline answer.", next_steps: [] },
  incident_rollback: { suspect_change_id: "none", action: "hold", confidence: "low", reasoning: "Constant baseline answer." },
  evidence_pack: { controls: [], gaps: [], summary: "Constant baseline answer." },
};

async function callModel(ex) {
  if (backend === "oracle") return JSON.stringify(ex.gold.expected);
  if (backend === "baseline") return JSON.stringify(BASELINE[ex.task]);
  const req = buildV19AiRequest(ex.task, ex.messages.find((m) => m.role === "user").content);
  const messages = [{ role: "system", content: req.system }, { role: "user", content: req.user }];
  const signal = AbortSignal.timeout(timeoutMs);
  if (backend === "ollama") {
    // Native API: structured output via `format`, thinking off so small reasoning models answer directly.
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST", signal, headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, messages, stream: false, think: args.think === "true", format: req.schema, options: { temperature: 0, num_predict: maxTokens, num_ctx: 4096 } }),
    });
    if (!res.ok) throw new Error(`ollama HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    return { text: body.message?.content ?? "", tokens: (body.prompt_eval_count ?? 0) + (body.eval_count ?? 0), outTokens: body.eval_count ?? 0 };
  }
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST", signal, headers: { "content-type": "application/json", ...(process.env.V19_AI_EVAL_API_KEY ? { authorization: `Bearer ${process.env.V19_AI_EVAL_API_KEY}` } : {}) },
    body: JSON.stringify({ model, messages, temperature: 0, max_tokens: maxTokens, response_format: { type: "json_schema", json_schema: { name: req.task, strict: true, schema: req.schema } } }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  return { text: body.choices?.[0]?.message?.content ?? "", tokens: body.usage?.total_tokens ?? 0, outTokens: body.usage?.completion_tokens ?? 0 };
}

const rows = [];
const started = Date.now();
for (const ex of examples) {
  const t0 = Date.now();
  let reply, error = null;
  try { reply = await callModel(ex); } catch (e) { error = String(e?.message ?? e).slice(0, 300); }
  const text = typeof reply === "string" ? reply : reply?.text ?? "";
  const parsed = error ? { ok: false, reason: "call_failed", detail: error } : parseV19AiOutput(ex.task, text);
  const s = parsed.ok ? scoreV19AiOutput(ex.gold, parsed.output) : zeroScore();
  rows.push({ id: ex.id, task: ex.task, ms: Date.now() - t0, valid: parsed.ok, invalidReason: parsed.ok ? null : `${parsed.reason}: ${parsed.detail}`, outTokens: reply?.outTokens ?? 0, ...s, reply: text.slice(0, 2000) });
  if (args.verbose) console.error(`${ex.id} ${ex.task} valid=${parsed.ok} score=${s.score} ${Date.now() - t0}ms`);
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (x) => Math.round(x * 1000) / 10;
const summarize = (rs) => ({
  n: rs.length, score: pct(mean(rs.map((r) => r.score))), pass: pct(mean(rs.map((r) => (r.pass ? 1 : 0)))),
  valid: pct(mean(rs.map((r) => (r.valid ? 1 : 0)))), hallucinationRate: pct(mean(rs.map((r) => (r.hallucinatedIds.length ? 1 : 0)))),
  medianMs: rs.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(rs.length / 2)] ?? 0,
});
const report = {
  label, backend, model, baseUrl: backend === "oracle" || backend === "baseline" ? null : baseUrl,
  data: args.data ?? "ml/v19-ai/data/test.jsonl", startedAt: new Date(started).toISOString(), wallSeconds: Math.round((Date.now() - started) / 1000),
  overall: summarize(rows), byTask: Object.fromEntries(V19_AI_TASKS.map((t) => [t, summarize(rows.filter((r) => r.task === t))])), rows,
};
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, `${label}.json`), JSON.stringify(report, null, 2) + "\n");
const o = report.overall, b = report.byTask;
console.log(`| ${model} | ${o.n} | ${o.score} | ${o.pass} | ${o.valid} | ${o.hallucinationRate} | ${b.risk_score.score} | ${b.policy_explain.score} | ${b.incident_rollback.score} | ${b.evidence_pack.score} | ${(o.medianMs / 1000).toFixed(1)}s |`);
