// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, createServer, type Server } from "node:tls";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { sendSyslog, type SyslogDeps } from "../auditSyslogSend";
import { buildSyslogBatch } from "../auditStream";

// A real TLS syslog collector on this machine, with a certificate for "siem.test".
let server: Server; let port = 0; let cert = ""; const received: string[] = [];
const dir = mkdtempSync(join(tmpdir(), "v19-syslog-"));
let haveOpenssl = true;
beforeAll(async () => {
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=siem.test", "-addext", "subjectAltName=DNS:siem.test", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem")], { stdio: "ignore" });
  } catch { haveOpenssl = false; return; }
  cert = readFileSync(join(dir, "c.pem"), "utf8");
  server = createServer({ key: readFileSync(join(dir, "k.pem")), cert }, (socket) => { let buf = ""; socket.on("data", (d) => { buf += d.toString("utf8"); }); socket.on("end", () => { received.push(buf); }); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as { port: number }).port;
});
afterAll(() => { server?.close(); rmSync(dir, { recursive: true, force: true }); });

const deps = (over: Partial<SyslogDeps> = {}): SyslogDeps => ({ lookup: async () => [{ address: "127.0.0.1" }], connect: (o) => connect({ ...o, ca: cert }), timeoutMs: 5000, allowPrivate: true, ...over });
const row = { id: "e1", occurredAt: new Date("2026-12-03T10:00:00.000Z"), action: "deploy.approved", outcome: "success", actorKind: "user", actorUserId: "u1", entityRef: "deployment:d1", correlationId: "c1", source: "live", errorCode: null };

describe("syslog over TLS", () => {
  it("delivers framed CEF messages to a real TLS collector, checking its certificate", async () => {
    if (!haveOpenssl) return;
    const body = buildSyslogBatch("o1", [row, { ...row, id: "e2" }]);
    expect(await sendSyslog(`tls://siem.test:${port}`, body, deps())).toEqual({ ok: true });
    await vi.waitFor(() => expect(received.join("")).toBe(body));
    expect(received.join("")).toContain("CEF:0|Vision XIX Labs|V19|1|deploy.approved|");
  });
  it("refuses a collector whose certificate doesn't match the hostname", async () => {
    if (!haveOpenssl) return;
    expect(await sendSyslog(`tls://other.test:${port}`, "x", deps())).toEqual({ ok: false, error: "tls_certificate_refused" });
  });
  it("refuses private and loopback addresses without connecting", async () => {
    const connectSpy = vi.fn();
    const strict = deps({ allowPrivate: false, connect: connectSpy as unknown as SyslogDeps["connect"] });
    expect(await sendSyslog("tls://siem.test:6514", "x", strict)).toEqual({ ok: false, error: "destination_refused:localhost_blocked" });
    expect(await sendSyslog("tls://siem.test:6514", "x", { ...strict, lookup: async () => [{ address: "10.0.0.5" }] })).toEqual({ ok: false, error: "destination_refused:private_ip_blocked" });
    expect(await sendSyslog("tls://10.1.2.3:6514", "x", strict)).toEqual({ ok: false, error: "destination_refused:private_ip_blocked" });
    expect(await sendSyslog("udp://siem.test:514", "x", strict)).toEqual({ ok: false, error: "config_invalid" });
    expect(connectSpy).not.toHaveBeenCalled();
  });
  it("connects to the vetted address, keeping the hostname for the certificate", async () => {
    const seen: unknown[] = [];
    const fake = deps({ allowPrivate: false, lookup: async () => [{ address: "93.184.216.34" }], connect: ((o: unknown) => { seen.push(o); throw new Error("stop"); }) as unknown as SyslogDeps["connect"] });
    expect(await sendSyslog("tls://siem.acme.com", "x", fake)).toEqual({ ok: false, error: "network_error" });
    expect(seen[0]).toMatchObject({ host: "93.184.216.34", port: 6514, servername: "siem.acme.com", rejectUnauthorized: true, minVersion: "TLSv1.2" });
  });
});
