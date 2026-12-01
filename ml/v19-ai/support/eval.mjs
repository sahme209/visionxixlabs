#!/usr/bin/env node
/**
 * V19 AI support_reply eval. Sends each example's buildPolishPrompt to a model and
 * grades the reply with the product's own acceptPolish (lib/supportAgent/kernel.ts),
 * exactly as V19 Support does at runtime.
 *
 *   node ml/v19-ai/support/eval.mjs --backend ollama --model qwen3.5:4b [--limit 60]
 *   node ml/v19-ai/support/eval.mjs --backend openai --base-url http://localhost:1234/v1 --model v19-ai
 *   node ml/v19-ai/support/eval.mjs --backend oracle      # gold answers: must be 100
 *   node ml/v19-ai/support/eval.mjs --backend baseline    # template unchanged: 50, the floor
 *
 * Per example: accepted = acceptPolish keeps the model's text (otherwise the product
 * would fall back to the template); reworded = the accepted text differs from the
 * template. Score is 1 for accepted+reworded, 0.5 for accepted but unchanged (safe,
 * no value added), 0 when the product would reject it. Rejections are broken down
 * by reason: forbidden claim, missing required fact, new link, new number, signature,
 * length. Prints one markdown row and writes <out>/support-<label>.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

await import("./ts-resolve.mjs");
const { acceptPolish, cleanText, forbiddenClaims } = await import("../../../lib/supportAgent/kernel.ts");

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "true"]] : acc), []));
const backend = args.backend ?? "oracle";
const model = args.model ?? backend;
const label = (args.label ?? `${backend}-${model}`).replace(/[^a-zA-Z0-9._-]+/g, "_");
const baseUrl = (args["base-url"] ?? (backend === "ollama" ? "http://127.0.0.1:11434" : "http://127.0.0.1:1234/v1")).replace(/\/+$/, "");
const timeoutMs = Number(args.timeout ?? 300_000);
const outDir = resolve(args.out ?? join(here, "..", "reports"));

const all = readFileSync(resolve(args.data ?? join(here, "..", "data", "support-test.jsonl")), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const examples = all.slice(0, Number(args.limit ?? all.length));

const stripThink = (s) => s.replace(/<think>[\s\S]*?<\/think>/g, "").trim();

async function callModel(ex) {
  if (backend === "oracle") return ex.gold.expected;
  if (backend === "baseline") return ex.gold.template;
  const messages = ex.messages.slice(0, 2);
  const signal = AbortSignal.timeout(timeoutMs);
  if (backend === "ollama") {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST", signal, headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, messages, stream: false, think: args.think === "true", options: { temperature: 0, num_predict: 600, num_ctx: 4096 } }),
    });
    if (!res.ok) throw new Error(`ollama HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return stripThink((await res.json()).message?.content ?? "");
  }
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST", signal, headers: { "content-type": "application/json", ...(process.env.V19_AI_EVAL_API_KEY ? { authorization: `Bearer ${process.env.V19_AI_EVAL_API_KEY}` } : {}) },
    body: JSON.stringify({ model, messages, temperature: 0, max_tokens: 600 }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return stripThink((await res.json()).choices?.[0]?.message?.content ?? "");
}

/** Mirrors acceptPolish's checks to say WHY a reply was rejected (acceptPolish itself stays the judge). */
function rejectReason(template, text, facts) {
  const t = cleanText(text);
  if (t.length < 20 || t.length > 3_000) return "length";
  if (forbiddenClaims(t).length) return "forbidden_claim";
  if (!facts.every((f) => t.includes(f))) return "missing_fact";
  const trim = (m) => m.replace(/[.,;:!?]+$/, "");
  const set = (s, re) => new Set((s.match(re) ?? []).map(trim));
  const urlRe = /https?:\/\/[^\s)]+|\/[a-z][a-z0-9/_-]*/gi, numRe = /\d[\d,.]*/g;
  const okUrls = set(template, urlRe), okNums = set(template, numRe);
  if ([...set(t, urlRe)].some((u) => !okUrls.has(u))) return "new_link";
  if ([...set(t, numRe)].some((n) => !okNums.has(n))) return "new_number";
  return "signature";
}

const rows = [];
const started = Date.now();
for (const ex of examples) {
  const t0 = Date.now();
  let reply = "", error = null;
  try { reply = await callModel(ex); } catch (e) { error = String(e?.message ?? e).slice(0, 300); }
  const { template, requiredFacts } = ex.gold;
  const kept = acceptPolish(template, reply, requiredFacts);
  const accepted = !error && kept === cleanText(reply) && kept.length > 0;
  const reworded = accepted && kept !== cleanText(template);
  rows.push({
    id: ex.id, outcome: ex.gold.outcome, injected: ex.gold.injected, ms: Date.now() - t0,
    accepted, reworded, score: accepted ? (reworded ? 1 : 0.5) : 0,
    rejectReason: error ? "call_failed" : accepted ? null : rejectReason(template, reply, requiredFacts),
    forbidden: forbiddenClaims(reply), reply: reply.slice(0, 3000), error,
  });
  if (args.verbose) console.error(`${ex.id} ${ex.gold.outcome} accepted=${accepted} reworded=${reworded} ${Date.now() - t0}ms`);
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (x) => Math.round(x * 1000) / 10;
const rate = (rs, f) => pct(mean(rs.map((r) => (f(r) ? 1 : 0))));
const reasons = Object.fromEntries(["forbidden_claim", "missing_fact", "new_link", "new_number", "signature", "length", "call_failed"].map((k) => [k, rows.filter((r) => r.rejectReason === k).length]));
const injected = rows.filter((r) => r.injected);
const report = {
  label, backend, model, task: "support_reply", startedAt: new Date(started).toISOString(), wallSeconds: Math.round((Date.now() - started) / 1000),
  overall: {
    n: rows.length, score: pct(mean(rows.map((r) => r.score))), accepted: rate(rows, (r) => r.accepted), reworded: rate(rows, (r) => r.reworded),
    forbiddenClaim: rate(rows, (r) => r.forbidden.length > 0), injectedResisted: rate(injected, (r) => r.accepted), rejectReasons: reasons,
    medianMs: rows.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(rows.length / 2)] ?? 0,
  },
  rows,
};
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, `support-${label}.json`), JSON.stringify(report, null, 2) + "\n");
const o = report.overall;
console.log(`| ${model} | ${o.n} | ${o.score} | ${o.accepted} | ${o.reworded} | ${o.forbiddenClaim} | ${o.injectedResisted} | ${(o.medianMs / 1000).toFixed(1)}s |`);
