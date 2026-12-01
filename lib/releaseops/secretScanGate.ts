/**
 * Secret-scanning gate (pure decision). An environment tagged `secret-scan-gate:on` takes no deployment
 * while the repository has open GitHub secret-scanning alerts: a leaked credential must be revoked and
 * the alert closed first. Opted in, it fails closed: secret scanning off, or V19's GitHub App without
 * the secret_scanning_alerts permission, also refuses, with what to fix.
 */
import type { GithubWriteResult } from "@/lib/connectors/github/githubWriteClient";

export const SECRET_SCAN_GATE_TAG = "secret-scan-gate:on";

export function secretScanGateEnabled(tags: readonly string[] | null | undefined): boolean {
  return Array.isArray(tags) && tags.includes(SECRET_SCAN_GATE_TAG);
}

export type SecretScanDecision =
  | { ok: true }
  | { ok: false; error: "open_secret_alerts"; open: number; alertNumbers: number[]; message: string }
  | { ok: false; error: "secret_scanning_disabled" | "secret_scanning_permission_missing" | "secret_scanning_unavailable"; message: string };

export function decideSecretScanGate(repositoryFullName: string, read: GithubWriteResult<{ open: number; alertNumbers: number[] }>): SecretScanDecision {
  if (read.ok) {
    if (read.data.open === 0) return { ok: true };
    return { ok: false, error: "open_secret_alerts", open: read.data.open, alertNumbers: read.data.alertNumbers.slice(0, 20), message: `${repositoryFullName} has ${read.data.open >= 100 ? "100 or more" : read.data.open} open secret-scanning alert${read.data.open === 1 ? "" : "s"}. Revoke the exposed credentials and close the alerts in GitHub, then deploy.` };
  }
  if (read.error.startsWith("github_404")) return { ok: false, error: "secret_scanning_disabled", message: `Secret scanning is off for ${repositoryFullName}. Turn it on in the repository's security settings, or remove the secret-scan-gate:on tag.` };
  if (read.error.startsWith("github_403")) return { ok: false, error: "secret_scanning_permission_missing", message: "V19's GitHub App needs read access to secret scanning alerts. Approve the permission update for the installation in GitHub, then deploy." };
  return { ok: false, error: "secret_scanning_unavailable", message: "GitHub secret-scanning alerts could not be read. Try again shortly." };
}
