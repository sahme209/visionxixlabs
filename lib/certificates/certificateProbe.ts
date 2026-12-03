import "server-only";

import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { X509Certificate } from "node:crypto";
import tls from "node:tls";
import { isLoopbackAddress, isNonPublicAddress } from "@/lib/security/publicAddress";
import { describeChain, type CertificateFacts } from "./certificateInventory";

const TIMEOUT_MS = 10_000;
/** HTTPS and the common TLS service ports, or any unprivileged port. */
const ALLOWED_LOW_PORTS = new Set([443, 465, 636, 853, 993, 995]);
const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export type ProbeResult = { ok: true; facts: CertificateFacts; trusted: boolean } | { ok: false; error: string };

export function endpointAllowed(host: string, port: number): { ok: true } | { ok: false; error: string } {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !(ALLOWED_LOW_PORTS.has(port) || port >= 1024)) return { ok: false, error: "port_not_allowed" };
  if (isIP(host)) return isLoopbackAddress(host) || isNonPublicAddress(host) ? { ok: false, error: "private_address_blocked" } : { ok: true };
  if (!HOST.test(host) || host.toLowerCase().endsWith(".localhost")) return { ok: false, error: "host_invalid" };
  return { ok: true };
}

type Lookup = (host: string) => Promise<Array<{ address: string }>>;
type Connect = (opts: tls.ConnectionOptions) => tls.TLSSocket;

/**
 * Read the certificate chain an endpoint presents. The name is resolved once and V19 connects to that
 * address (with the name for SNI), so a name can't be switched to a private address between the check
 * and the connection. Trust is reported, not required: an untrusted chain is still inventoried.
 */
export async function probeEndpointCertificate(host: string, port: number, deps: { lookup?: Lookup; connect?: Connect } = {}): Promise<ProbeResult> {
  const allowed = endpointAllowed(host, port);
  if (!allowed.ok) return allowed;
  let address = host;
  if (!isIP(host)) {
    let addresses: Array<{ address: string }>;
    try { addresses = await (deps.lookup ?? ((h) => dnsLookup(h, { all: true, verbatim: true })))(host); } catch { return { ok: false, error: "host_unresolvable" }; }
    if (addresses.length === 0) return { ok: false, error: "host_unresolvable" };
    if (addresses.some((a) => isLoopbackAddress(a.address) || isNonPublicAddress(a.address))) return { ok: false, error: "private_address_blocked" };
    address = addresses[0].address;
  }
  const connect = deps.connect ?? tls.connect;
  return new Promise<ProbeResult>((resolve) => {
    let settled = false;
    const done = (r: ProbeResult) => { if (!settled) { settled = true; clearTimeout(timer); socket.destroy(); resolve(r); } };
    const socket = connect({ host: address, port, servername: isIP(host) ? undefined : host, rejectUnauthorized: false, ALPNProtocols: ["http/1.1"] });
    const timer = setTimeout(() => done({ ok: false, error: "timeout" }), TIMEOUT_MS);
    socket.once("error", () => done({ ok: false, error: "tls_error" }));
    socket.once("secureConnect", () => {
      try {
        const chain: X509Certificate[] = [];
        let peer: tls.DetailedPeerCertificate | undefined = socket.getPeerCertificate(true);
        const seen = new Set<string>();
        while (peer?.raw && !seen.has(peer.fingerprint256) && chain.length < 10) {
          seen.add(peer.fingerprint256);
          chain.push(new X509Certificate(peer.raw));
          peer = peer.issuerCertificate;
        }
        if (chain.length === 0) return done({ ok: false, error: "no_certificate" });
        done({ ok: true, facts: describeChain(chain), trusted: socket.authorized });
      } catch {
        done({ ok: false, error: "certificate_invalid" });
      }
    });
  });
}
