import { describe, expect, it } from "vitest";
import { azureBlobUrl, azureTokenRequest, gcsTokenExchangeBody, gcsUploadUrl, ndjsonBody, objectKey, streamSubject, tokenAudience, validateObjectConfig } from "../auditObjectSink";

const provider = "//iam.googleapis.com/projects/123456789/locations/global/workloadIdentityPools/v19-pool/providers/v19-oidc";

describe("validateObjectConfig", () => {
  it("accepts S3, Azure Blob and Cloud Storage settings and derives the destination", () => {
    expect(validateObjectConfig("s3", { bucket: "acme-audit", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/v19-audit", prefix: "logs" })).toEqual({ ok: true, config: { bucket: "acme-audit", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/v19-audit", prefix: "logs/" }, url: "https://acme-audit.s3.us-east-1.amazonaws.com/" });
    expect(validateObjectConfig("azure_blob", { account: "acmeaudit", container: "v19-audit", tenantId: "11111111-2222-3333-4444-555555555555", clientId: "AAAAAAAA-2222-3333-4444-555555555555" })).toMatchObject({ ok: true, url: "https://acmeaudit.blob.core.windows.net/v19-audit/", config: { clientId: "aaaaaaaa-2222-3333-4444-555555555555" } });
    expect(validateObjectConfig("gcs", { bucket: "acme-audit", workloadIdentityProvider: provider, serviceAccount: "v19-audit@acme-prod.iam.gserviceaccount.com" })).toMatchObject({ ok: true, url: "https://storage.googleapis.com/acme-audit/" });
  });
  it("refuses fields of another kind, bad names, China regions and escaping prefixes", () => {
    expect(validateObjectConfig("s3", { bucket: "acme", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/x", container: "c" }).ok).toBe(false);
    expect(validateObjectConfig("s3", { bucket: "Acme_Bucket", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/x" }).ok).toBe(false);
    expect(validateObjectConfig("s3", { bucket: "acme", region: "cn-north-1", roleArn: "arn:aws:iam::123456789012:role/x" }).ok).toBe(false);
    expect(validateObjectConfig("s3", { bucket: "acme", region: "us-east-1", roleArn: "arn:aws:iam::123:role/x" }).ok).toBe(false);
    expect(validateObjectConfig("s3", { bucket: "acme", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/x", prefix: "../up" }).ok).toBe(false);
    expect(validateObjectConfig("s3", { bucket: "acme", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/x", prefix: "/abs" }).ok).toBe(false);
    expect(validateObjectConfig("azure_blob", { account: "acme.evil.com", container: "c1x", tenantId: "11111111-2222-3333-4444-555555555555", clientId: "11111111-2222-3333-4444-555555555555" }).ok).toBe(false);
    expect(validateObjectConfig("gcs", { bucket: "acme", workloadIdentityProvider: "https://evil.example/x" }).ok).toBe(false);
    expect(validateObjectConfig("gcs", [] as unknown).ok).toBe(false);
  });
});

describe("tokens and objects", () => {
  it("gives each stream its own subject and each cloud its own audience", () => {
    expect(streamSubject("org1", "SOC archive")).toBe("org:org1:audit-stream:SOC_archive");
    expect(tokenAudience("s3", { bucket: "b", region: "us-east-1", roleArn: "r" })).toBe("sts.amazonaws.com");
    expect(tokenAudience("azure_blob", { account: "a", container: "c", tenantId: "t", clientId: "c" })).toBe("api://AzureADTokenExchange");
    expect(tokenAudience("gcs", { bucket: "b", workloadIdentityProvider: provider })).toBe(`https:${provider}`);
  });
  it("names an object after its first event, so a retry writes the same object", () => {
    const first = { id: "evt:1", occurredAt: new Date("2026-12-01T09:10:11.123Z") };
    expect(objectKey("logs/", "org1", first)).toBe("logs/v19-audit/org1/2026/12/01/20261201T091011123Z_evt_1.ndjson");
    expect(objectKey(undefined, "org1", first)).toBe(objectKey(undefined, "org1", { ...first }));
  });
  it("writes one JSON line per event", () => {
    const row = { id: "a", occurredAt: new Date("2026-12-01T09:00:00Z"), action: "release.created", outcome: "ok", actorKind: "user", actorUserId: "u1", entityRef: "release:r", correlationId: null, source: "workflow", errorCode: null };
    const body = ndjsonBody("org1", [row, { ...row, id: "b" }]);
    expect(body.trim().split("\n").map((l) => JSON.parse(l).id)).toEqual(["a", "b"]);
    expect(ndjsonBody("org1", [])).toBe("");
  });
  it("builds the token exchanges and upload addresses", () => {
    const az = azureTokenRequest({ account: "a", container: "c", tenantId: "t1", clientId: "c1" }, "jwt");
    expect(az.url).toBe("https://login.microsoftonline.com/t1/oauth2/v2.0/token");
    expect(new URLSearchParams(az.body).get("client_assertion")).toBe("jwt");
    expect(new URLSearchParams(az.body).get("scope")).toBe("https://storage.azure.com/.default");
    expect(JSON.parse(gcsTokenExchangeBody({ bucket: "b", workloadIdentityProvider: provider }, "jwt"))).toMatchObject({ audience: provider, subjectToken: "jwt", subjectTokenType: "urn:ietf:params:oauth:token-type:jwt" });
    expect(azureBlobUrl({ account: "acme", container: "audit", tenantId: "t", clientId: "c" }, "v19-audit/o/x y.ndjson")).toBe("https://acme.blob.core.windows.net/audit/v19-audit/o/x%20y.ndjson");
    expect(gcsUploadUrl({ bucket: "b", workloadIdentityProvider: provider }, "v19-audit/o/x.ndjson")).toBe("https://storage.googleapis.com/upload/storage/v1/b/b/o?uploadType=media&name=v19-audit%2Fo%2Fx.ndjson");
  });
});
