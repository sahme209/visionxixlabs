/**
 * Generates a GitHub Actions workflow that runs a workspace's deployment checks in the
 * customer's own CI (pure, no I/O). V19 never runs checks; this file is reviewed and merged by
 * the customer like any other change. Values are inserted only as JSON-quoted env values, never
 * into shell text, and every input has already passed the strict per-kind validation.
 */
import type { CheckKind, CheckStage } from "./deploymentChecks";

/** infracost/actions/setup at release v5.0.1, verified 2026-11-28. */
export const INFRACOST_SETUP = "infracost/actions/setup@a5783eb98adc93aa7a0049fce0abb06fdd30770a";

/** Open Policy Agent Conftest v0.71.1 (linux x86_64), checksum from its published checksums.txt, verified 2026-11-29. */
export const CONFTEST = { version: "0.71.1", sha256: "c3f6b2a753bd56e377a1e51a95ae3e057f926f2e9139f7d5b5dfbbaf810f7985" } as const;

export const CHECK_WORKFLOW_PATH = ".github/workflows/v19-deployment-checks.yml";

export interface GeneratableCheck { key: string; name: string; kind: CheckKind; stage: CheckStage; mode: "blocking" | "advisory"; enabled: boolean; version: number; spec: Record<string, unknown> }
export interface GeneratedWorkflow { path: string; yaml: string; included: string[]; skipped: Array<{ key: string; reason: string }> }

const q = (v: unknown) => JSON.stringify(String(v));
const jobId = (key: string) => `check_${key.replace(/-/g, "_")}`;

