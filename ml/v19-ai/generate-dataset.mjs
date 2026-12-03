#!/usr/bin/env node
/**
 * V19 AI dataset generator — deterministic, $0, no network.
 *
 * Writes chat-format JSONL (system/user/assistant) plus a `gold` record per
 * example, for four deployment-governance tasks. Labels are computed by
 * V19's own rules: risk_score uses the product's real change-risk kernel
 * (lib/agents/changeRiskAssessor.ts); the other three use the rubric written
 * into the task's system prompt in lib/ai/v19ai/v19AiContract.ts.
 *
 * Usage:
 *   node ml/v19-ai/generate-dataset.mjs [--out ml/v19-ai/data] [--train 6000] [--val 200] [--test 400]
 *
 * Same arguments -> byte-identical files (seeded PRNG). A manifest with
 * SHA-256 hashes is written next to the data.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assessChangeRisk } from "../../lib/agents/changeRiskAssessor.ts";
import { V19_AI_CONTRACT_VERSION, V19_AI_TASKS, buildV19AiRequest } from "../../lib/ai/v19ai/v19AiContract.ts";

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const OUT = resolve(args.out ?? join(here, "data"));
const COUNTS = { train: Number(args.train ?? 6000), val: Number(args.val ?? 200), test: Number(args.test ?? 400) };
const SEEDS = { train: 19_001, val: 19_002, test: 19_003 };

// ------------------------------------------------------------------ PRNG
function rng(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const r = {
    next, int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)), chance: (p) => next() < p,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    sample: (arr, n) => { const c = [...arr]; const out = []; while (out.length < n && c.length) out.push(c.splice(Math.floor(next() * c.length), 1)[0]); return out; },
    id: (prefix) => `${prefix}-${1000 + Math.floor(next() * 9000)}`,
  };
  return r;
}

const SERVICES = ["checkout-api", "payments-api", "ledger-db", "kyc-service", "auth-gateway", "search-api", "catalog-service", "notifications", "recommendations", "billing-worker", "fraud-scoring", "orders-api", "inventory-db", "web-frontend", "mobile-bff", "reporting-etl", "session-cache", "pricing-engine", "shipping-api", "audit-log"];
const REGULATED = new Set(["payments-api", "ledger-db", "kyc-service", "billing-worker", "fraud-scoring", "audit-log"]);
const PEOPLE = ["amira.k", "ben.o", "chen.l", "dana.r", "eli.m", "fatima.s", "gus.t", "hana.y", "ivan.p", "jo.w", "kofi.a", "lena.v"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const sortIds = (a) => [...a].sort();
const json = (o) => JSON.stringify(o);

// ------------------------------------------------------------------ risk_score
const ACTION_PROSE = {
  deploy: ["Deploy version {v} of {s}", "Roll out build {v} to {s}", "Ship release {v} of {s}"],
  config_update: ["Change the connection-pool size in the {s} config", "Update timeout settings for {s}", "Edit the {s} runtime config file"],
  schema_migration: ["Run a schema migration on {s} that adds an index", "Migrate the {s} tables to the new column layout", "Apply database migration {v} to {s}"],
  iam_change: ["Grant the deploy role write access on {s}", "Change the IAM policy attached to {s}", "Rotate role trust for {s} to the new CI identity"],
  rotate_secret: ["Rotate the API signing secret used by {s}", "Replace the database password for {s}"],
  network_change: ["Change security-group rules in front of {s}", "Move {s} behind the new load balancer"],
  feature_flag: ["Turn on the new-checkout flag for {s}", "Raise the {s} experiment flag to 50% of users"],
  delete_resource: ["Delete the old replica used by {s}", "Remove the legacy queue attached to {s}"],
  rollback: ["Roll {s} back to the previous release"],
};
const SCOPE_TEXT = { single_resource: "one resource", single_service: "the whole service", multi_service: "several services", infrastructure_wide: "shared infrastructure" };

function makeTopology(r) {
  const names = r.sample(SERVICES, r.int(4, 8));
  const services = names.map((id, i) => ({
    id,
    tier: r.pick(["tier_0", "tier_1", "tier_1", "tier_2", "tier_2", "tier_3"]),
    regulated: REGULATED.has(id) && r.chance(0.85),
    dependsOn: i === 0 ? [] : r.sample(names.slice(0, i), r.int(0, Math.min(2, i))),
  }));
  return { services };
}

function riskExample(r) {
  const topology = makeTopology(r);
  const target = r.pick(topology.services);
  const actionKind = r.pick(Object.keys(ACTION_PROSE));
  const change = {
    id: r.id("CHG"), targetServiceId: target.id, actionKind,
    scope: r.pick(["single_resource", "single_service", "single_service", "multi_service", "infrastructure_wide"]),
    reversible: actionKind === "delete_resource" ? false : actionKind === "schema_migration" ? r.chance(0.3) : r.chance(0.8),
    touchesProd: r.chance(0.9),
  };
  const report = assessChangeRisk(change, topology);
  const prose = r.pick(ACTION_PROSE[actionKind]).replace("{s}", target.id).replace("{v}", `${r.int(1, 9)}.${r.int(0, 30)}.${r.int(0, 9)}`);
  const user = [
    `Proposed change ${change.id}: ${prose}.`,
    `Action kind: ${actionKind}. Scope: ${change.scope} (${SCOPE_TEXT[change.scope]}).`,
    `Environment: ${change.touchesProd ? "production" : "staging"}. Reversible without data loss: ${change.reversible ? "yes" : "no"}.`,
    "Service topology (service, tier, regulated, depends on):",
    ...topology.services.map((s) => `- ${s.id} | ${s.tier} | ${s.regulated ? "regulated" : "not regulated"} | ${s.dependsOn.length ? s.dependsOn.join(", ") : "nothing"}`),
  ].join("\n");
  const downstream = report.affectedServiceIds.length;
  const expected = {
    severity: report.severity, score: report.score, recommended_gate: report.recommendedGate,
    affected_services: sortIds(report.affectedServiceIds), regulated_reach: report.regulatedReach,
    rationale: `${actionKind.replaceAll("_", " ")} on ${target.id} (${target.tier}${target.regulated ? ", regulated" : ""}) across ${SCOPE_TEXT[change.scope]}` +
      `${change.touchesProd ? " in production" : " in staging"}, ${change.reversible ? "reversible" : "not reversible"}. ` +
      `${downstream === 0 ? "No downstream services depend on it." : `${downstream} downstream service(s) can be affected: ${sortIds(report.affectedServiceIds).join(", ")}.`}` +
      `${report.regulatedReach ? " A regulated service is in reach." : ""} Score ${report.score} is ${report.severity}, so V19 requires ${report.recommendedGate.replaceAll("_", " ")}.`,
  };
  return { task: "risk_score", user, expected, gold: { task: "risk_score", expected, knownIds: topology.services.map((s) => s.id) } };
}

// ------------------------------------------------------------------ policy_explain
const RULES = {
  "POL-TWO-APPROVALS": { text: "Production changes need approvals from at least 2 different people who are not the author.", fix: "Get a second approval from someone other than the author." },
  "POL-SEPARATION": { text: "The author of a change may not approve it.", fix: "Remove the author's own approval and get an independent reviewer." },
  "POL-CI-GREEN": { text: "The latest CI run for the change must have passed.", fix: "Fix the failing CI run and re-run it until it passes." },
  "POL-NO-CRITICAL-VULNS": { text: "The build may not contain open critical vulnerabilities.", fix: "Patch or upgrade the components with critical vulnerabilities and rescan." },
  "POL-FREEZE": { text: "No production changes while a change freeze is active.", fix: "Wait until the freeze ends, or request a documented freeze exception." },
  "POL-TICKET-REGULATED": { text: "Changes to regulated services must link an approved change ticket.", fix: "Link an approved change ticket to the change." },
  "POL-ROLLBACK-PLAN": { text: "Schema migrations must include a written rollback plan.", fix: "Add a rollback plan to the migration before deploying." },
  "POL-TIER0-WINDOW": { text: "Changes to tier_0 services may only run Monday-Thursday, 09:00-16:00 UTC.", fix: "Reschedule the change into the Monday-Thursday 09:00-16:00 UTC window." },
};

function policyExample(r) {
  const active = sortIds(r.sample(Object.keys(RULES), r.int(3, 6)));
  const author = r.pick(PEOPLE);
  const approvers = r.sample(PEOPLE, r.int(0, 3));
  if (r.chance(0.2) && !approvers.includes(author)) approvers.push(author);
  const f = {
    id: r.id("CHG"), service: r.pick(SERVICES), author, approvers,
    kind: r.pick(["deploy", "deploy", "config_update", "schema_migration"]),
    tier: r.pick(["tier_0", "tier_1", "tier_2"]),
    ci: r.chance(0.75) ? "passed" : "failed", criticalVulns: r.chance(0.75) ? 0 : r.int(1, 4),
    freeze: r.chance(0.2), ticket: r.chance(0.7) ? r.id("TKT") : null, rollbackPlan: r.chance(0.6),
    day: r.pick(DAYS), hour: r.int(0, 23),
  };
  f.regulated = REGULATED.has(f.service);
  const independent = new Set(f.approvers.filter((p) => p !== f.author));
  const fails = {
    "POL-TWO-APPROVALS": independent.size < 2,
    "POL-SEPARATION": f.approvers.includes(f.author),
    "POL-CI-GREEN": f.ci !== "passed",
    "POL-NO-CRITICAL-VULNS": f.criticalVulns > 0,
    "POL-FREEZE": f.freeze,
    "POL-TICKET-REGULATED": f.regulated && !f.ticket,
    "POL-ROLLBACK-PLAN": f.kind === "schema_migration" && !f.rollbackPlan,
    "POL-TIER0-WINDOW": f.tier === "tier_0" && !(["Mon", "Tue", "Wed", "Thu"].includes(f.day) && f.hour >= 9 && f.hour < 16),
  };
  const failed = active.filter((id) => fails[id]);
  const user = [
    "Active policy rules:",
    ...active.map((id) => `- ${id}: ${RULES[id].text}`),
    "",
    `Change ${f.id} (${f.kind}) to ${f.service} (${f.tier}, ${f.regulated ? "regulated" : "not regulated"}) in production.`,
    `Author: ${f.author}. Approvals: ${f.approvers.length ? f.approvers.join(", ") : "none"}.`,
    `Latest CI run: ${f.ci}. Open critical vulnerabilities: ${f.criticalVulns}. Change freeze active: ${f.freeze ? "yes" : "no"}.`,
    `Linked change ticket: ${f.ticket ?? "none"}. Rollback plan attached: ${f.rollbackPlan ? "yes" : "no"}.`,
    `Scheduled: ${f.day} ${String(f.hour).padStart(2, "0")}:00 UTC.`,
  ].join("\n");
  const expected = {
    verdict: failed.length ? "block" : "allow",
    failed_rules: failed,
    explanation: failed.length
      ? `V19 blocks ${f.id} because it breaks ${failed.length} active rule(s): ${failed.map((id) => `${id} (${RULES[id].text.replace(/\.$/, "").toLowerCase()})`).join("; ")}.`
      : `${f.id} meets all ${active.length} active rules (${active.join(", ")}), so V19 allows it to proceed through the normal deployment path.`,
    next_steps: failed.map((id) => RULES[id].fix),
  };
  return { task: "policy_explain", user, expected, gold: { task: "policy_explain", expected, knownIds: active } };
}

// ------------------------------------------------------------------ incident_rollback
function incidentExample(r) {
  const services = r.sample(SERVICES, r.int(2, 4));
  const changes = services.map((s) => {
    const kind = r.pick(["deploy", "deploy", "config_update", "schema_migration", "feature_flag"]);
    return { id: r.id("CHG"), service: s, kind, minutesBefore: r.pick([r.int(3, 30), r.int(31, 240)]), reversible: kind === "schema_migration" ? r.chance(0.2) : r.chance(0.9) };
  });
  const regressionOf = new Map();
  const metrics = services.map((s) => {
    const mode = r.pick(["none", "none", "minor", "severe", "severe"]);
    regressionOf.set(s, mode);
    const errBefore = Math.round(r.int(5, 60)) / 100; // 0.05%..0.6%
    const p95Before = r.int(80, 400);
    const errAfter = mode === "severe" ? Math.round(errBefore * r.int(4, 30) * 100) / 100 + 1 : mode === "minor" ? Math.round(errBefore * 150) / 100 : errBefore;
    const p95After = mode === "severe" ? p95Before * r.int(2, 5) : mode === "minor" ? Math.round(p95Before * 1.3) : p95Before + r.int(-10, 10);
    return { s, errBefore, errAfter, p95Before, p95After };
  });
  const qualifying = changes.filter((c) => regressionOf.get(c.service) !== "none" && c.minutesBefore <= 30).sort((a, b) => a.minutesBefore - b.minutesBefore);
  const suspect = qualifying[0];
  const anySevere = [...regressionOf.values()].includes("severe");
  const anyMinor = [...regressionOf.values()].includes("minor");
  let action, confidence, reasoning;
  if (suspect) {
    const severe = regressionOf.get(suspect.service) === "severe";
    action = severe ? (suspect.reversible ? "rollback" : "roll_forward") : "monitor";
    confidence = severe ? "high" : "medium";
    reasoning = `${suspect.id} (${suspect.kind} on ${suspect.service}) finished ${suspect.minutesBefore} min before the incident and ${suspect.service} regressed ${severe ? "badly" : "slightly"}. ` +
      (severe ? (suspect.reversible ? "It is reversible, so roll it back." : "It is not reversible, so roll forward with a fix instead of rolling back.") : "The regression is minor, so keep it in place and monitor.");
  } else if (anySevere || anyMinor) {
    action = anySevere ? "hold" : "monitor";
    confidence = "low";
    reasoning = `Metrics regressed${anySevere ? " badly" : " slightly"}, but no change on a regressed service finished within 30 minutes before the incident. ` +
      (anySevere ? "Pause further deploys and investigate other causes." : "Keep monitoring; no change is implicated.");
  } else {
    action = "monitor"; confidence = "low";
    reasoning = "No service shows a regression after the recent changes, so no change is implicated. Keep monitoring.";
  }
  const user = [
    `Incident INC-${r.int(100, 999)} opened at 14:00 UTC: customers report errors.`,
    "Changes that finished before the incident:",
    ...changes.map((c) => `- ${c.id}: ${c.kind} on ${c.service}, finished ${c.minutesBefore} min before the incident, ${c.reversible ? "reversible" : "not reversible"}`),
    "Metrics (30 min before -> now):",
    ...metrics.map((m) => `- ${m.s}: error rate ${m.errBefore}% -> ${m.errAfter}%, p95 latency ${m.p95Before}ms -> ${m.p95After}ms`),
  ].join("\n");
  const expected = { suspect_change_id: suspect ? suspect.id : "none", action, confidence, reasoning };
  return { task: "incident_rollback", user, expected, gold: { task: "incident_rollback", expected, knownIds: changes.map((c) => c.id) } };
}

// ------------------------------------------------------------------ evidence_pack
const CONTROL_KINDS = {
  approval_before_deploy: "At least one person other than the author approved the change before it was deployed.",
  segregation: "Nobody approved their own change, and the deployer is not the author.",
  testing: "A test run for the change passed.",
  deploy_record: "A deployment record shows who deployed and when.",
  code_review: "Someone other than the author reviewed the code.",
  vuln_scan: "A vulnerability scan of the build shows zero critical findings.",
  change_record: "A change ticket documents the impact and a back-out plan.",
  rollback_plan: "A documented rollback (back-out) plan exists.",
};
const FRAMEWORKS = {
  "SOX ITGC": { "SOX-CM-1": "approval_before_deploy", "SOX-CM-2": "segregation", "SOX-CM-3": "testing", "SOX-CM-4": "deploy_record" },
  "PCI DSS 4.0": { "PCI-6.5.1": "change_record", "PCI-6.2.3": "code_review", "PCI-11.3.1": "vuln_scan", "PCI-6.5.2": "approval_before_deploy" },
  "DORA": { "DORA-9.4-APPROVAL": "approval_before_deploy", "DORA-9.4-TEST": "testing", "DORA-12-ROLLBACK": "rollback_plan", "DORA-9.4-RECORD": "deploy_record" },
};

function evidenceExample(r) {
  const framework = r.pick(Object.keys(FRAMEWORKS));
  const controls = FRAMEWORKS[framework];
  const author = r.pick(PEOPLE);
  const others = PEOPLE.filter((p) => p !== author);
  const deployAt = r.int(10, 17);
  const items = [];
  let n = 1;
  const add = (kind, text, facts) => items.push({ id: `EV-${n++}`, kind, text, ...facts });
  for (let i = 0, k = r.int(0, 2); i < k; i++) {
    const by = r.chance(0.8) ? r.pick(others) : author;
    const at = r.chance(0.8) ? r.int(8, deployAt - 1) : r.int(deployAt + 1, 19);
    add("approval", `Approval by ${by} at ${at}:00 UTC`, { by, at });
  }
  if (r.chance(0.8)) { const status = r.chance(0.8) ? "passed" : "failed"; add("test_run", `CI test run #${r.int(100, 999)}: ${status}`, { status }); }
  if (r.chance(0.7)) { const by = r.chance(0.85) ? r.pick(others) : author; add("code_review", `Pull request review approved by ${by}`, { by }); }
  if (r.chance(0.7)) { const critical = r.chance(0.75) ? 0 : r.int(1, 3); add("scan", `Vulnerability scan: ${critical} critical, ${r.int(0, 9)} high`, { critical }); }
  if (r.chance(0.7)) { const impact = r.chance(0.85), backout = r.chance(0.7); add("ticket", `Change ticket ${r.id("TKT")}: impact ${impact ? "documented" : "missing"}, back-out plan ${backout ? "documented" : "missing"}`, { impact, backout }); }
  let deployer = null;
  if (r.chance(0.85)) { deployer = r.chance(0.85) ? r.pick(others) : author; add("deploy_log", `Deployment log: deployed by ${deployer} at ${deployAt}:00 UTC`, { by: deployer }); }
  const ofKind = (k) => items.filter((e) => e.kind === k);
  const evaluate = (kind) => {
    const approvals = ofKind("approval");
    switch (kind) {
      case "approval_before_deploy": return approvals.filter((a) => a.by !== author && a.at < deployAt).map((e) => e.id);
      case "segregation": {
        const log = ofKind("deploy_log")[0];
        const independent = approvals.filter((a) => a.by !== author);
        if (!log || log.by === author || approvals.some((a) => a.by === author) || independent.length === 0) return [];
        return [...independent.map((e) => e.id), log.id];
      }
      case "testing": return ofKind("test_run").filter((e) => e.status === "passed").map((e) => e.id);
      case "deploy_record": return ofKind("deploy_log").map((e) => e.id);
      case "code_review": return ofKind("code_review").filter((e) => e.by !== author).map((e) => e.id);
      case "vuln_scan": return ofKind("scan").filter((e) => e.critical === 0).map((e) => e.id);
      case "change_record": return ofKind("ticket").filter((e) => e.impact && e.backout).map((e) => e.id);
      case "rollback_plan": return ofKind("ticket").filter((e) => e.backout).map((e) => e.id);
    }
  };
  const result = Object.entries(controls).map(([control_id, kind]) => {
    const refs = sortIds(evaluate(kind));
    return { control_id, status: refs.length ? "met" : "gap", evidence_refs: refs };
  });
  const gaps = result.filter((c) => c.status === "gap").map((c) => c.control_id);
  const changeId = r.id("CHG");
  const user = [
    `Framework: ${framework}. Change ${changeId} authored by ${author}, deployed at ${deployAt}:00 UTC.`,
    "Controls:",
    ...Object.entries(controls).map(([id, kind]) => `- ${id}: ${CONTROL_KINDS[kind]}`),
    "Evidence collected by V19:",
    ...(items.length ? items.map((e) => `- ${e.id}: ${e.text}`) : ["- (no evidence collected)"]),
  ].join("\n");
  const expected = {
    controls: result, gaps,
    summary: gaps.length
      ? `${changeId} meets ${result.length - gaps.length} of ${result.length} ${framework} controls. Gaps: ${gaps.join(", ")}. Collect the missing evidence before the audit period closes.`
      : `${changeId} meets all ${result.length} ${framework} controls with the cited evidence.`,
  };
  return { task: "evidence_pack", user, expected, gold: { task: "evidence_pack", expected, knownIds: Object.keys(controls), evidenceIds: items.map((e) => e.id) } };
}

// ------------------------------------------------------------------ write
const MAKERS = { risk_score: riskExample, policy_explain: policyExample, incident_rollback: incidentExample, evidence_pack: evidenceExample };

function buildSplit(split) {
  const r = rng(SEEDS[split]);
  const lines = [];
  for (let i = 0; i < COUNTS[split]; i++) {
    const task = V19_AI_TASKS[i % V19_AI_TASKS.length];
    const ex = MAKERS[task](r);
    const req = buildV19AiRequest(task, ex.user);
    lines.push(json({
      id: `${split}-${String(i).padStart(5, "0")}`, task, contract: V19_AI_CONTRACT_VERSION,
      messages: [{ role: "system", content: req.system }, { role: "user", content: req.user }, { role: "assistant", content: json(ex.expected) }],
      gold: ex.gold,
    }));
  }
  return lines.join("\n") + "\n";
}

mkdirSync(OUT, { recursive: true });
const manifest = { contract: V19_AI_CONTRACT_VERSION, generator: "ml/v19-ai/generate-dataset.mjs", seeds: SEEDS, counts: COUNTS, files: {} };
for (const split of ["train", "val", "test"]) {
  if (!COUNTS[split]) continue;
  const body = buildSplit(split);
  writeFileSync(join(OUT, `${split}.jsonl`), body);
  manifest.files[`${split}.jsonl`] = { examples: COUNTS[split], bytes: Buffer.byteLength(body), sha256: createHash("sha256").update(body).digest("hex") };
}
writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify(manifest, null, 2));
