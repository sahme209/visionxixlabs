import { describe, expect, it } from "vitest";
import { alertTransition, certGateEnabled, decideCertificateGate, expiryStatus, parsePemChain, parseSans } from "../certificateInventory";
import { CA_PEM, LEAF_PEM, OTHER_CA_PEM } from "./fixtures";

const DAY = 86_400_000;

describe("parsePemChain", () => {
  it("reads the leaf and checks the chain", () => {
    const r = parsePemChain(`${LEAF_PEM}${CA_PEM}`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.facts.subject).toContain("CN=api.example.com");
    expect(r.facts.issuer).toContain("CN=Example Test CA");
    expect(r.facts.sans).toEqual(["api.example.com", "www.example.com"]);
    expect(r.facts.chainLength).toBe(2);
    expect(r.facts.chainComplete).toBe(true);
    expect(r.facts.fingerprint256).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(r.facts.notAfter.getTime()).toBeGreaterThan(r.facts.notBefore.getTime());
  });

  it("flags a chain whose next certificate did not issue the leaf", () => {
    const r = parsePemChain(`${LEAF_PEM}${OTHER_CA_PEM}`);
    expect(r.ok && r.facts.chainComplete).toBe(false);
  });

  it("refuses private keys, empty input, long chains and garbage", () => {
    expect(parsePemChain(`${LEAF_PEM}-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----`)).toEqual({ ok: false, error: "private_key_refused" });
    expect(parsePemChain("-----BEGIN EC PRIVATE KEY-----")).toEqual({ ok: false, error: "private_key_refused" });
    expect(parsePemChain("hello")).toEqual({ ok: false, error: "no_certificate" });
    expect(parsePemChain(LEAF_PEM.repeat(11))).toEqual({ ok: false, error: "chain_too_long" });
    expect(parsePemChain("-----BEGIN CERTIFICATE-----\nnotbase64\n-----END CERTIFICATE-----")).toEqual({ ok: false, error: "certificate_invalid" });
  });
});

describe("parseSans", () => {
  it("strips the type prefixes", () => {
    expect(parseSans("DNS:a.example, IP Address:203.0.113.5")).toEqual(["a.example", "203.0.113.5"]);
    expect(parseSans(undefined)).toEqual([]);
  });
});

describe("expiryStatus and alertTransition", () => {
  const notAfter = new Date("2027-01-31T00:00:00Z");
  it("classifies by the warning window", () => {
    expect(expiryStatus(notAfter, new Date(notAfter.getTime() - 40 * DAY), 30)).toEqual({ level: "ok", daysLeft: 40 });
    expect(expiryStatus(notAfter, new Date(notAfter.getTime() - 10 * DAY), 30)).toEqual({ level: "expiring", daysLeft: 10 });
    expect(expiryStatus(notAfter, notAfter, 30).level).toBe("expired");
  });
  it("announces each worse level once and resets quietly on renewal", () => {
    expect(alertTransition("ok", "expiring")).toEqual({ notify: "certificate.expiring", level: "expiring" });
    expect(alertTransition("expiring", "expiring")).toEqual({ notify: null, level: "expiring" });
    expect(alertTransition("expiring", "expired")).toEqual({ notify: "certificate.expired", level: "expired" });
    expect(alertTransition("ok", "expired")).toEqual({ notify: "certificate.expired", level: "expired" });
    expect(alertTransition("expired", "ok")).toEqual({ notify: null, level: "ok" });
    expect(alertTransition("bogus", "expiring").notify).toBe("certificate.expiring");
  });
});

describe("decideCertificateGate", () => {
  const now = new Date("2027-01-01T00:00:00Z");
  it("is on only with the tag", () => {
    expect(certGateEnabled(["cert-gate:on"])).toBe(true);
    expect(certGateEnabled(["tier:prod"])).toBe(false);
    expect(certGateEnabled(null)).toBe(false);
  });
  it("passes when every certificate has more than a week left", () => {
    expect(decideCertificateGate("prod", [{ name: "api", notAfter: new Date(now.getTime() + 30 * DAY) }], now)).toEqual({ ok: true });
    expect(decideCertificateGate("prod", [], now)).toEqual({ ok: true });
  });
  it("refuses with the soonest certificate first", () => {
    const r = decideCertificateGate("prod", [
      { name: "web", notAfter: new Date(now.getTime() + 5 * DAY) },
      { name: "api", notAfter: new Date(now.getTime() - DAY) },
      { name: "ok", notAfter: new Date(now.getTime() + 90 * DAY) },
    ], now);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toBe("certificate_expiring");
    expect(r.certificates.map((c) => c.name)).toEqual(["api", "web"]);
    expect(r.message).toBe("The certificate api for prod has expired (and 1 more). Renew it and update V19's certificate library, or remove the cert-gate:on tag.");
  });
});