function job(c: GeneratableCheck): string[] | { skip: string } {
  const head = [
    `  ${jobId(c.key)}:`,
    `    name: ${q(`${c.name} (${c.stage}, ${c.mode})`)}`,
    `    if: inputs.stage == '${c.stage}' || inputs.stage == 'all'`, // stage is a closed enum; Actions string literals need single quotes
    `    runs-on: ubuntu-latest`,
    `    timeout-minutes: 15`,
    ...(c.mode === "advisory" ? [`    continue-on-error: true`] : []),
    `    env:`,
    `      V19_CHECK_KEY: ${q(c.key)}`,
    `      V19_CHECK_VERSION: ${q(c.version)}`,
    // Job-level so the report step's \`if\` can see whether it is configured (step env is not visible there).
    "      V19_API_KEY: ${{ secrets.V19_API_KEY }}",
  ];
  const s = c.spec;
  switch (c.kind) {
    case "smoke_test":
      return [...head,
        `      CHECK_URL: ${q(s.url)}`, `      EXPECT_STATUS: ${q(s.expectStatus)}`, `      MAX_LATENCY_MS: ${q(s.maxLatencyMs)}`,
        `    steps:`,
        `      - name: Probe`,
        `        run: |`,
        `          set -euo pipefail`,
        `          out=$(curl -sS -o /dev/null --max-time 30 -w '%{http_code} %{time_total}' "$CHECK_URL")`,
        `          code=\${out% *}; secs=\${out#* }`,
        `          ms=$(awk -v s="$secs" 'BEGIN { printf "%d", s * 1000 }')`,
        `          echo "status=$code latency_ms=$ms"`,
        `          test "$code" = "$EXPECT_STATUS" || { echo "::error::Expected $EXPECT_STATUS, got $code"; exit 1; }`,
        `          test "$ms" -le "$MAX_LATENCY_MS" || { echo "::error::Latency $ms ms above $MAX_LATENCY_MS ms"; exit 1; }`];
    case "custom_script":
      if (s.runner !== "github_actions") return { skip: "runs on your own runner; add it to that runner's pipeline" };
      return [...head, `      SCRIPT_PATH: ${q(s.scriptPath)}`,
        `    steps:`,
        `      - uses: actions/checkout@v4`,
        `        with:`,
        `          persist-credentials: false`,
        `      - name: Run script`,
        `        run: bash "$SCRIPT_PATH"`];
    case "marketplace_action": {
      const secrets = Array.isArray(s.secrets) ? (s.secrets as string[]).filter((n) => /^[A-Z][A-Z0-9_]{0,63}$/.test(n)) : [];
      const inputs = (s.inputs as string[]).map((line) => { const i = line.indexOf("="); return `          ${line.slice(0, i)}: ${q(line.slice(i + 1))}`; });
      return [...head,
        `    steps:`,
        `      - uses: actions/checkout@v4`,
        `        with:`,
        `          persist-credentials: false`,
        `      - name: ${q(`Run ${String(s.action)}`)}`,
        `        uses: ${String(s.action)}@${String(s.commit)}`,
        ...(inputs.length ? [`        with:`, ...inputs] : []),
        ...(secrets.length ? [`        env:`, ...secrets.map((n) => `          ${n}: \${{ secrets.${n} }}`)] : [])];
    }
    case "cost_estimate":
      return [...head, `      COST_PATH: ${q(s.path)}`,
        `    steps:`,
        `      - uses: actions/checkout@v4`,
        `        with:`,
        `          persist-credentials: false`,
        `      - uses: ${INFRACOST_SETUP}`,
        `        with:`,
        "          api-key: ${{ secrets.INFRACOST_API_KEY }}",
        `      - name: Estimate monthly cost`,
        `        run: |`,
        `          set -euo pipefail`,
        `          infracost breakdown --path "$COST_PATH" --format json --out-file "$RUNNER_TEMP/infracost.json"`,
        `          cost=$(jq -r '.totalMonthlyCost // empty' "$RUNNER_TEMP/infracost.json")`,
        `          echo "Estimated monthly cost: $cost USD"`,
        `          echo "V19_MONTHLY_COST_USD=$cost" >> "$GITHUB_ENV"`];
    case "migration_dry_run":
      return { skip: `runs in its own workflow (${String(s.workflowPath)}, job ${String(s.job)}) so its database access stays separate; start it there for this stage` };
    case "health_check":
      return { skip: "evaluated by your monitoring; report its result with POST /api/v1/checks/results" };
    case "manual_checklist":
      return { skip: "confirmed by a person in V19, not in CI" };
    case "resilience_experiment":
      return { skip: `run with ${String(s.tool)} (${String(s.experiment)}) under your own safeguards; report the outcome with POST /api/v1/checks/results` };
    case "supply_chain":
      return { skip: `verified by ${String(s.verifier)} in your build pipeline (${String(s.evidence).replaceAll("_", " ")}); report pass or fail with POST /api/v1/checks/results` };
    case "migration_safety":
      return [...head, `      MIGRATIONS_PATH: ${q(s.path)}`,
        `    steps:`,
        `      - uses: actions/checkout@v4`,
        `        with:`,
        `          persist-credentials: false`,
        `          fetch-depth: 0`,
        `      - name: Collect the migrations this change adds`,
        `        run: |`,
        `          set -euo pipefail`,
        "          base=${GITHUB_BASE_REF:+origin/$GITHUB_BASE_REF}",
        "          base=${base:-HEAD~1}",
        `          git diff --name-only --diff-filter=A "$base"...HEAD -- "$MIGRATIONS_PATH" | grep -E '\\.sql$' > "$RUNNER_TEMP/migrations.txt" || true`,
        `          python3 - <<'PY' > "$RUNNER_TEMP/migrations.json"`,
        `          import json, os`,
        `          paths = [p for p in open(os.environ["RUNNER_TEMP"] + "/migrations.txt").read().split("\\n") if p]`,
        `          print(json.dumps([{"path": p, "sql": open(p, encoding="utf-8").read()} for p in paths[:50]]))`,
        `          PY`,
        `          echo "Migrations added: $(wc -l < "$RUNNER_TEMP/migrations.txt")"`];
    case "policy_conftest":
      return [...head, `      POLICY_PATH: ${q(s.policyPath)}`, `      POLICY_TARGETS: ${q((s.targets as string[]).join("\n"))}`, `      POLICY_NAMESPACE: ${q(s.namespace ?? "")}`,
        `      CONFTEST_VERSION: ${q(CONFTEST.version)}`, `      CONFTEST_SHA256: ${q(CONFTEST.sha256)}`,
        `    steps:`,
        `      - uses: actions/checkout@v4`,
        `        with:`,
        `          persist-credentials: false`,
        `      - name: Install Conftest (checksum verified)`,
        `        run: |`,
        `          set -euo pipefail`,
        `          curl -fsSL -o "$RUNNER_TEMP/conftest.tgz" "https://github.com/open-policy-agent/conftest/releases/download/v\${CONFTEST_VERSION}/conftest_\${CONFTEST_VERSION}_Linux_x86_64.tar.gz"`,
        `          echo "$CONFTEST_SHA256  $RUNNER_TEMP/conftest.tgz" | sha256sum -c -`,
        `          tar -xzf "$RUNNER_TEMP/conftest.tgz" -C "$RUNNER_TEMP" conftest`,
        `      - name: Evaluate policies`,
        `        run: |`,
        `          set -euo pipefail`,
        `          mapfile -t targets <<< "$POLICY_TARGETS"`,
        "          args=(test --policy \"$POLICY_PATH\" --no-color)",
        "          if [ -n \"$POLICY_NAMESPACE\" ]; then args+=(--namespace \"$POLICY_NAMESPACE\"); fi",
        `          "$RUNNER_TEMP/conftest" "\${args[@]}" -- "\${targets[@]}"`];
    case "artifact_digest":
      return { skip: `reported by each environment's deploy job with the digest of ${s.image ? String(s.image) : "the build"} it deployed: POST /api/v1/checks/results with artifactDigest and environmentSlug` };
    case "security_scan":
      return { skip: `reported by ${String(s.tool)} in your pipeline: report with POST /api/v1/checks/results and include findings { critical, high } so V19 applies the limits (at most ${String(s.maxCritical)} critical, ${String(s.maxHigh)} high)` };
    case "code_coverage":
      return { skip: `reported by ${String(s.tool)} in your pipeline: report with POST /api/v1/checks/results and include coverage { linePercent } so V19 applies the minimum (${String(s.minLinePercent)}% of lines${s.maxDropPercent !== undefined ? `, at most ${String(s.maxDropPercent)} points lower than the last passing release` : ""})` };
  }
}

