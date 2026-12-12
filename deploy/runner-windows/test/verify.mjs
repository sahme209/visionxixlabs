// Checks what the Windows runner reported against each deploy's expectation, reading outputs with V19's own
// outputsFromLog. Exits 1 on any difference.
//   node --experimental-strip-types --import ./alias-loader.mjs verify.mjs <results.json>
import { readFileSync } from "node:fs";
import { outputsFromLog } from "../../../lib/runnerDeploy/runnerDeployKernel.ts";
import { serverPlatform } from "../../../lib/runnerDeploy/windowsSteps.ts";

const results = JSON.parse(readFileSync(process.argv[2], "utf8"));
const problems = [];
const fail = (text) => problems.push(text);

if (!results.enrolled) fail("the runner never enrolled");
const facts = results.facts.filter(Boolean);
if (!facts.length || facts.some((f) => serverPlatform(f) !== "windows")) fail(`facts don't say Windows: ${JSON.stringify(facts[0])}`);

for (const [jobId, job] of Object.entries(results.jobs)) {
  const want = job.expect;
  const done = job.done;
  const say = (t) => fail(`${jobId}: ${t}`);
  if (!done) { say("never finished"); continue; }
  if (done.status !== want.status) say(`ended ${done.status}${done.reason ? ` (${done.reason})` : ""}, expected ${want.status}\n${job.log.slice(-3000)}`);
  if (want.reason && done.reason !== want.reason) say(`reason ${done.reason}, expected ${want.reason}`);
  if (want.withinSeconds && (done.at - job.claimedAt) / 1000 > want.withinSeconds) say(`took ${Math.round((done.at - job.claimedAt) / 1000)}s, expected at most ${want.withinSeconds}s`);
  if (want.failedStep !== undefined) {
    const first = (job.steps ?? []).findIndex((s) => s.status === "failed" || s.status === "timed_out");
    if (first !== want.failedStep) say(`first failed step ${first}, expected ${want.failedStep}`);
  }
  if (want.log && !job.log.includes(want.log)) say(`log lacks "${want.log}"`);
  if (job.log.includes("s3cr3t-deploy-value-7781")) say("a secret value reached the log unmasked");
  if (want.status === "succeeded" && !job.log.includes("with token ***")) say("the masked secret line is missing");
  const outputs = new Map(outputsFromLog(null, job.log, true));
  for (const name of want.outputs ?? []) if (!outputs.has(name)) say(`no output ${name}`);
  console.log(`${jobId}: ${done.status}${done.reason ? ` (${done.reason})` : ""} in ${Math.round((done.at - job.claimedAt) / 1000)}s, steps ${(job.steps ?? []).map((s) => s.status).join(", ")}`);
}
if (Object.keys(results.jobs).length < 7) fail(`only ${Object.keys(results.jobs).length} of 7 deploys were claimed`);

if (problems.length) { console.error(problems.join("\n\n")); process.exit(1); }
console.log("every deploy ended as expected");
