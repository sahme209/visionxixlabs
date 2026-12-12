/**
 * AI context minimization (A7.16). Pure.
 *
 * Applied in the one governed AI path before any text can reach a model:
 * anything that looks like a credential is replaced with a typed placeholder.
 * Deterministic and idempotent. This lowers the chance of a secret leaving the
 * workspace; it is not a guarantee, so callers still must not send secrets.
 */
const RULES: ReadonlyArray<{ kind: string; re: RegExp }> = [
  { kind: "private_key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { kind: "axiom_key", re: /\bvxlk_(?:live|test)_[A-Za-z0-9]{8,}\b/g },
  { kind: "aws_access_key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: "github_token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  { kind: "anthropic_key", re: /\bsk-ant-[A-Za-z0-9\-_]{20,}\b/g },
  { kind: "openai_key", re: /\bsk-(?:proj-)?[A-Za-z0-9\-_]{20,}\b/g },
  { kind: "slack_token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: "stripe_key", re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { kind: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { kind: "connection_string_password", re: /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]{3,}(@)/gi },
  // Matches env-style names too (DB_PASSWORD=, STRIPE_SECRET_KEY:, x-api-key=).
  { kind: "assigned_secret", re: /((?:^|[^A-Za-z0-9])[A-Za-z0-9_-]*?(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|client[_-]?secret|private[_-]?key)[A-Za-z0-9_-]*\s*[:=]\s*["']?)(?!\[REDACTED)[^\s"'`,;]{6,}/gi },
];

export interface RedactionResult { text: string; redactions: Record<string, number> }

export function redactSecrets(input: string): RedactionResult {
  let text = input;
  const redactions: Record<string, number> = {};
  for (const { kind, re } of RULES) {
    text = text.replace(re, (match: string, p1?: string, p2?: string) => {
      redactions[kind] = (redactions[kind] ?? 0) + 1;
      // Keep the label (e.g. "password=" or "postgres://user:") so the model still understands the shape.
      if (kind === "connection_string_password") return `${p1}[REDACTED]${p2}`;
      if (kind === "assigned_secret") return `${p1}[REDACTED:${kind}]`;
      return `[REDACTED:${kind}]`;
    });
  }
  return { text, redactions };
}

/**
 * Personal and health identifiers (PHI/PII minimization). Pure.
 *
 * Applied together with `redactSecrets` on every governed path to a model
 * (`minimizeForModel`), so a regulated customer's patient, payment and identity
 * numbers are replaced before text leaves V19, whichever provider or key runs
 * the call. Only strong identifiers are masked: numbers with a fixed shape that
 * is checked (Luhn for cards, mod-97 for IBANs, valid SSN ranges) or values
 * that carry an explicit label (MRN, date of birth, member id). Names and
 * email addresses are kept because commit authors and reviewers appear in
 * ordinary deploy work. Lowers risk; it is not a guarantee, and V19 does not
 * claim HIPAA compliance.
 */
function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

function ibanValid(raw: string): boolean {
  const s = raw.replace(/\s+/g, "").toUpperCase();
  if (s.length < 15 || s.length > 34) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const code = ch.charCodeAt(0);
    const val = code >= 65 ? String(code - 55) : ch;
    for (const digit of val) rem = (rem * 10 + (digit.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1;
}

const LABEL_VALUE = String.raw`\s*(?:#|no\.?|number)?\s*[:=#]?\s*`;
const IDENTIFIER_RULES: ReadonlyArray<{ kind: string; re: RegExp; keep?: boolean; check?: (m: string) => boolean }> = [
  { kind: "medical_record_number", re: new RegExp(String.raw`(\b(?:MRN|medical\s+record|patient\s+(?:id|identifier|number))${LABEL_VALUE})(?!\[REDACTED)[A-Z0-9][A-Z0-9-]{3,19}\b`, "gi"), keep: true },
  { kind: "health_plan_id", re: new RegExp(String.raw`(\b(?:member\s+id|subscriber\s+id|policy\s+(?:id|number)|health\s+plan\s+(?:id|number)|medicare\s+(?:id|number)|medicaid\s+(?:id|number))${LABEL_VALUE})(?!\[REDACTED)[A-Z0-9][A-Z0-9-]{4,19}\b`, "gi"), keep: true },
  { kind: "date_of_birth", re: /(\b(?:DOB|D\.O\.B\.|date\s+of\s+birth|birth\s*date|born\s+on)\s*[:=]?\s*)(?!\[REDACTED)(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|[A-Z][a-z]{2,8}\.?\s+\d{1,2},?\s+\d{4})/gi, keep: true },
  { kind: "us_ssn", re: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g },
  { kind: "payment_card", re: /\b\d(?:[ -]?\d){12,18}\b/g, check: (m) => { const d = m.replace(/\D/g, ""); return d.length >= 13 && d.length <= 19 && /^[2-6]/.test(d) && luhnValid(d); } },
  { kind: "iban", re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g, check: ibanValid },
];

export function redactSensitiveIdentifiers(input: string): RedactionResult {
  let text = input;
  const redactions: Record<string, number> = {};
  for (const { kind, re, keep, check } of IDENTIFIER_RULES) {
    text = text.replace(re, (match: string, p1?: string) => {
      if (check && !check(match)) return match;
      redactions[kind] = (redactions[kind] ?? 0) + 1;
      return keep && typeof p1 === "string" ? `${p1}[REDACTED:${kind}]` : `[REDACTED:${kind}]`;
    });
  }
  return { text, redactions };
}

/** Everything V19 removes before text reaches any model: credentials, then personal and health identifiers. */
export function minimizeForModel(input: string): RedactionResult {
  const secrets = redactSecrets(input);
  const ids = redactSensitiveIdentifiers(secrets.text);
  const redactions = { ...secrets.redactions };
  for (const [k, v] of Object.entries(ids.redactions)) redactions[k] = (redactions[k] ?? 0) + v;
  return { text: ids.text, redactions };
}
