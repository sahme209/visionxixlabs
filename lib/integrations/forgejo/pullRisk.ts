/**
 * Change risk for a V19 Code pull request. Pure: no I/O, no AI.
 *
 * The same inputs always give the same answer, so reviewers can trust it
 * and the audit trail can record it. The AI summary is written on top of
 * this, never instead of it.
 */

export type PullRiskLevel = "low" | "medium" | "high" | "critical";

export type PullRiskFlag =
  | "large_change"
  | "many_files"
  | "auth_or_security"
  | "payments"
  | "database_migration"
  | "infrastructure"
  | "ci_pipeline"
  | "container"
  | "dependencies"
  | "secrets_config"
  | "code_owners_file"
  | "deleted_files"
  | "binary_files"
  | "no_tests"
  | "possible_secret";

export interface PullRiskFileInput {
  path: string;
  status: "added" | "deleted" | "modified" | "renamed";
  additions: number;
  deletions: number;
  binary?: boolean;
}

export interface PullRiskInput {
  files: readonly PullRiskFileInput[];
  /** Lines the change adds, for the secret scan. Optional: without them that check is skipped. */
  addedLines?: ReadonlyArray<{ path: string; line: number; text: string }>;
}

export interface PullRiskFinding {
  flag: PullRiskFlag;
  /** Plain-English reason shown to the reviewer. */
  text: string;
  /** Up to 5 example files or file:line places. */
  where: string[];
  weight: number;
}

export interface PullRiskResult {
  level: PullRiskLevel;
  score: number;
  findings: PullRiskFinding[];
  /** Per changed file, the flags that touched it, for badges in the diff view. */
  fileFlags: Record<string, PullRiskFlag[]>;
  totals: { files: number; additions: number; deletions: number };
}

const PATH_RULES: Array<{ flag: PullRiskFlag; weight: number; text: string; test: RegExp }> = [
  { flag: "auth_or_security", weight: 25, text: "Changes sign-in, permissions or security code", test: /(^|\/)(auth|authn|authz|oauth|sso|saml|login|session|sessions|permission|permissions|rbac|acl|security|crypto|jwt)(\/|[._-]|$)/i },
  { flag: "payments", weight: 25, text: "Changes billing or payment code", test: /(^|\/)(billing|payment|payments|checkout|invoice|invoices|stripe|subscription|subscriptions)(\/|[._-]|$)/i },
  { flag: "database_migration", weight: 25, text: "Changes the database schema or migrations", test: /(^|\/)(migrations?|db\/migrate|schema\.prisma$|alembic|flyway|liquibase)(\/|$)|\.sql$/i },
  { flag: "infrastructure", weight: 20, text: "Changes infrastructure definitions", test: /\.(tf|tfvars|hcl)$|(^|\/)(terraform|pulumi|cdk|k8s|kubernetes|helm|charts|cloudformation|ansible)(\/|$)/i },
  { flag: "ci_pipeline", weight: 15, text: "Changes the build or deploy pipeline", test: /(^|\/)\.(github|forgejo|gitea)\/workflows\/|(^|\/)\.gitlab-ci\.yml$|(^|\/)Jenkinsfile$|(^|\/)\.circleci\/|(^|\/)azure-pipelines\.ya?ml$|(^|\/)\.buildkite\//i },
  { flag: "container", weight: 10, text: "Changes how the app's container is built", test: /(^|\/)(Dockerfile|Containerfile)([._-].*)?$|(^|\/)docker-compose[^/]*\.ya?ml$/i },
  { flag: "dependencies", weight: 10, text: "Changes dependencies", test: /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.(toml|lock)|go\.(mod|sum)|Gemfile(\.lock)?|requirements[^/]*\.txt|poetry\.lock|pyproject\.toml|Podfile(\.lock)?|Package\.resolved|composer\.(json|lock)|build\.gradle(\.kts)?|pom\.xml)$/i },
  { flag: "secrets_config", weight: 30, text: "Touches environment or secret files", test: /(^|\/)\.env(\.[^/]*)?$|(^|\/)(secrets?|credentials?)(\/|\.[a-z]+$)|\.(pem|key|p12|pfx|keystore|jks)$/i },
  { flag: "code_owners_file", weight: 20, text: "Changes who must review code (CODEOWNERS)", test: /(^|\/)CODEOWNERS$/ },
];

const TEST_PATH = /(^|\/)(__tests__|tests?|spec|specs|e2e|test_[^/]*\.py)(\/|$)|\.(test|spec)\.[a-z]+$|_test\.(go|py|rb)$|Tests?\.(swift|kt|java|cs)$/i;
const SOURCE_PATH = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rb|java|kt|swift|rs|cs|php|scala|c|cc|cpp|h|hpp|m|mm|dart)$/i;

