// @vitest-environment node
import { describe, expect, it } from "vitest";
import { SignJWT, generateKeyPair, type JWTVerifyGetKey } from "jose";
import { logEntryFromPush, verifyGcpPushToken } from "../gcpPush";

async function signer() {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const getKey: JWTVerifyGetKey = async () => publicKey;
  const sign = (claims: Record<string, unknown>, opts: { iss?: string; exp?: string } = {}) =>
    new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k" }).setIssuer(opts.iss ?? "https://accounts.google.com").setIssuedAt().setExpirationTime(opts.exp ?? "1h").sign(privateKey);
  return { getKey, sign };
}
const good = { aud: "v19-change-watch:org_abc123", email: "v19-change-watch@prod-project-1.iam.gserviceaccount.com", email_verified: true };

describe("verifyGcpPushToken", () => {
  it("reads the workspace and project from a valid push token", async () => {
    const { getKey, sign } = await signer();
    expect(await verifyGcpPushToken({ authorization: `Bearer ${await sign(good)}`, getKey })).toEqual({ ok: true, organizationId: "org_abc123", project: "prod-project-1", serviceAccount: good.email });
  });

  it("refuses missing, forged, expired and foreign-issuer tokens", async () => {
    const { getKey, sign } = await signer();
    const other = await signer();
    expect(await verifyGcpPushToken({ authorization: null, getKey })).toEqual({ ok: false, reason: "missing_token" });
    expect(await verifyGcpPushToken({ authorization: `Bearer ${await other.sign(good)}`, getKey })).toEqual({ ok: false, reason: "invalid_token" });
    expect(await verifyGcpPushToken({ authorization: `Bearer ${await sign(good, { exp: "-10m" })}`, getKey })).toEqual({ ok: false, reason: "invalid_token" });
    expect(await verifyGcpPushToken({ authorization: `Bearer ${await sign(good, { iss: "https://evil.example" })}`, getKey })).toEqual({ ok: false, reason: "invalid_token" });
  });

  it("requires the V19 audience and a verified project service account", async () => {
    const { getKey, sign } = await signer();
    const check = async (claims: Record<string, unknown>) => verifyGcpPushToken({ authorization: `Bearer ${await sign({ ...good, ...claims })}`, getKey });
    expect(await check({ aud: "https://visionxixlabs.com/api/v1/changes/observed/gcp" })).toEqual({ ok: false, reason: "wrong_audience" });
    expect(await check({ aud: "v19-change-watch:" })).toEqual({ ok: false, reason: "wrong_audience" });
    expect(await check({ email: "someone@gmail.com" })).toEqual({ ok: false, reason: "not_a_project_service_account" });
    expect(await check({ email: "123-compute@developer.gserviceaccount.com" })).toEqual({ ok: false, reason: "not_a_project_service_account" });
    expect(await check({ email_verified: false })).toEqual({ ok: false, reason: "not_a_project_service_account" });
  });
});

describe("logEntryFromPush", () => {
  it("decodes the log entry and rejects anything else", () => {
    const entry = { insertId: "x", protoPayload: { methodName: "v1.compute.firewalls.insert" } };
    expect(logEntryFromPush({ message: { data: Buffer.from(JSON.stringify(entry)).toString("base64") } })).toEqual(entry);
    expect(logEntryFromPush({ message: { data: Buffer.from("[1]").toString("base64") } })).toBeNull();
    expect(logEntryFromPush({ message: { data: "not base64 json" } })).toBeNull();
    expect(logEntryFromPush({})).toBeNull();
  });
});
