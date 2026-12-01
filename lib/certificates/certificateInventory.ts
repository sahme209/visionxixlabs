/**
 * Certificate inventory (pure). A workspace records the TLS certificates its services depend on, either
 * by uploading the public PEM chain or by naming an endpoint V19 checks every day. Expired certificates
 * cause outages that cost hours of downtime; V19 warns before expiry (`certificate.expiring`), again at
 * expiry (`certificate.expired`), and an environment tagged `cert-gate:on` takes no deployment while one
 * of its certificates is expired or expires within a week.
 *
 * Only public certificates are stored. Input containing a private key is refused, never parsed or kept.
 */
import { X509Certificate } from "node:crypto";

export const CERT_GATE_TAG = "cert-gate:on";
/** The gate refuses a deploy when an environment certificate expires within this many days. */
export const CERT_GATE_DAYS = 7;
export const DEFAULT_WARN_DAYS = 30;
export const MAX_CHAIN_LENGTH = 10;
export const MAX_CERTIFICATES = 200;
const DAY_MS = 86_400_000;

export interface CertificateFacts {
  subject: string;
  issuer: string;
  sans: string[];
  serialNumber: string;
  fingerprint256: string;
  notBefore: Date;
  notAfter: Date;
  chainLength: number;
  /** Every certificate in the chain is issued and signed by the next one. */
  chainComplete: boolean;
}

export type ParseResult = { ok: true; facts: CertificateFacts } | { ok: false; error: "private_key_refused" | "no_certificate" | "chain_too_long" | "certificate_invalid" };

const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

/** Facts about a leaf certificate and its chain (leaf first). */
export function describeChain(chain: readonly X509Certificate[]): CertificateFacts {
  const leaf = chain[0];
  let chainComplete = true;
  for (let i = 0; i + 1 < chain.length; i++) {
    if (!chain[i].checkIssued(chain[i + 1]) || !chain[i].verify(chain[i + 1].publicKey)) { chainComplete = false; break; }
  }
  return {
    subject: oneLine(leaf.subject),
    issuer: oneLine(leaf.issuer),
    sans: parseSans(leaf.subjectAltName),
    serialNumber: leaf.serialNumber,
    fingerprint256: leaf.fingerprint256,
    notBefore: new Date(leaf.validFrom),
    notAfter: new Date(leaf.validTo),
    chainLength: chain.length,
    chainComplete,
  };
}

/** Parse an uploaded PEM chain, leaf first. Private keys are refused outright. */
export function parsePemChain(pem: string): ParseResult {
  if (/PRIVATE KEY/.test(pem)) return { ok: false, error: "private_key_refused" };
  const blocks = pem.match(PEM_BLOCK) ?? [];
  if (blocks.length === 0) return { ok: false, error: "no_certificate" };
  if (blocks.length > MAX_CHAIN_LENGTH) return { ok: false, error: "chain_too_long" };
  try {
    return { ok: true, facts: describeChain(blocks.map((b) => new X509Certificate(b))) };
  } catch {
    return { ok: false, error: "certificate_invalid" };
  }
}

function oneLine(dn: string): string {
  return dn.split("\n").filter(Boolean).join(", ").slice(0, 500);
}

/** "DNS:a.example, IP Address:1.2.3.4" → ["a.example", "1.2.3.4"]. */
export function parseSans(subjectAltName: string | undefined): string[] {
  if (!subjectAltName) return [];
  return subjectAltName.split(",").map((s) => s.trim().replace(/^(DNS|IP Address):/, "")).filter(Boolean).slice(0, 100);
}

export type ExpiryLevel = "ok" | "expiring" | "expired";

export function expiryStatus(notAfter: Date, now: Date, warnDays: number): { level: ExpiryLevel; daysLeft: number } {
  const msLeft = notAfter.getTime() - now.getTime();
  const daysLeft = Math.floor(msLeft / DAY_MS);
  if (msLeft <= 0) return { level: "expired", daysLeft };
  return { level: msLeft < warnDays * DAY_MS ? "expiring" : "ok", daysLeft };
}

const RANK: Record<ExpiryLevel, number> = { ok: 0, expiring: 1, expired: 2 };

/**
 * The webhook to send when a certificate's level changes. Each level is announced once; a renewed
 * certificate goes back to "ok" quietly, so its next expiry is announced again.
 */
export function alertTransition(previous: string, current: ExpiryLevel): { notify: "certificate.expiring" | "certificate.expired" | null; level: ExpiryLevel } {
  const prev = (previous in RANK ? previous : "ok") as ExpiryLevel;
  if (RANK[current] <= RANK[prev]) return { notify: null, level: current };
  return { notify: current === "expired" ? "certificate.expired" : "certificate.expiring", level: current };
}

export function certGateEnabled(tags: readonly string[] | null | undefined): boolean {
  return Array.isArray(tags) && tags.includes(CERT_GATE_TAG);
}

export type CertGateDecision =
  | { ok: true }
  | { ok: false; error: "certificate_expiring"; certificates: Array<{ name: string; notAfter: string; daysLeft: number }>; message: string };

/** The deploy gate: no deployment while an environment certificate is expired or expires within a week. */
export function decideCertificateGate(environmentSlug: string, certs: ReadonlyArray<{ name: string; notAfter: Date }>, now: Date): CertGateDecision {
  const due = certs
    .map((c) => ({ name: c.name, notAfter: c.notAfter, ...expiryStatus(c.notAfter, now, CERT_GATE_DAYS) }))
    .filter((c) => c.level !== "ok")
    .sort((a, b) => a.notAfter.getTime() - b.notAfter.getTime());
  if (due.length === 0) return { ok: true };
  const first = due[0];
  const when = first.level === "expired" ? "has expired" : `expires in ${Math.max(first.daysLeft, 0)} day${first.daysLeft === 1 ? "" : "s"}`;
  return {
    ok: false,
    error: "certificate_expiring",
    certificates: due.slice(0, 20).map((c) => ({ name: c.name, notAfter: c.notAfter.toISOString(), daysLeft: c.daysLeft })),
    message: `The certificate ${first.name} for ${environmentSlug} ${when}${due.length > 1 ? ` (and ${due.length - 1} more)` : ""}. Renew it and update V19's certificate library, or remove the cert-gate:on tag.`,
  };
}