/** Record the job start so the report can include a duration. */
function withStartTime(lines: string[]): string[] {
  const i = lines.indexOf("    steps:");
  return [...lines.slice(0, i + 1), "      - name: Start timer", "        run: echo \"V19_STARTED_MS=$(date +%s%3N)\" >> \"$GITHUB_ENV\"", ...lines.slice(i + 1)];
}

/**
 * Report the job's outcome to V19 as evidence, even when an earlier step failed. Skipped when
 * the repository has no V19_API_KEY secret, so the checks still run without V19 configured.
 */
function reportStep(c: GeneratableCheck): string[] {
  return [
    "      - name: Report result to V19",
    "        if: always() && env.V19_API_KEY != ''",
    "        env:",
    "          V19_URL: ${{ vars.V19_URL || 'https://visionxixlabs.com' }}",
    "          JOB_STATUS: ${{ job.status }}",
    "          RUN_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}",
    "          RUN_KEY: ${{ github.run_id }}-${{ github.run_attempt }}",
    `          CHECK_STAGE: '${c.stage}'`,
    "        run: |",
    "          case \"$JOB_STATUS\" in success) status=passed ;; failure) status=failed ;; *) status=error ;; esac",
    "          duration=$(( $(date +%s%3N) - ${V19_STARTED_MS:-$(date +%s%3N)} ))",
    ...(c.kind === "migration_safety" ? ["          test -f \"$RUNNER_TEMP/migrations.json\" || echo null > \"$RUNNER_TEMP/migrations.json\""] : []),
    "          jq -n --arg key \"$V19_CHECK_KEY\" --argjson version \"$V19_CHECK_VERSION\" --arg stage \"$CHECK_STAGE\" --arg status \"$status\" \\",
    "            --argjson duration \"$duration\" --arg run \"$RUN_URL\" --arg idem \"$RUN_KEY-$V19_CHECK_KEY\" --arg ref \"$GITHUB_SHA\" \\",
    ...(c.kind === "migration_safety"
      ? ["            --slurpfile migrations \"$RUNNER_TEMP/migrations.json\" \\",
        "            '{checkKey:$key, checkVersion:$version, stage:$stage, status:$status, durationMs:$duration, runUrl:$run, idempotencyKey:$idem, releaseRef:$ref, migrationFiles:$migrations[0]}' \\"]
      : c.kind === "cost_estimate"
      ? ["            --arg cost \"${V19_MONTHLY_COST_USD:-}\" \\",
        "            '{checkKey:$key, checkVersion:$version, stage:$stage, status:$status, durationMs:$duration, runUrl:$run, idempotencyKey:$idem, releaseRef:$ref} + (if $cost == \"\" then {} else {monthlyCostUsd: ($cost | tonumber)} end)' \\"]
      : ["            '{checkKey:$key, checkVersion:$version, stage:$stage, status:$status, durationMs:$duration, runUrl:$run, idempotencyKey:$idem, releaseRef:$ref}' \\"]),
    "          | curl -fsS --max-time 20 -X POST -H \"Authorization: Bearer $V19_API_KEY\" -H 'Content-Type: application/json' --data @- \"$V19_URL/api/v1/checks/results\"",
  ];
}

export function generateCheckWorkflow(checks: readonly GeneratableCheck[]): GeneratedWorkflow {
  const included: string[] = []; const skipped: GeneratedWorkflow["skipped"] = []; const jobs: string[] = [];
  for (const c of [...checks].sort((a, b) => a.key.localeCompare(b.key))) {
    if (!c.enabled) { skipped.push({ key: c.key, reason: "disabled" }); continue; }
    const out = job(c);
    if ("skip" in out) { skipped.push({ key: c.key, reason: out.skip }); continue; }
    included.push(c.key); jobs.push([...withStartTime(out), ...reportStep(c)].join("\n"));
  }
  const yaml = [
    "# Generated by V19 from this workspace's deployment checks. Review it like any other change.",
    "# V19 does not run these checks; they run here, in your CI.",
    "name: V19 deployment checks",
    "",
    "on:",
    "  workflow_dispatch:",
    "    inputs:",
    "      stage:",
    "        description: Release stage to check",
    "        required: true",
    "        type: choice",
    "        options: [all, plan, validate, approve, deploy, verify, recover]",
    "",
    "permissions:",
    "  contents: read",
    "",
    "jobs:",
    jobs.length ? jobs.join("\n\n") : "  no_checks:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo \"No CI-runnable checks are enabled.\"",
    "",
  ].join("\n");
  return { path: CHECK_WORKFLOW_PATH, yaml, included, skipped };
}
