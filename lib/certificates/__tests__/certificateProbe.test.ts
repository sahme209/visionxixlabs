// @vitest-environment node
import { EventEmitter } from "node:events";
import { X509Certificate } from "node:crypto";
import { expect, it, vi } from "vitest";
import { CA_PEM, LEAF_PEM } from "./fixtures";
vi.mock("server-only", () => ({}));
import { endpointAllowed, probeEndpointCertificate } from "../certificateProbe";

const leaf = new X509Certificate(LEAF_PEM), ca = new X509Certificate(CA_PEM);

function fakeSocket(emit: "secureConnect" | "error" | null) {
  const s = Object.assign(new EventEmitter(), {
    authorized: true,
    destroy: vi.fn(),
    getPeerCertificate: () => {
      const root: Record<string, unknown> = { raw: ca.raw, fingerprint256: ca.fingerprint256 };
      root.issuerCertificate = root;
      return { raw: leaf.raw, fingerprint256: leaf.fingerprint256, issuerCertificate: root };
    },
  });
  if (emit) setTimeout(() => s.emit(emit, new Error("x")), 0);
  return s;
}

it("allows public names and TLS ports, refuses private, local and odd ports", () => {
  expect(endpointAllowed("api.example.com", 443)).toEqual({ ok: true });
  expect(endpointAllowed("api.example.com", 8443)).toEqual({ ok: true });
  expect(endpointAllowed("api.example.com", 22)).toEqual({ ok: false, error: "port_not_allowed" });
  expect(endpointAllowed("10.0.0.5", 443)).toEqual({ ok: false, error: "private_address_blocked" });
  expect(endpointAllowed("127.0.0.1", 443)).toEqual({ ok: false, error: "private_address_blocked" });
  expect(endpointAllowed("db.localhost", 443)).toEqual({ ok: false, error: "host_invalid" });
  expect(endpointAllowed("not a host", 443)).toEqual({ ok: false, error: "host_invalid" });
});

it("refuses a name that resolves to a private address before connecting", async () => {
  const connect = vi.fn();
  expect(await probeEndpointCertificate("sneaky.example.com", 443, { lookup: async () => [{ address: "169.254.169.254" }], connect })).toEqual({ ok: false, error: "private_address_blocked" });
  expect(connect).not.toHaveBeenCalled();
});

it("connects to the resolved address with the name for SNI and reads the chain", async () => {
  let opts: Record<string, unknown> = {};
  const r = await probeEndpointCertificate("api.example.com", 443, { lookup: async () => [{ address: "93.184.216.34" }], connect: ((o: Record<string, unknown>) => { opts = o; return fakeSocket("secureConnect"); }) as never });
  expect(opts).toMatchObject({ host: "93.184.216.34", servername: "api.example.com", port: 443, rejectUnauthorized: false });
  expect(r).toMatchObject({ ok: true, trusted: true, facts: { chainLength: 2, chainComplete: true, sans: ["api.example.com", "www.example.com"] } });
});

it("reports TLS errors", async () => {
  expect(await probeEndpointCertificate("api.example.com", 443, { lookup: async () => [{ address: "93.184.216.34" }], connect: (() => fakeSocket("error")) as never })).toEqual({ ok: false, error: "tls_error" });
});
