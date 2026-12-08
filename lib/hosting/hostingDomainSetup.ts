/**
 * Custom domain setup for V19 Hosting, in plain words: where each domain stands, the exact DNS record to add, change
 * or remove (with what the domain answers today), and the www or bare-domain partner worth adding. Pure: the caller
 * does the DNS lookups and passes what the server reported about HTTPS.
 *
 * The order a person moves through: the server's address is known → an A record points at it (and only at it) →
 * no stray IPv6 record sends browsers or the certificate check elsewhere → the certificate is issued → ready.
 */

export type DomainStep = "waiting_server" | "dns_unknown" | "add_record" | "fix_record" | "remove_ipv6" | "waiting_https" | "https_failed" | "ready";

export interface DomainRecord {
  type: "A" | "AAAA";
  /** What to type in the DNS provider's name (host) field: "@" for the bare domain. */
  name: string;
  value: string;
  action: "add" | "change" | "remove";
  /** What the domain answers today, for a record to change or remove. */
  now: string[];
}

export interface DomainSetup {
  step: DomainStep;
  tone: "ok" | "warn" | "idle";
  headline: string;
  detail: string | null;
  /** The zone the records go in, e.g. example.com for app.example.com. */
  zone: string;
  records: DomainRecord[];
  /** www.<domain> for a bare domain, or the bare domain for www.<domain>, when the environment doesn't have it yet. */
  partner: string | null;
}

export interface DomainSetupInput {
  domain: string;
  publicIp: string | null | undefined;
  /** A answers for the domain; null when the lookup didn't finish (timeout or resolver failure). */
  ipv4: string[] | null;
  /** AAAA answers; null when unknown. */
  ipv6: string[] | null;
  https: { ok: boolean; error?: string | null; validTo?: string | null } | null;
  /** Every custom domain on the same environment, this one included. */
  siblings: string[];
}

// Public suffixes with two labels that people commonly register under; for anything else the zone is the last two labels.
const TWO_LABEL_SUFFIXES = new Set(["co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "com.au", "net.au", "org.au", "co.nz", "org.nz", "co.jp", "ne.jp", "or.jp", "com.br", "com.mx", "co.in", "co.za", "com.sg", "com.tr", "com.cn", "com.hk", "co.kr", "com.pk", "com.ar", "co.il"]);

/** The zone a domain's records live in and the name to type for it ("@" for the zone itself). */
export function recordName(domain: string): { zone: string; name: string } {
  const labels = domain.toLowerCase().replace(/\.$/, "").split(".");
  const take = labels.length >= 3 && TWO_LABEL_SUFFIXES.has(labels.slice(-2).join(".")) ? 3 : 2;
  if (labels.length <= take) return { zone: labels.join("."), name: "@" };
  return { zone: labels.slice(-take).join("."), name: labels.slice(0, -take).join(".") };
}

function partnerOf(domain: string, siblings: string[]): string | null {
  const d = domain.toLowerCase();
  const have = new Set(siblings.map((s) => s.toLowerCase()));
  const { zone, name } = recordName(d);
  if (name === "@") return have.has(`www.${d}`) ? null : `www.${d}`;
  if (name === "www") return have.has(zone) ? null : zone;
  return null;
}

const list = (xs: string[]) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, 2).join(", ")} and ${xs.length - 2} more`);

export function domainSetup(input: DomainSetupInput): DomainSetup {
  const { zone, name } = recordName(input.domain);
  const partner = partnerOf(input.domain, input.siblings);
  const base = { zone, partner };
  const ip = input.publicIp ?? null;
  if (!ip) {
    return { ...base, step: "waiting_server", tone: "idle", headline: "Waiting for the server's public address", detail: "The record to add shows here once the server reports where it can be reached.", records: [] };
  }
  const a: DomainRecord = { type: "A", name, value: ip, action: "add", now: [] };
  if (input.ipv4 === null) {
    return { ...base, step: "dns_unknown", tone: "idle", headline: "Couldn't look this domain up just now", detail: "The DNS lookup didn't answer in time. Check again in a moment; the record it needs is below.", records: [a] };
  }
  if (input.ipv4.length === 0) {
    return { ...base, step: "add_record", tone: "warn", headline: "Add an A record at your DNS provider", detail: `${input.domain} has no address yet. Add the record below in the DNS settings for ${zone}; most providers apply it within minutes.`, records: [a] };
  }
  const others = input.ipv4.filter((x) => x !== ip);
  if (others.length) {
    const here = input.ipv4.includes(ip);
    return { ...base, step: "fix_record", tone: "warn",
      headline: here ? `Also points at ${list(others)}` : `Points at ${list(others)}, not this server`,
      detail: here ? "Visitors land on either address at random. Keep only the A record for this server." : "Change the A record to this server's address. If the domain is behind a proxy such as Cloudflare, switch the proxy off (DNS only) so the certificate can be issued.",
      records: [{ ...a, action: "change", now: input.ipv4 }] };
  }
  const v6 = input.ipv6 ?? [];
  if (v6.length) {
    return { ...base, step: "remove_ipv6", tone: "warn", headline: "Remove the IPv6 (AAAA) record",
      detail: `The A record is right, but ${input.domain} also answers on IPv6 at ${list(v6)}. Browsers and the certificate check may use it and never reach this server. Remove it unless that address is this server.`,
      records: v6.map((value) => ({ type: "AAAA" as const, name, value, action: "remove" as const, now: [value] })) };
  }
  if (!input.https) {
    return { ...base, step: "waiting_https", tone: "idle", headline: "DNS is right. The HTTPS certificate is on its way", detail: "The server asks for a certificate on its own, usually within a few minutes of the record appearing.", records: [] };
  }
  if (!input.https.ok) {
    return { ...base, step: "https_failed", tone: "warn", headline: "DNS is right, but HTTPS isn't working yet",
      detail: input.https.error ? `The server said: ${input.https.error}` : "The certificate hasn't been issued. The server retries on its own.", records: [] };
  }
  const until = input.https.validTo ? ` until ${new Date(input.https.validTo).toISOString().slice(0, 10)}` : "";
  return { ...base, step: "ready", tone: "ok", headline: "Ready", detail: `Serving over HTTPS. The certificate is valid${until} and renews on its own.`, records: [] };
}

/** True when the domain needs something from a person (a record to add, change or remove). */
export function domainNeedsYou(step: DomainStep): boolean {
  return step === "add_record" || step === "fix_record" || step === "remove_ipv6";
}
