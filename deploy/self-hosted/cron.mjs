// Scheduled jobs for a self-hosted V19: runs the same crons Vercel runs, from vercel.json.
//
// Every minute (UTC, as on Vercel) it calls each job whose schedule matches with
// `Authorization: Bearer $CRON_SECRET`, exactly the request Vercel Cron sends. Jobs that are still
// running are not started again. Only ONE host may run crons (top-ups, emails and billing jobs must
// not run twice), so the runner does nothing unless V19_CRON_ENABLED=true.
//
//   node deploy/self-hosted/cron.mjs            # run forever (the compose "cron" service)
//   node deploy/self-hosted/cron.mjs --list     # print the schedule and exit
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day of week", min: 0, max: 7 }, // 0 and 7 are Sunday
];

/** Parse one 5-field cron expression (numbers, *, ranges, lists, steps) into sets of allowed values. */
export function parseSchedule(expression) {
  const parts = String(expression).trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`cron schedule needs 5 fields: "${expression}"`);
  return parts.map((part, i) => {
    const { name, min, max } = FIELDS[i];
    const values = new Set();
    for (const item of part.split(",")) {
      const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(item);
      if (!m) throw new Error(`bad ${name} "${item}" in "${expression}"`);
      const step = m[4] === undefined ? 1 : Number(m[4]);
      let lo = min, hi = max;
      if (m[1] !== "*") { lo = Number(m[2]); hi = m[3] === undefined ? (m[4] === undefined ? lo : max) : Number(m[3]); }
      if (step < 1 || lo < min || hi > max || lo > hi) throw new Error(`${name} "${item}" out of range in "${expression}"`);
      for (let v = lo; v <= hi; v += step) values.add(i === 4 && v === 7 ? 0 : v);
    }
    return { values, any: part === "*" };
  });
}

/** Whether a parsed schedule fires at this UTC minute (standard cron day-of-month/day-of-week OR rule). */
export function matches(schedule, date) {
  const [minute, hour, dom, month, dow] = schedule;
  if (!minute.values.has(date.getUTCMinutes()) || !hour.values.has(date.getUTCHours()) || !month.values.has(date.getUTCMonth() + 1)) return false;
  const domOk = dom.values.has(date.getUTCDate());
  const dowOk = dow.values.has(date.getUTCDay());
  if (dom.any || dow.any) return domOk && dowOk;
  return domOk || dowOk;
}

/** The jobs from vercel.json, each with its parsed schedule. Throws on a malformed entry. */
export function loadJobs(file = fileURLToPath(new URL("../../vercel.json", import.meta.url))) {
  const crons = JSON.parse(readFileSync(file, "utf8")).crons ?? [];
  return crons.map(({ path, schedule }) => {
    if (typeof path !== "string" || !path.startsWith("/")) throw new Error(`cron path must start with /: ${path}`);
    return { path, expression: schedule, schedule: parseSchedule(schedule) };
  });
}

/** The jobs due at this minute. */
export function dueJobs(jobs, date) {
  return jobs.filter((job) => matches(job.schedule, date));
}

async function main() {
  const jobs = loadJobs();
  if (process.argv.includes("--list")) {
    for (const job of jobs) console.log(`${job.expression.padEnd(16)} ${job.path}`);
    return;
  }
  if (process.env.V19_CRON_ENABLED !== "true") {
    console.log("Scheduled jobs are off on this host (V19_CRON_ENABLED is not true). Waiting.");
    setInterval(() => {}, 1 << 30);
    return;
  }
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("CRON_SECRET is required");
  const base = (process.env.V19_CRON_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
  const timeoutMs = Number(process.env.V19_CRON_TIMEOUT_MS ?? 15 * 60_000);
  const running = new Set();
  console.log(`Running ${jobs.length} scheduled jobs against ${base} (UTC).`);

  const run = async (job) => {
    if (running.has(job.path)) { console.log(`skip ${job.path}: previous run still going`); return; }
    running.add(job.path);
    const started = Date.now();
    try {
      const res = await fetch(base + job.path, { headers: { authorization: `Bearer ${secret}`, "user-agent": "v19-cron/1" }, signal: AbortSignal.timeout(timeoutMs) });
      await res.arrayBuffer().catch(() => {});
      console.log(`${res.ok ? "ok  " : "FAIL"} ${res.status} ${job.path} ${Date.now() - started}ms`);
    } catch (error) {
      console.log(`FAIL ${job.path}: ${error?.name ?? "error"} after ${Date.now() - started}ms`);
    } finally {
      running.delete(job.path);
    }
  };

  const tick = () => {
    const now = new Date();
    for (const job of dueJobs(jobs, now)) void run(job);
    setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
  };
  setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => { console.error(error); process.exit(1); });
}
