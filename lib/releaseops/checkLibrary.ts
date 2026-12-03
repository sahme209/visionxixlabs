/**
 * Check library (parity: step templates). Pure, client-safe.
 *
 * Reviewed starting points for common deployment checks. Each GitHub Action entry is pinned to the
 * full commit of a published release, and its inputs are names that action declares at that commit.
 * Picking an entry only fills the Add a check form; nothing is saved until an admin adds the check.
 */
import { validateCheck, type CheckKind, type CheckStage } from "./deploymentChecks";

export type LibraryCategory = "Security" | "Infrastructure" | "Containers" | "Code quality" | "Web quality" | "Release gates";

export interface LibraryEntry {
  id: string;
  category: LibraryCategory;
  summary: string;
  check: { key: string; name: string; kind: CheckKind; stage: CheckStage; mode: "blocking" | "advisory"; spec: Record<string, unknown> };
  /** Release the commit belongs to, and where to read the action's own documentation. */
  source?: { release: string; url: string; verifiedOn: string };
  /** Spec fields the user must change before adding (they hold example values). */
  edit?: string[];
}

const VERIFIED_ON = "2026-11-27";
const gh = (repo: string, release: string) => ({ release, url: `https://github.com/${repo}/releases/tag/${release}`, verifiedOn: VERIFIED_ON });

