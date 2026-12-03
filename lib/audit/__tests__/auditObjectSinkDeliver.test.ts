// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { sendAuditObject, type ObjectSinkDeps } from "../auditObjectSinkDeliver";

const now = new Date("2026-12-01T10:00:00Z");
const rows = [{ id: "a", occurredAt: new Date("2026-12-01T09:10:00Z"), action: "release.created", outcome: "ok", actorKind: "user", actorUserId: "u1", entityRef: "release:r", correlationId: null, source: "workflow", errorCode: null }];
const provider = "//iam.googleapis.com/projects/123456789/locations/global/workloadIdentityPools/v19-pool/providers/v19-oidc";
let deps: ObjectSinkDeps & { fetchImpl: ReturnType<typeof vi.fn>; sign: ReturnType<typeof vi.fn>; s3Put: ReturnType<typeof vi.fn> };
const respond = (...replies: Array<[number, string]>) => { for (const [status, body] of replies) deps.fetchImpl.mockResolvedValueOnce(new Response(body, { status })); };
beforeEach(() => {
  deps = { fetchImpl: vi.fn(), sign: vi.fn(async () => "v19.jwt.token"), s3Put: vi.fn(async () => undefined) } as never;
});

it("S3: signs a stream token for STS, assumes the role and writes the object with the temporary keys", async () => {
  respond([200, "<AssumeRoleWithWebIdentityResponse><Credentials><AccessKeyId>ASIA1</AccessKeyId><SecretAccessKey>sec</SecretAccessKey><SessionToken>tok</SessionToken></Credentials></AssumeRoleWithWebIdentityResponse>"]);
  const r = await sendAuditObject({ kind: "s3", config: { bucket: "acme-audit", region: "eu-west-1", roleArn: "arn:aws:iam::123456789012:role/v19-audit" }, workspaceId: "org1", streamName: "archive", rows, now }, deps);
  expect(r).toEqual({ ok: true, key: "v19-audit/org1/2026/12/01/20261201T091000000Z_a.ndjson" });
  expect(deps.sign).toHaveBeenCalledWith(expect.objectContaining({ sub: "org:org1:audit-stream:archive", aud: "sts.amazonaws.com", v19_org: "org1", exp: Math.floor(now.getTime() / 1000) + 600 }));
  const [url, init] = deps.fetchImpl.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("https://sts.eu-west-1.amazonaws.com/");
  expect(init.redirect).toBe("manual");
  expect(new URLSearchParams(String(init.body)).get("WebIdentityToken")).toBe("v19.jwt.token");
  expect(deps.s3Put).toHaveBeenCalledWith(expect.objectContaining({ bucket: "acme-audit", region: "eu-west-1", credentials: { accessKeyId: "ASIA1", secretAccessKey: "sec", sessionToken: "tok" } }));
});

it("S3: reports a refused role or a refused write without the details of either", async () => {
  respond([403, "<Error>AccessDenied</Error>"]);
  expect(await sendAuditObject({ kind: "s3", config: { bucket: "acme-audit", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/x" }, workspaceId: "o", streamName: "s", rows, now }, deps)).toEqual({ ok: false, error: "aws_sts_http_403" });
  respond([200, "<Credentials><AccessKeyId>A</AccessKeyId><SecretAccessKey>B</SecretAccessKey><SessionToken>C</SessionToken></Credentials>"]);
  deps.s3Put.mockRejectedValueOnce(Object.assign(new Error("denied"), { $metadata: { httpStatusCode: 403 } }));
  expect(await sendAuditObject({ kind: "s3", config: { bucket: "acme-audit", region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/x" }, workspaceId: "o", streamName: "s", rows, now }, deps)).toEqual({ ok: false, error: "s3_put_http_403" });
});

it("Azure: trades the token at Entra and puts a block blob with the storage token", async () => {
  respond([200, JSON.stringify({ access_token: "az-token" })], [201, ""]);
  const r = await sendAuditObject({ kind: "azure_blob", config: { account: "acmeaudit", container: "audit", tenantId: "t1", clientId: "c1" }, workspaceId: "org1", streamName: "archive", rows, now }, deps);
  expect(r.ok).toBe(true);
  expect(deps.sign).toHaveBeenCalledWith(expect.objectContaining({ aud: "api://AzureADTokenExchange" }));
  const [url, init] = deps.fetchImpl.mock.calls[1] as [string, RequestInit];
  expect(url).toBe("https://acmeaudit.blob.core.windows.net/audit/v19-audit/org1/2026/12/01/20261201T091000000Z_a.ndjson");
  expect(init.method).toBe("PUT");
  expect(init.headers).toMatchObject({ Authorization: "Bearer az-token", "x-ms-blob-type": "BlockBlob" });
});

it("Google: exchanges at STS, impersonates the service account when set, then uploads", async () => {
  respond([200, JSON.stringify({ access_token: "fed" })], [200, JSON.stringify({ accessToken: "sa" })], [200, "{}"]);
  const r = await sendAuditObject({ kind: "gcs", config: { bucket: "acme-audit", workloadIdentityProvider: provider, serviceAccount: "v19@acme-prod.iam.gserviceaccount.com" }, workspaceId: "org1", streamName: "archive", rows, now }, deps);
  expect(r.ok).toBe(true);
  expect(deps.sign).toHaveBeenCalledWith(expect.objectContaining({ aud: `https:${provider}` }));
  expect((deps.fetchImpl.mock.calls[1] as [string, RequestInit])[1].headers).toMatchObject({ Authorization: "Bearer fed" });
  const [url, init] = deps.fetchImpl.mock.calls[2] as [string, RequestInit];
  expect(url).toContain("https://storage.googleapis.com/upload/storage/v1/b/acme-audit/o?uploadType=media&name=v19-audit%2Forg1");
  expect(init.headers).toMatchObject({ Authorization: "Bearer sa" });
});

it("refuses to send without a configured issuer, and reports timeouts and unreadable tokens", async () => {
  deps.sign.mockResolvedValueOnce(null);
  expect(await sendAuditObject({ kind: "gcs", config: { bucket: "b-1", workloadIdentityProvider: provider }, workspaceId: "o", streamName: "s", rows, now }, deps)).toEqual({ ok: false, error: "issuer_not_configured" });
  expect(deps.fetchImpl).not.toHaveBeenCalled();
  deps.fetchImpl.mockRejectedValueOnce(Object.assign(new Error("aborted"), { name: "AbortError" }));
  expect(await sendAuditObject({ kind: "gcs", config: { bucket: "b-1", workloadIdentityProvider: provider }, workspaceId: "o", streamName: "s", rows, now }, deps)).toEqual({ ok: false, error: "gcp_sts_timeout" });
  respond([200, "not json"]);
  expect(await sendAuditObject({ kind: "azure_blob", config: { account: "a12", container: "c12", tenantId: "t", clientId: "c" }, workspaceId: "o", streamName: "s", rows, now }, deps)).toEqual({ ok: false, error: "azure_token_unreadable" });
});
