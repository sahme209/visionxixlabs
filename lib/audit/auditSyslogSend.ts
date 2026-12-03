import "server-only";

/**
 * Sends a syslog batch over TLS (RFC 5425). The host is resolved once, every address must be public, and
 * the connection goes to the vetted address with the hostname kept for certificate checking, so a DNS
 * answer that changes between the check and the connection can't steer audit data to an internal host.
 * Syslog has no application acknowledgement: a batch counts as delivered once every byte has been
 * written to the TLS connection and the connection closed without an error.
 */
import { connect as tlsConnect, type ConnectionOptions, type TLSSocket } from "node:tls";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isLoopbackAddress, isNonPublicAddress } from "@/lib/security/publicAddress";
import { syslogTarget } from "./auditStream";

export interface SyslogDeps {
  lookup: (host: string) => Promise<Array<{ address: string }>>;
  connect: (options: ConnectionOptions) => TLSSocket;
  timeoutMs: number;
  /** Tests only: lets a local collector on a private address receive. Never set in production. */
  allowPrivate?: boolean;
}

export const defaultSyslogDeps: SyslogDeps = {
  lookup: (host) => dnsLookup(host, { all: true, verbatim: true }),
  connect: (options) => tlsConnect(options),
  timeoutMs: 10_000,
};

export async function sendSyslog(url: string, body: string, deps: SyslogDeps = defaultSyslogDeps): Promise<{ ok: true } | { ok: false; error: string }> {
  const target = syslogTarget(url);
  if (!target) return { ok: false, error: "config_invalid" };
  let address = target.host;
  if (!isIP(target.host)) {
    let addresses: Array<{ address: string }>;
    try { addresses = await deps.lookup(target.host); } catch { return { ok: false, error: "network_error" }; }
    if (addresses.length === 0) return { ok: false, error: "network_error" };
    address = addresses[0].address;
    if (!deps.allowPrivate) {
      if (addresses.some((a) => isLoopbackAddress(a.address))) return { ok: false, error: "destination_refused:localhost_blocked" };
      if (addresses.some((a) => isNonPublicAddress(a.address))) return { ok: false, error: "destination_refused:private_ip_blocked" };
    }
  } else if (!deps.allowPrivate) {
    if (isLoopbackAddress(address)) return { ok: false, error: "destination_refused:localhost_blocked" };
    if (isNonPublicAddress(address)) return { ok: false, error: "destination_refused:private_ip_blocked" };
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = (result: { ok: true } | { ok: false; error: string }, socket?: TLSSocket) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // A finished send keeps its graceful close (the TLS close_notify and FIN follow the data).
      if (!result.ok) socket?.destroy();
      else socket?.unref?.();
      resolve(result);
    };
    let socket: TLSSocket;
    try {
      socket = deps.connect({ host: address, port: target.port, servername: isIP(target.host) ? undefined : target.host, rejectUnauthorized: true, minVersion: "TLSv1.2" });
    } catch { resolve({ ok: false, error: "network_error" }); return; }
    const timer = setTimeout(() => done({ ok: false, error: "timeout" }, socket), deps.timeoutMs);
    socket.once("error", (err: NodeJS.ErrnoException) => {
      const code = String(err?.code ?? "");
      done({ ok: false, error: /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|HOSTNAME|ALTNAME/i.test(code) ? "tls_certificate_refused" : "network_error" }, socket);
    });
    socket.once("secureConnect", () => {
      socket.end(body, () => done({ ok: true }, socket));
    });
  });
}
