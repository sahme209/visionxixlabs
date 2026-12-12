/**
 * Credential patterns V19 looks for in added lines. Pure, no imports, safe in any bundle.
 *
 * `SECRET_KINDS` are provider formats precise enough to block a merge on (each has a fixed
 * prefix or marker). The pull request risk check also uses a looser "password in code"
 * pattern; that one only raises the risk and never blocks.
 */

export type SecretKind =
  | "aws_access_key"
  | "private_key"
  | "github_token"
  | "gitlab_token"
  | "slack_token"
  | "slack_webhook"
  | "stripe_live_key"
  | "google_api_key"
  | "openai_key"
  | "anthropic_key"
  | "npm_token"
  | "pypi_token"
  | "sendgrid_key"
  | "azure_storage_key"
  | "huggingface_token";

/** Each pattern's first capture group is the credential itself (fingerprinted, never stored or shown). */
export const SECRET_KINDS: ReadonlyArray<{ kind: SecretKind; label: string; test: RegExp }> = [
  { kind: "aws_access_key", label: "AWS access key", test: /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/ },
  { kind: "private_key", label: "private key", test: /(-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----)/ },
  { kind: "github_token", label: "GitHub token", test: /\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{60,255})\b/ },
  { kind: "gitlab_token", label: "GitLab token", test: /\b(glpat-[A-Za-z0-9_-]{20,})/ },
  { kind: "slack_token", label: "Slack token", test: /\b(xox[baprs]-[A-Za-z0-9-]{10,})/ },
  { kind: "slack_webhook", label: "Slack webhook address", test: /(https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{20,})/ },
  { kind: "stripe_live_key", label: "Stripe live key", test: /\b((?:sk|rk)_live_[A-Za-z0-9]{20,})\b/ },
  { kind: "google_api_key", label: "Google API key", test: /\b(AIza[0-9A-Za-z_-]{35})(?![0-9A-Za-z_-])/ },
  { kind: "openai_key", label: "OpenAI key", test: /\b(sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}T3BlbkFJ[A-Za-z0-9_-]{16,})/ },
  { kind: "anthropic_key", label: "Anthropic key", test: /\b(sk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{80,})/ },
  { kind: "npm_token", label: "npm token", test: /\b(npm_[A-Za-z0-9]{36})\b/ },
  { kind: "pypi_token", label: "PyPI token", test: /\b(pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,})/ },
  { kind: "sendgrid_key", label: "SendGrid key", test: /\b(SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/ },
  { kind: "azure_storage_key", label: "Azure storage account key", test: /(AccountKey=[A-Za-z0-9+/]{86}==)/ },
  { kind: "huggingface_token", label: "Hugging Face token", test: /\b(hf_[A-Za-z]{34})\b/ },
];

export const SECRET_KIND_LABEL: Record<SecretKind, string> = Object.fromEntries(SECRET_KINDS.map((entry) => [entry.kind, entry.label])) as Record<SecretKind, string>;

/** Values that are documentation samples or placeholders, not credentials. */
const PLACEHOLDER = /example|placeholder|dummy|redacted|your[_-]?(?:key|token)|xxxxxx|(.)\1{9,}/i;

export function isPlaceholderSecret(value: string): boolean {
  return PLACEHOLDER.test(value);
}

/** The first credential-looking value on a line, or null. Placeholders and documentation samples are skipped. */
export function matchSecret(text: string): { kind: SecretKind; label: string; value: string } | null {
  for (const entry of SECRET_KINDS) {
    const match = entry.test.exec(text);
    if (!match?.[1]) continue;
    // A private key header has no secret part of its own; what follows it is the key.
    if (entry.kind !== "private_key" && isPlaceholderSecret(match[1])) continue;
    return { kind: entry.kind, label: entry.label, value: match[1] };
  }
  return null;
}
