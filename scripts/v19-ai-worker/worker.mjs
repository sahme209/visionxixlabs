#!/usr/bin/env node
/**
 * V19 AI worker. `fetch <file>` asks visionxixlabs.com for writing jobs; `answer <file>` runs each
 * through the local Ollama model and posts the answers back. Authenticates with the GitHub Actions
 * OIDC token (audience v19-ai-worker); there is no stored secret. Job text is data for the model,
 * never commands for this script.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const SITE = process.env.V19_SITE ?? "https://visionxixlabs.com";
const MODEL = process.env.V19_AI_MODEL ?? "v19-ai";
const OLLAMA = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";

async function oidcToken() {
  const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, bearer = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !bearer) throw new Error("No GitHub OIDC token available (needs permissions: id-token: write).");
  const res = await fetch(`${url}&audience=v19-ai-worker`, { headers: { Authorization: `Bearer ${bearer}` } });
  if (!res.ok) throw new Error(`OIDC token request failed: HTTP ${res.status}`);
  return (await res.json()).value;
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

async function fetchJobs(file) {
  const res = await fetch(`${SITE}/api/v19-ai/jobs`, { headers: { Authorization: `Bearer ${await oidcToken()}` } });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) { console.log(`No jobs (HTTP ${res.status} ${body?.error ?? ""}).`); output("count", "0"); return; }
  const jobs = Array.isArray(body.data?.jobs) ? body.data.jobs : [];
  writeFileSync(file, JSON.stringify(jobs));
  console.log(`${jobs.length} job(s) waiting.`);
  output("count", String(jobs.length));
}

async function answer(file) {
  const jobs = JSON.parse(readFileSync(file, "utf8"));
  const results = [];
  for (const job of jobs) {
    let text = null;
    try {
      const res = await fetch(`${OLLAMA}/v1/chat/completions`, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(15 * 60_000),
        body: JSON.stringify({ model: MODEL, temperature: 0.5, max_tokens: Math.min(Number(job.maxTokens) || 500, 2_500), messages: [{ role: "system", content: String(job.system) }, { role: "user", content: String(job.user) }] }),
      });
      if (res.ok) text = (await res.json()).choices?.[0]?.message?.content ?? null;
      else console.log(`Job ${job.id}: model HTTP ${res.status}`);
    } catch (e) { console.log(`Job ${job.id}: ${e.message}`); }
    results.push({ id: String(job.id), answer: typeof text === "string" ? text.slice(0, 60_000) : null });
    console.log(`Job ${job.id} (${job.channel}): ${text ? `${text.length} characters` : "no answer"}`);
  }
  const res = await fetch(`${SITE}/api/v19-ai/jobs`, { method: "POST", headers: { Authorization: `Bearer ${await oidcToken()}`, "Content-Type": "application/json" }, body: JSON.stringify({ results }) });
  const body = await res.json().catch(() => null);
  console.log(res.ok ? `Sent ${results.length}; ${body?.data?.used ?? 0} passed the website's checks and were used.` : `Sending failed: HTTP ${res.status}`);
  if (!res.ok) process.exitCode = 1;
}

const [cmd, file] = process.argv.slice(2);
if (cmd === "fetch") await fetchJobs(file);
else if (cmd === "answer") await answer(file);
else { console.error("usage: worker.mjs fetch|answer <file>"); process.exit(2); }