const SECRET_PATTERNS: Array<{ name: string; test: RegExp }> = [
  { name: "AWS access key", test: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "private key", test: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: "GitHub token", test: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/ },
  { name: "Stripe live key", test: /\b(sk|rk)_live_[A-Za-z0-9]{20,}\b/ },
  { name: "Slack token", test: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "Google API key", test: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "password in code", test: /\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*["'][^"'\s]{12,}["']/i },
];

function levelFor(score: number, hasCritical: boolean): PullRiskLevel {
  if (hasCritical || score >= 70) return "critical";
  if (score >= 40) return "high";
  if (score >= 15) return "medium";
  return "low";
}

export function assessPullRisk(input: PullRiskInput): PullRiskResult {
  const findings = new Map<PullRiskFlag, PullRiskFinding>();
  const fileFlags: Record<string, PullRiskFlag[]> = {};
  const add = (flag: PullRiskFlag, weight: number, text: string, where: string, file?: string) => {
    const found = findings.get(flag) ?? { flag, text, where: [], weight };
    if (found.where.length < 5 && !found.where.includes(where)) found.where.push(where);
    findings.set(flag, found);
    if (file) {
      const flags = fileFlags[file] ?? (fileFlags[file] = []);
      if (!flags.includes(flag)) flags.push(flag);
    }
  };

  let additions = 0;
  let deletions = 0;
  let sourceChanged = false;
  let testsChanged = false;
  for (const file of input.files) {
    additions += file.additions;
    deletions += file.deletions;
    for (const rule of PATH_RULES) if (rule.test.test(file.path)) add(rule.flag, rule.weight, rule.text, file.path, file.path);
    if (file.status === "deleted") add("deleted_files", 5, "Deletes files", file.path, file.path);
    if (file.binary) add("binary_files", 5, "Changes binary files reviewers can't read", file.path, file.path);
    if (TEST_PATH.test(file.path)) testsChanged = true;
    else if (SOURCE_PATH.test(file.path) && file.status !== "deleted") sourceChanged = true;
  }

  const changed = additions + deletions;
  if (changed > 1000) add("large_change", 20, `Large change: ${changed.toLocaleString("en-US")} lines`, `${changed} lines`);
  else if (changed > 400) add("large_change", 10, `Sizeable change: ${changed.toLocaleString("en-US")} lines`, `${changed} lines`);
  if (input.files.length > 40) add("many_files", 10, `Touches ${input.files.length} files`, `${input.files.length} files`);
  if (sourceChanged && !testsChanged) add("no_tests", 10, "Changes code without changing any tests", "no test files changed");

  let critical = false;
  for (const line of input.addedLines ?? []) {
    const hit = SECRET_PATTERNS.find((pattern) => pattern.test.test(line.text));
    if (!hit) continue;
    critical = true;
    add("possible_secret", 50, `Looks like a secret was added (${hit.name}). Remove it and rotate it before merging`, `${line.path}:${line.line}`, line.path);
  }

  const list = [...findings.values()].sort((a, b) => b.weight - a.weight);
  const score = Math.min(100, list.reduce((sum, finding) => sum + finding.weight, 0));
  return {
    level: levelFor(score, critical),
    score,
    findings: list,
    fileFlags,
    totals: { files: input.files.length, additions, deletions },
  };
}

export const RISK_LABEL: Record<PullRiskLevel, string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
  critical: "Critical risk",
};

export const FLAG_LABEL: Record<PullRiskFlag, string> = {
  large_change: "Large",
  many_files: "Many files",
  auth_or_security: "Security",
  payments: "Payments",
  database_migration: "Database",
  infrastructure: "Infrastructure",
  ci_pipeline: "Pipeline",
  container: "Container",
  dependencies: "Dependencies",
  secrets_config: "Secrets",
  code_owners_file: "CODEOWNERS",
  deleted_files: "Deleted",
  binary_files: "Binary",
  no_tests: "No tests",
  possible_secret: "Possible secret",
};

/** A short, deterministic summary used when AI isn't available, and as the AI's ground truth. */
export function describePullRisk(risk: PullRiskResult): string {
  const { files, additions, deletions } = risk.totals;
  const size = `${files} file${files === 1 ? "" : "s"}, +${additions} −${deletions}`;
  if (risk.findings.length === 0) return `${RISK_LABEL[risk.level]}. ${size}. Nothing sensitive stood out.`;
  const reasons = risk.findings.slice(0, 4).map((finding) => finding.text.replace(/\.$/, "")).join("; ");
  return `${RISK_LABEL[risk.level]}. ${size}. ${reasons}.`;
}
