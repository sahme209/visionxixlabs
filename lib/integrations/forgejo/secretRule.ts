/**
 * Secret protection for V19 Code pull requests (pure, no I/O).
 *
 * Owners and admins switch it on per environment (tag `merge:secrets-block`). V19 then reads every
 * commit of a pull request (merge commits left out, like the commit rules) and fails its merge check
 * while any of them adds a line holding a provider credential (`SECRET_KINDS`): removing it in a later
 * commit is not enough, because the earlier commit still carries it into the branch's history. An owner
 * or admin can allow one finding on one pull request with a written reason (a test fixture, a revoked
 * key), recorded in the audit log.
 *
 * Honesty rules: V19 never stores or shows the credential, only its kind, place and a short fingerprint
 * (SHA-256 of the value, 16 hex characters). More commits than V19 reads, a diff larger than it reads or
 * any failed read is "couldn't check", which never passes. It never says a change is free of secrets: it
 * only knows the formats it looks for.
 */
import { matchSecret, SECRET_KIND_LABEL, type SecretKind } from "./secretPatterns";

export const SECRET_RULE_TAG = "merge:secrets-block";
/** The server lists at most 50 commits a page; a pull request with this many or more is "couldn't check". */
export const MAX_SECRET_COMMITS = 50;
/** Findings kept per pull request. */
export const MAX_SECRET_FINDINGS = 50;
export const MIN_ALLOW_REASON = 10;
export const MAX_ALLOW_REASON = 300;

export function secretRuleFromTags(tags: readonly string[] | null | undefined): boolean {
  return Array.isArray(tags) && tags.includes(SECRET_RULE_TAG);
}

export function withSecretRuleTag(tags: readonly string[], on: boolean): string[] {
  const rest = tags.filter((tag) => tag !== SECRET_RULE_TAG);
  return on ? [...rest, SECRET_RULE_TAG] : rest;
}

export interface SecretFinding {
  kind: SecretKind;
  path: string;
  line: number;
  /** Full commit hash the line was added in. */
  commit: string;
  /** First 16 hex characters of the SHA-256 of the credential. */
  fingerprint: string;
  /** Set when an owner or admin allowed this fingerprint on this pull request. */
  allowed?: { by: string | null; reason: string; at: string } | null;
}

export interface SecretEvidence {
  complete: boolean;
  findings: SecretFinding[];
}

export const UNREADABLE_SECRETS: SecretEvidence = { complete: false, findings: [] };

/**
 * The lines a raw unified diff adds, with their new line numbers. Reads every line (no display
 * limit). Binary files have no lines.
 */
export function addedLinesFromDiff(text: string): Array<{ path: string; line: number; text: string }> {
  const out: Array<{ path: string; line: number; text: string }> = [];
  let path: string | null = null;
  let newLine = 0;
  let inHunk = false;
  for (const raw of text.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      inHunk = false;
      const match = / b\/(.+)$/.exec(raw);
      path = match ? match[1]! : null;
      continue;
    }
    if (!inHunk) {
      if (raw.startsWith("+++ ")) {
        const target = raw.slice(4).replace(/\t.*$/, "");
        path = target === "/dev/null" ? null : target.replace(/^b\//, "");
        continue;
      }
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) { inHunk = true; newLine = Number(hunk[1]); continue; }
    if (!inHunk) continue;
    const sign = raw[0];
    if (sign === "+") { if (path) out.push({ path, line: newLine, text: raw.slice(1) }); newLine += 1; }
    else if (sign === " ") newLine += 1;
    else if (sign === "-" || sign === "\\") continue;
    else if (raw === "") continue;
    else inHunk = false;
  }
  return out;
}

/** Credentials one commit's diff adds. `hash` turns a value into its fingerprint (SHA-256 hex on the server). */
export function scanCommitDiff(text: string, commit: string, hash: (value: string) => string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const line of addedLinesFromDiff(text)) {
    const hit = matchSecret(line.text);
    if (!hit) continue;
    // A private key header is the same in every key file; its place tells them apart.
    const fingerprint = hash(hit.kind === "private_key" ? `${hit.kind}:${line.path}` : `${hit.kind}:${hit.value}`).slice(0, 16);
    findings.push({ kind: hit.kind, path: line.path, line: line.line, commit, fingerprint });
    if (findings.length >= MAX_SECRET_FINDINGS) break;
  }
  return findings;
}

/** Findings nobody allowed, one per fingerprint (the earliest place it appears). */
export function openSecretFindings(evidence: SecretEvidence): SecretFinding[] {
  const seen = new Set<string>();
  return evidence.findings.filter((finding) => {
    if (finding.allowed || seen.has(finding.fingerprint)) return false;
    seen.add(finding.fingerprint);
    return true;
  });
}

export function secretPlace(finding: Pick<SecretFinding, "kind" | "path" | "line" | "commit">): string {
  return `${SECRET_KIND_LABEL[finding.kind]} in ${finding.path}:${finding.line} (commit ${finding.commit.slice(0, 7)})`;
}

export type AllowReasonResult = { ok: true; reason: string } | { ok: false; error: "reason_too_short" | "reason_too_long" | "fingerprint_invalid" };

export function parseAllowRequest(input: { fingerprint?: unknown; reason?: unknown }): AllowReasonResult & { fingerprint?: string } {
  const fingerprint = typeof input.fingerprint === "string" ? input.fingerprint.trim().toLowerCase() : "";
  if (!/^[0-9a-f]{16}$/.test(fingerprint)) return { ok: false, error: "fingerprint_invalid" };
  const reason = typeof input.reason === "string" ? input.reason.replace(/\s+/g, " ").trim() : "";
  if (reason.length < MIN_ALLOW_REASON) return { ok: false, error: "reason_too_short" };
  if (reason.length > MAX_ALLOW_REASON) return { ok: false, error: "reason_too_long" };
  return { ok: true, reason, fingerprint };
}
