/**
 * Key check: asks the native app where long-lived cloud and database keys sit on this computer,
 * so a person can move them behind V19 before an agent finds them. The native scan is read-only
 * and returns locations and names only, never a key or password; nothing is sent to V19.
 */
import { invoke } from "@tauri-apps/api/core";

export type KeyProvider = "aws" | "azure" | "gcp" | "database";
export type KeyKind = "aws_access_key" | "azure_client_secret" | "gcp_service_account_key" | "database_password";

export interface KeyFinding { provider: KeyProvider; kind: KeyKind; location: string; label: string | null }
export interface KeyCheckReport { findings: KeyFinding[]; checked: string[]; checked_at: string }

export type KeyCheckResult = { ok: true; report: KeyCheckReport } | { ok: false; message: string };

const KINDS: ReadonlySet<string> = new Set(["aws_access_key", "azure_client_secret", "gcp_service_account_key", "database_password"]);
const PROVIDERS: ReadonlySet<string> = new Set(["aws", "azure", "gcp", "database"]);

function isFinding(value: unknown): value is KeyFinding {
  const f = value as Record<string, unknown> | null;
  return !!f && PROVIDERS.has(f.provider as string) && KINDS.has(f.kind as string)
    && typeof f.location === "string" && (f.label === null || f.label === undefined || typeof f.label === "string");
}

export async function runKeyCheck(repositoryPaths: string[] = []): Promise<KeyCheckResult> {
  let raw: unknown;
  try {
    raw = await invoke("run_key_check", { repositoryPaths });
  } catch {
    return { ok: false, message: "The key check isn't available in this version of the app. Update the desktop app and try again." };
  }
  const r = raw as Partial<KeyCheckReport> | null;
  if (!r || !Array.isArray(r.findings) || !Array.isArray(r.checked) || typeof r.checked_at !== "string" || !r.findings.every(isFinding)) {
    return { ok: false, message: "The key check returned something unexpected, so nothing is shown." };
  }
  return { ok: true, report: { findings: r.findings.map(f => ({ ...f, label: f.label ?? null })), checked: r.checked.filter((c): c is string => typeof c === "string"), checked_at: r.checked_at } };
}

export const KEY_KIND_TITLE: Record<KeyKind, string> = {
  aws_access_key: "Long-lived AWS access key",
  azure_client_secret: "Azure client secret",
  gcp_service_account_key: "Google Cloud service account key",
  database_password: "Database password",
};

/** What to do instead, per kind. Every step points at the docs section that explains it. */
export const KEY_KIND_ADVICE: Record<KeyKind, string> = {
  aws_access_key: "Give agents an AWS role that trusts V19's OpenID Connect issuer, then deactivate this key in IAM and delete it here.",
  azure_client_secret: "Add a federated credential for V19 to the app registration, then delete the client secret in Microsoft Entra and remove it here.",
  gcp_service_account_key: "Set up workload identity federation that trusts V19, then disable the key in Google Cloud IAM and delete the file.",
  database_password: "Let V19 run schema and data changes as an approved data migration, or sign in with your cloud's IAM database login through the role above. Then change this password.",
};

export const KEY_CHECK_DOCS_PATH = "/docs/agent-gateway#key-check";

export function keyCheckSummary(report: KeyCheckReport): string {
  const n = report.findings.length;
  if (n === 0) return "No long-lived cloud or database keys found in the places checked.";
  return `${n} long-lived ${n === 1 ? "key" : "keys"} an agent on this computer could read.`;
}
