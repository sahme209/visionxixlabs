/**
 * Pure delivery-selection kernel — Phase 395.
 *
 * Given an event (kind + organizationId) and the full set of an
 * organization's webhook endpoints, return the subset that should
 * receive this event. Used by the fan-out producer.
 *
 * The actual Prisma lookup lives at the I/O boundary
 * (`dispatchWebhookEvent.ts`); this kernel handles the matching logic
 * so the lookup is a single SELECT and the rest stays test-isolated.
 *
 * Pure / no I/O.
 */

import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isLoopbackAddress, isNonPublicAddress } from "@/lib/security/publicAddress";
import type { WebhookEventKind } from "./webhookEventKinds";
import { endpointSubscribesTo } from "./webhookEventKinds";

export interface WebhookEndpointSelection {
  id: string;
  url: string;
  subscribedEvents: ReadonlyArray<string>;
  revokedAt: Date | null;
  /** Optional caller-supplied "is this endpoint healthy" hint. */
  consecutiveFailures?: number;
  /** Max consecutive failures before the endpoint auto-disables. */
  autoDisableThreshold?: number;
}

export type SkipReason =
  | "revoked"
  | "unsubscribed_event"
  | "auto_disabled_too_many_failures";

export interface SelectionResult {
  toDeliver: ReadonlyArray<{ id: string; url: string }>;
  skipped: ReadonlyArray<{ id: string; url: string; reason: SkipReason }>;
}

export function selectDeliveriesForEvent(args: {
  endpoints: ReadonlyArray<WebhookEndpointSelection>;
  eventKind: WebhookEventKind;
}): SelectionResult {
  const toDeliver: { id: string; url: string }[] = [];
  const skipped: { id: string; url: string; reason: SkipReason }[] = [];

  for (const ep of args.endpoints) {
    if (ep.revokedAt !== null) {
      skipped.push({ id: ep.id, url: ep.url, reason: "revoked" });
      continue;
    }
    if (!endpointSubscribesTo(ep.subscribedEvents, args.eventKind)) {
      skipped.push({ id: ep.id, url: ep.url, reason: "unsubscribed_event" });
      continue;
    }
    if (
      typeof ep.autoDisableThreshold === "number" &&
      typeof ep.consecutiveFailures === "number" &&
      ep.consecutiveFailures >= ep.autoDisableThreshold
    ) {
      skipped.push({ id: ep.id, url: ep.url, reason: "auto_disabled_too_many_failures" });
      continue;
    }
    toDeliver.push({ id: ep.id, url: ep.url });
  }

  return { toDeliver, skipped };
}

/**
 * Pre-flight URL validation: only http(s), no localhost / private IPs
 * unless explicitly allowed. Pure — returns the validation reason
 * without making any network calls.
 */
export type UrlValidationFailure =
  | "wrong_protocol"
  | "private_ip_blocked"
  | "localhost_blocked"
  | "url_unparseable"
  | "credentials_in_url"
  | "host_unresolvable"
  | "port_not_allowed";

export interface UrlValidationResult {
  ok: boolean;
  reason?: UrlValidationFailure;
}

/** Hostnames that always mean this machine. */
function isLocalHostname(host: string): boolean {
  return host === "localhost" || host.endsWith(".localhost") || host === "localhost.localdomain";
}

/** URL.hostname keeps the brackets on IPv6 literals ("[::1]"); strip them before checking. */
export function webhookHostname(u: URL): string {
  const host = u.hostname.toLowerCase();
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}


export function validateWebhookUrl(
  raw: string,
  options: { allowPrivate?: boolean; allowHttp?: boolean } = {},
): UrlValidationResult {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, reason: "url_unparseable" };
  }

  if (u.protocol !== "https:" && !(options.allowHttp && u.protocol === "http:")) {
    return { ok: false, reason: "wrong_protocol" };
  }

  // Credentials in the URL would be stored and logged with it; send a header-based secret instead.
  if (u.username || u.password) return { ok: false, reason: "credentials_in_url" };
  // Standard HTTPS, or an unprivileged port. Blocks ports like 22 or 25 on someone else's host.
  const port = u.port === "" ? (u.protocol === "https:" ? 443 : 80) : Number(u.port);
  if (!(port === 443 || port === 80 || port >= 1024)) return { ok: false, reason: "port_not_allowed" };

  if (!options.allowPrivate) {
    const host = webhookHostname(u);
    if (isLocalHostname(host)) return { ok: false, reason: "localhost_blocked" };
    // WHATWG URL parsing already normalises numeric forms (2130706433, 0x7f.1) to dotted IPv4.
    if (isIP(host)) {
      if (isLoopbackAddress(host)) return { ok: false, reason: "localhost_blocked" };
      if (isNonPublicAddress(host)) return { ok: false, reason: "private_ip_blocked" };
    }
  }

  return { ok: true };
}

type AddressLookup = (host: string) => Promise<Array<{ address: string }>>;
const defaultAddressLookup: AddressLookup = (host) => dnsLookup(host, { all: true, verbatim: true });

/**
 * A public name can still point at a private address (localtest.me resolves to 127.0.0.1), so
 * before sending, resolve the host and refuse unless every address is public.
 */
export async function checkWebhookDestination(
  raw: string,
  options: { allowPrivate?: boolean; allowHttp?: boolean; lookup?: AddressLookup; requireResolvable?: boolean } = {},
): Promise<UrlValidationResult> {
  const syntactic = validateWebhookUrl(raw, options);
  if (!syntactic.ok || options.allowPrivate) return syntactic;
  const host = webhookHostname(new URL(raw));
  if (isIP(host)) return syntactic;
  let addresses: Array<{ address: string }>;
  try {
    addresses = await (options.lookup ?? defaultAddressLookup)(host);
  } catch {
    // When registering, a name that doesn't resolve is refused (it could later point anywhere).
    // At delivery time the send itself fails as a network error and is retried.
    return options.requireResolvable ? { ok: false, reason: "host_unresolvable" } : { ok: true };
  }
  if (options.requireResolvable && addresses.length === 0) return { ok: false, reason: "host_unresolvable" };
  if (addresses.some((a) => isLoopbackAddress(a.address))) return { ok: false, reason: "localhost_blocked" };
  if (addresses.some((a) => isNonPublicAddress(a.address))) return { ok: false, reason: "private_ip_blocked" };
  return { ok: true };
}