export const CHECK_LIBRARY: readonly LibraryEntry[] = [
  {
    id: "trivy-filesystem", category: "Security", summary: "Scans the repository's dependencies and files for known critical and high vulnerabilities with Trivy.",
    check: { key: "trivy-fs", name: "Trivy filesystem scan", kind: "marketplace_action", stage: "validate", mode: "blocking", spec: { action: "aquasecurity/trivy-action", commit: "ed142fd0673e97e23eac54620cfb913e5ce36c25", inputs: ["scan-type=fs", "scan-ref=.", "severity=CRITICAL,HIGH", "ignore-unfixed=true", "exit-code=1"] } },
    source: gh("aquasecurity/trivy-action", "v0.36.0"),
  },
  {
    id: "grype-filesystem", category: "Security", summary: "Scans the repository with Grype and fails on high or critical vulnerabilities.",
    check: { key: "grype-scan", name: "Grype vulnerability scan", kind: "marketplace_action", stage: "validate", mode: "advisory", spec: { action: "anchore/scan-action", commit: "11983a512817154c80a9db660c1a184be7513ed6", inputs: ["path=.", "fail-build=true", "severity-cutoff=high"] } },
    source: gh("anchore/scan-action", "v7.4.3"),
  },
  {
    id: "checkov-iac", category: "Infrastructure", summary: "Checks Terraform, CloudFormation, Kubernetes and other infrastructure files for misconfigurations with Checkov.",
    check: { key: "checkov-iac", name: "Checkov infrastructure scan", kind: "marketplace_action", stage: "validate", mode: "advisory", spec: { action: "bridgecrewio/checkov-action", commit: "99bb2caf247dfd9f03cf984373bc6043d4e32ebf", inputs: ["directory=.", "quiet=true"] } },
    source: gh("bridgecrewio/checkov-action", "v12.1347.0"),
  },
  {
    id: "infracost-estimate", category: "Infrastructure", summary: "Estimates the monthly cloud cost of your Terraform with Infracost. V19 fails the release when the increase over the previous estimate is above your limit. Needs an INFRACOST_API_KEY secret in your CI.",
    check: { key: "infra-cost", name: "Infrastructure cost estimate", kind: "cost_estimate", stage: "validate", mode: "blocking", spec: { tool: "infracost", path: "infra", maxMonthlyIncreaseUsd: 500 } },
    source: { release: "v5.0.1", url: "https://github.com/infracost/actions/releases/tag/v5.0.1", verifiedOn: "2026-11-28" }, edit: ["path", "maxMonthlyIncreaseUsd"],
  },
  {
    id: "migration-safety", category: "Release gates", summary: "Reads the SQL of every new database migration and blocks the release on statements that lose data (DROP, TRUNCATE, type changes, renames, unbounded DELETE/UPDATE) unless the file marks them with a reason. Can also block statements that lock busy tables.",
    check: { key: "migrations", name: "Migration safety", kind: "migration_safety", stage: "validate", mode: "blocking", spec: { path: "prisma/migrations", dialect: "postgresql", blockLocking: false } },
    source: { release: "V19", url: "https://visionxixlabs.com/docs/releaseops", verifiedOn: "2026-11-28" }, edit: ["path", "dialect", "blockLocking"],
  },
  {
    id: "build-once-artifact", category: "Containers", summary: "Makes sure every environment deploys the exact same container image for a release (build once, deploy many). Each deploy job reports the image digest it deployed; V19 fails the release if production gets a different image than staging.",
    check: { key: "web-image", name: "Same image in every environment", kind: "artifact_digest", stage: "deploy", mode: "blocking", spec: {} },
    source: { release: "V19", url: "https://visionxixlabs.com/docs/releaseops", verifiedOn: "2026-11-28" }, edit: ["image"],
  },
  {
    id: "opa-conftest", category: "Release gates", summary: "Enforces your company guardrails written as Open Policy Agent (Rego) rules: Conftest checks the files you list (Kubernetes manifests, Terraform plans, Dockerfiles and more) and the check fails on any deny. Conftest is downloaded at a pinned release and its checksum verified.",
    check: { key: "opa-policy", name: "OPA policy check", kind: "policy_conftest", stage: "validate", mode: "blocking", spec: { policyPath: "policy", targets: ["k8s"] } },
    source: { release: "v0.71.1", url: "https://github.com/open-policy-agent/conftest/releases/tag/v0.71.1", verifiedOn: "2026-11-29" }, edit: ["policyPath", "targets"],
  },
  {
    id: "kics-iac", category: "Infrastructure", summary: "Scans Terraform, Kubernetes, Docker, CloudFormation, Ansible and other infrastructure files for misconfigurations with KICS and fails on high-severity findings.",
    check: { key: "kics-iac", name: "KICS infrastructure scan", kind: "marketplace_action", stage: "validate", mode: "advisory", spec: { action: "Checkmarx/kics-github-action", commit: "4a16c2130b02104dc2624c133d5224080e7cc49b", inputs: ["path=.", "fail_on=high"] } },
    source: gh("Checkmarx/kics-github-action", "v2.2.1"), edit: ["inputs"],
  },
  {
    id: "kube-linter", category: "Infrastructure", summary: "Lints Kubernetes manifests and Helm charts with KubeLinter (missing resource limits, privileged containers, latest tags and more).",
    check: { key: "kube-linter", name: "KubeLinter", kind: "marketplace_action", stage: "validate", mode: "advisory", spec: { action: "stackrox/kube-linter-action", commit: "87802a2f4e01abebb3ee3c67a3002fea71f6eae5", inputs: ["directory=k8s"] } },
    source: gh("stackrox/kube-linter-action", "v1.0.7"), edit: ["inputs"],
  },
  {
    id: "shellcheck", category: "Code quality", summary: "Checks the repository's shell scripts with ShellCheck and fails on errors.",
    check: { key: "shellcheck", name: "ShellCheck", kind: "marketplace_action", stage: "validate", mode: "advisory", spec: { action: "ludeeus/action-shellcheck", commit: "00cae500b08a931fb5698e11e79bfbd38e612a38", inputs: ["scandir=.", "severity=error"] } },
    source: gh("ludeeus/action-shellcheck", "2.0.0"),
  },
  {
    id: "code-coverage", category: "Code quality", summary: "Blocks a release when line coverage is under 80% or falls more than 2 points against the last passing release. Your test job reports the number; V19 applies the limits.",
    check: { key: "code-coverage", name: "Code coverage", kind: "code_coverage", stage: "validate", mode: "blocking", spec: { tool: "Your test runner's coverage report", minLinePercent: 80, maxDropPercent: 2 } },
    edit: ["tool", "minLinePercent"],
  },
  {
    id: "hadolint-dockerfile", category: "Containers", summary: "Lints the Dockerfile with Hadolint and fails on errors.",
    check: { key: "hadolint", name: "Dockerfile lint", kind: "marketplace_action", stage: "validate", mode: "advisory", spec: { action: "hadolint/hadolint-action", commit: "06be81baf89a55ffd0e24b8f04a4185738dd3387", inputs: ["dockerfile=Dockerfile", "failure-threshold=error"] } },
    source: gh("hadolint/hadolint-action", "v3.5.0"), edit: ["inputs"],
  },
  {
    id: "zap-baseline", category: "Web quality", summary: "Runs the OWASP ZAP baseline scan against a deployed staging site. It only reads pages and does not attack them.",
    check: { key: "zap-baseline", name: "ZAP baseline scan", kind: "marketplace_action", stage: "verify", mode: "advisory", spec: { action: "zaproxy/action-baseline", commit: "de8ad967d3548d44ef623df22cf95c3b0baf8b25", inputs: ["target=https://staging.example.com", "allow_issue_writing=false"] } },
    source: gh("zaproxy/action-baseline", "v0.15.0"), edit: ["inputs"],
  },
  {
    id: "lighthouse", category: "Web quality", summary: "Measures performance and accessibility of a deployed page with Lighthouse CI. Results stay in the run.",
    check: { key: "lighthouse", name: "Lighthouse audit", kind: "marketplace_action", stage: "verify", mode: "advisory", spec: { action: "treosh/lighthouse-ci-action", commit: "3e7e23fb74242897f95c0ba9cabad3d0227b9b18", inputs: ["urls=https://staging.example.com", "uploadArtifacts=false", "temporaryPublicStorage=false"] } },
    source: gh("treosh/lighthouse-ci-action", "12.6.2"), edit: ["inputs"],
  },
  {
    id: "snyk-dependencies", category: "Security", summary: "Tests a Node.js project's dependencies for known vulnerabilities with Snyk and fails on high or critical ones. Needs a SNYK_TOKEN repository secret (a free Snyk account works). Snyk publishes one action per language; change the path for Python, Go, Maven and others.",
    check: { key: "snyk-deps", name: "Snyk dependency scan", kind: "marketplace_action", stage: "validate", mode: "blocking", spec: { action: "snyk/actions/node", commit: "9adf32b1121593767fc3c057af55b55db032dc04", inputs: ["command=test", "args=--severity-threshold=high"], secrets: ["SNYK_TOKEN"] } },
    source: { release: "v1.0.0", url: "https://github.com/snyk/actions/releases/tag/v1.0.0", verifiedOn: "2026-12-03" }, edit: ["action", "inputs"],
  },
  {
    id: "sonarqube-scan", category: "Code quality", summary: "Runs a SonarQube Server or SonarQube Cloud analysis of the repository. Needs SONAR_TOKEN and SONAR_HOST_URL repository secrets and a sonar-project.properties file; turn on the quality gate in your project to fail on it.",
    check: { key: "sonarqube", name: "SonarQube analysis", kind: "marketplace_action", stage: "validate", mode: "advisory", spec: { action: "SonarSource/sonarqube-scan-action", commit: "70bad232163b09d998ea0707ee80c0ec80798c16", inputs: ["args=-Dsonar.qualitygate.wait=true"], secrets: ["SONAR_TOKEN", "SONAR_HOST_URL"] } },
    source: { release: "v8.5.1", url: "https://github.com/SonarSource/sonarqube-scan-action/releases/tag/v8.5.1", verifiedOn: "2026-12-03" }, edit: ["inputs"],
  },
  {
    id: "ansible-lint", category: "Infrastructure", summary: "Lints Ansible playbooks and roles with ansible-lint and fails on rule violations.",
    check: { key: "ansible-lint", name: "Ansible lint", kind: "marketplace_action", stage: "validate", mode: "advisory", spec: { action: "ansible/ansible-lint", commit: "b5609548ec49df35aabb89b6cb71de8f398cd195", inputs: ["working_directory=."] } },
    source: { release: "v26.11.1", url: "https://github.com/ansible/ansible-lint/releases/tag/v26.11.1", verifiedOn: "2026-12-03" }, edit: ["inputs"],
  },
  {
    id: "pulumi-preview", category: "Infrastructure", summary: "Runs pulumi preview for a stack so the release records what infrastructure would change; it never applies changes. Needs a PULUMI_ACCESS_TOKEN repository secret, plus your cloud sign-in step if the program reads cloud state.",
    check: { key: "pulumi-preview", name: "Pulumi preview", kind: "marketplace_action", stage: "validate", mode: "advisory", spec: { action: "pulumi/actions", commit: "0ce33695f880624d4f27bd6db25e680c7df4d551", inputs: ["command=preview", "stack-name=acme/web/staging", "work-dir=infra"], secrets: ["PULUMI_ACCESS_TOKEN"] } },
    source: { release: "v7.2.0", url: "https://github.com/pulumi/actions/releases/tag/v7.2.0", verifiedOn: "2026-12-03" }, edit: ["inputs"],
  },
  {
    id: "health-smoke", category: "Release gates", summary: "Fails the release if the health endpoint does not answer 200 within 1.5 seconds after deploy.",
    check: { key: "health-smoke", name: "Health endpoint smoke test", kind: "smoke_test", stage: "verify", mode: "blocking", spec: { url: "https://staging.example.com/health", expectStatus: 200, maxLatencyMs: 1500 } },
    edit: ["url"],
  },
  {
    id: "production-checklist", category: "Release gates", summary: "A person confirms the rollback plan, monitoring and on-call before a production release.",
    check: { key: "production-checklist", name: "Production change checklist", kind: "manual_checklist", stage: "approve", mode: "blocking", spec: { items: ["Rollback plan written and tested", "Dashboards and alerts checked for this change", "On-call engineer knows the release is going out", "Customer-facing changes announced or not needed"] } },
  },
  {
    id: "sbom-provenance", category: "Security", summary: "Requires an SBOM and SLSA provenance for the build before release.",
    check: { key: "sbom-provenance", name: "SBOM and provenance", kind: "supply_chain", stage: "validate", mode: "advisory", spec: { evidence: "sbom_and_provenance", verifier: "slsa-verifier" } },
  },
];

export const LIBRARY_CATEGORIES: readonly LibraryCategory[] = ["Security", "Infrastructure", "Containers", "Code quality", "Web quality", "Release gates"];

/** Entries whose check fails validation; empty when the library is sound (checked in tests). */
export function invalidLibraryEntries(entries: readonly LibraryEntry[] = CHECK_LIBRARY): string[] {
  return entries.filter((e) => !validateCheck(e.check).ok).map((e) => e.id);
}

/** Entries not yet in the workspace, matched by check key. */
export function libraryFor(existingKeys: ReadonlySet<string>, entries: readonly LibraryEntry[] = CHECK_LIBRARY): LibraryEntry[] {
  return entries.filter((e) => !existingKeys.has(e.check.key));
}
