/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = "test-only-credential-key-that-is-long-enough-for-aes-gcm";
  const tables: Record<string, Array<Record<string, any>>> = { workspaceCustomerKey: [], releaseSecret: [], secretVersion: [], secretChangeRequest: [], workspaceProviderKey: [], workspaceMcpServer: [], tenantIntegrationConnection: [], externalGateConnection: [], auditStream: [], webhookEndpoint: [], hostingApp: [], hostingDatabase: [], workspaceIncidentWebhook: [], cloudAccount: [], cloudAccountCredential: [], workspaceCustomerKeyUse: [] };
  const match = (row: Record<string, any>, where: Record<string, any>) => Object.entries(where).every(([k, v]) => (v && typeof v === "object" && "not" in v ? row[k] !== v.not : v && typeof v === "object" && "in" in v ? v.in.includes(row[k]) : v && typeof v === "object" && "gte" in v ? row[k] >= v.gte : v && typeof v === "object" && "lt" in v ? row[k] < v.lt : row[k] === v));
  const model = (name: string) => ({
    findUnique: async ({ where }: any) => tables[name].find((r) => match(r, where)) ?? null,
    findFirst: async ({ where }: any) => { const r = tables[name].find((x) => match(x, where)); return r ? { ...r } : null; },
    findMany: async ({ where }: any) => tables[name].filter((r) => match(r, where)).map((r) => ({ ...r })),
    create: async ({ data }: any) => { tables[name].push({ ...data }); return data; },
    updateMany: async ({ where, data }: any) => { const rows = tables[name].filter((r) => match(r, where)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
    deleteMany: async ({ where }: any) => { const before = tables[name].length; tables[name] = tables[name].filter((r) => !match(r, where)); return { count: before - tables[name].length }; },
  });
  const prisma = Object.fromEntries(Object.keys(tables).map((n) => [n, model(n)]));
  const audits: Array<{ kind: string; detailJson: any }> = [];
  return { tables, prisma, audits };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: h.prisma }));
vi.mock("@/lib/credentials/credentialSigner", () => ({ signDeployToken: async () => "jwt" }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: async (_db: unknown, e: any) => { h.audits.push(e); return true; } }));

import {
  CUSTOMER_KEY_INPUT_TEXT, customerKeyPolicies, customerKeySentence, dataKeyId, decryptWithDataKey, encryptWithDataKey,
  envelopeKeyId, isCustomerKeyEnvelope, signV4, validateCustomerKeyInput,
} from "../customerKey";
import { decryptSecretValue, encryptSecretValue, forgetCachedDataKeys, checkCustomerKey, readCustomerKey, readCustomerKeyUses, removeCustomerKey, saveCustomerKey, type CustomerKeyDeps } from "../customerKeyServer";
import { encryptScopedCredential, decryptScopedCredential } from "../credentialVault";
import { secretContext } from "@/lib/releaseops/releaseSecrets";
import { readFileSync } from "node:fs";
import { byokEncryptionContext } from "@/lib/ai/workspaceByokPolicy";
import { readWorkspaceByokCredentials } from "@/lib/ai/workspaceByok";
import { openCredential, sealCredential } from "@/lib/integrations/connectorMarketplace/connectorCredentials";
import { connectorCredentialContext } from "@/lib/integrations/connectorMarketplace/connectorCredentialContext";
import { connectionCredentialContext } from "@/lib/integrations/tenantAuthorization";
import { connectionVaultContext } from "@/lib/externalGates/gateConnectionContext";
import { auditStreamTokenContext, openAuditStreamToken, sealAuditStreamToken } from "@/lib/audit/auditStreamToken";
import { encryptField, _resetEncryptionKeyCache } from "../fieldEncryption";
import { openWebhookSecret, sealWebhookSecret, webhookSecretContext } from "@/lib/webhooks/webhookSecret";
import { hostingDestinationContext, openHostingDestination, sealHostingDestination } from "@/lib/hosting/hostingDestinationSecret";
import { incidentWebhookContext } from "@/lib/incidents/incidentWebhookContext";
import { gcpAccountContext } from "@/lib/cloud/gcp/guided/accountContext";
import { cloudCredentialContext } from "@/lib/cloud/aws/enrollment/policy";
import { azureCredentialContext } from "@/lib/cloud/azure/enrollment/policy";
import { azureDelegatedContext } from "@/lib/cloud/azure/guided/delegatedContext";
import { readGcpGuidedSummary } from "@/lib/cloud/gcp/guided/summary";
import { hostingDatabasePasswordContext, openHostingDatabasePassword, sealHostingDatabasePassword } from "@/lib/hosting/hostingDatabasePassword";

const KEY = new Uint8Array(32).fill(7);
const KEY_ARN = "arn:aws:kms:us-east-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab";
const ROLE_ARN = "arn:aws:iam::123456789012:role/v19-customer-key";

describe("customer key rules", () => {
  it("signs requests exactly like AWS's published SigV4 example", () => {
    const headers = signV4({
      method: "GET", host: "iam.amazonaws.com", path: "/", query: "Action=ListUsers&Version=2010-05-08",
      headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" }, body: "",
      region: "us-east-1", service: "iam", amzDate: "20150830T123600Z",
      credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" },
    });
    expect(headers.authorization).toContain("Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7");
  });

  it("refuses aliases, bad ARNs and a key in another region", () => {
    expect(validateCustomerKeyInput({ region: "us-east-1", roleArn: ROLE_ARN, keyArn: KEY_ARN })).toEqual({ ok: true, value: { region: "us-east-1", roleArn: ROLE_ARN, keyArn: KEY_ARN } });
    expect(validateCustomerKeyInput({ region: "us-east-1", roleArn: ROLE_ARN, keyArn: "arn:aws:kms:us-east-1:123456789012:alias/mine" })).toEqual({ ok: false, error: "key_alias_not_allowed" });
    expect(validateCustomerKeyInput({ region: "us-west-2", roleArn: ROLE_ARN, keyArn: KEY_ARN })).toEqual({ ok: false, error: "key_region_mismatch" });
    expect(validateCustomerKeyInput({ region: "us-east-1", roleArn: "role", keyArn: KEY_ARN })).toEqual({ ok: false, error: "role_arn_invalid" });
    expect(validateCustomerKeyInput({ region: "nowhere", roleArn: ROLE_ARN, keyArn: KEY_ARN })).toEqual({ ok: false, error: "region_invalid" });
    expect(Object.keys(CUSTOMER_KEY_INPUT_TEXT)).toHaveLength(5);
  });

  it("binds every value to its record and its data key", () => {
    const id = dataKeyId("wrapped");
    const v = encryptWithDataKey(KEY, id, "s3cret", "ctx-a");
    expect(isCustomerKeyEnvelope(v)).toBe(true);
    expect(envelopeKeyId(v)).toBe(id);
    expect(v).not.toContain("s3cret");
    expect(decryptWithDataKey(KEY, v, "ctx-a")).toBe("s3cret");
    expect(() => decryptWithDataKey(KEY, v, "ctx-b")).toThrow();
    expect(() => decryptWithDataKey(new Uint8Array(32).fill(8), v, "ctx-a")).toThrow();
    expect(isCustomerKeyEnvelope(encryptScopedCredential("x", "c"))).toBe(false);
  });

  it("gives policies limited to this workspace's subject and encryption context", () => {
    const p = customerKeyPolicies({ issuerHost: "visionxixlabs.com/oidc", workspaceId: "ws_1", roleArn: ROLE_ARN, accountId: "123456789012" });
    const trust = JSON.parse(p.trustPolicy);
    expect(trust.Statement[0].Condition.StringEquals["visionxixlabs.com/oidc:sub"]).toBe("org:ws_1:customer-key");
    const key = JSON.parse(p.keyPolicyStatement);
    expect(key.Action).toEqual(["kms:GenerateDataKey", "kms:Decrypt"]);
    expect(key.Condition.StringEquals["kms:EncryptionContext:v19_workspace"]).toBe("ws_1");
  });

  it("says plainly what the owner controls", () => {
    const base = { region: null, keyArn: null, roleArn: null, lastUsedAt: null, lastError: null, lastErrorAt: null };
    expect(customerKeySentence({ ...base, configured: false, status: null })).toMatch(/its own keys/);
    expect(customerKeySentence({ ...base, configured: true, status: "unreachable" })).toMatch(/can't reach/);
  });
});

describe("customer key server", () => {
  let kmsUp = true;
  const calls: string[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push(String(url));
    if (String(url).includes("sts.")) return new Response("<AccessKeyId>A</AccessKeyId><SecretAccessKey>S</SecretAccessKey><SessionToken>T</SessionToken>", { status: 200 });
    if (!kmsUp) return new Response(JSON.stringify({ __type: "DisabledException" }), { status: 400, headers: { "x-amzn-RequestId": "11111111-2222-3333-4444-555555555555" } });
    const target = (init.headers as Record<string, string>)["x-amz-target"];
    const body = JSON.parse(String(init.body));
    expect(body.EncryptionContext).toEqual({ v19_workspace: "ws_1", v19_purpose: "secrets" });
    if (target === "TrentService.GenerateDataKey") return new Response(JSON.stringify({ Plaintext: Buffer.from(KEY).toString("base64"), CiphertextBlob: "d3JhcHBlZA==" }), { status: 200, headers: { "x-amzn-RequestId": "aaaaaaaa-0000-0000-0000-000000000001" } });
    return new Response(JSON.stringify({ Plaintext: Buffer.from(KEY).toString("base64") }), { status: 200, headers: { "x-amzn-RequestId": "dddddddd-0000-0000-0000-000000000002" } });
  }) as unknown as typeof fetch;
  let clock = new Date();
  const deps: CustomerKeyDeps = { fetchImpl, sign: async () => "jwt", now: () => clock };
  const ctx = secretContext("ws_1", "DB_URL", "env_1");

  beforeEach(() => {
    for (const t of Object.values(h.tables)) t.length = 0;
    h.audits.length = 0; calls.length = 0; kmsUp = true; clock = new Date();
    forgetCachedDataKeys();
    process.env.V19_CUSTOMER_KEYS = "on";
    h.tables.releaseSecret.push({ id: "rs1", organizationId: "ws_1", name: "DB_URL", environmentId: "env_1", ciphertext: encryptScopedCredential("postgres://x", ctx) });
  });

  const save = () => saveCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1", raw: { region: "us-east-1", roleArn: ROLE_ARN, keyArn: KEY_ARN } }, deps);

  it("records each call to the key with its KMS request ID, and failures too (round 27)", async () => {
    expect((await save()).ok).toBe(true);
    const gen = h.tables.workspaceCustomerKeyUse.find((u) => u.operation === "generate");
    expect(gen).toMatchObject({ organizationId: "ws_1", outcome: "ok", error: null, awsRequestId: "aaaaaaaa-0000-0000-0000-000000000001", keyArn: KEY_ARN });
    forgetCachedDataKeys();
    expect(await decryptSecretValue("ws_1", h.tables.releaseSecret[0].ciphertext, ctx, deps)).toBe("postgres://x");
    expect(h.tables.workspaceCustomerKeyUse.some((u) => u.operation === "decrypt" && u.outcome === "ok" && u.awsRequestId === "dddddddd-0000-0000-0000-000000000002")).toBe(true);
    const before = h.tables.workspaceCustomerKeyUse.length;
    expect(await decryptSecretValue("ws_1", h.tables.releaseSecret[0].ciphertext, ctx, deps)).toBe("postgres://x");
    expect(h.tables.workspaceCustomerKeyUse).toHaveLength(before);
    forgetCachedDataKeys(); kmsUp = false;
    await expect(decryptSecretValue("ws_1", h.tables.releaseSecret[0].ciphertext, ctx, deps)).rejects.toThrow(/customer_key_unreachable/);
    expect(h.tables.workspaceCustomerKeyUse.at(-1)).toMatchObject({ operation: "decrypt", outcome: "failed", error: "kms_decrypt_http_400_DisabledException", awsRequestId: "11111111-2222-3333-4444-555555555555" });
    const uses = await readCustomerKeyUses("ws_1", clock);
    expect(uses.length).toBe(h.tables.workspaceCustomerKeyUse.length);
    expect(uses.every((u) => typeof u.at === "string")).toBe(true);
    expect(await readCustomerKeyUses("ws_2", clock)).toEqual([]);
  });

  it("checks the key on demand, bypassing the cache, with the KMS request ID as proof (round 28)", async () => {
    expect(await checkCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toEqual({ ok: false, error: "nothing_configured" });
    await save();
    expect(await checkCustomerKey({ organizationId: "ws_1", role: "member", userId: "u2" }, deps)).toEqual({ ok: false, error: "owner_or_admin_required" });
    await decryptSecretValue("ws_1", h.tables.releaseSecret[0].ciphertext, ctx, deps); // warms the cache
    const before = h.tables.workspaceCustomerKeyUse.length;
    const r = await checkCustomerKey({ organizationId: "ws_1", role: "admin", userId: "u2" }, deps);
    expect(r).toMatchObject({ ok: true, check: { reachable: true, roundTrip: true, awsRequestId: "dddddddd-0000-0000-0000-000000000002", error: null } });
    expect(h.tables.workspaceCustomerKeyUse).toHaveLength(before + 1);
    expect(h.audits.at(-1)).toMatchObject({ kind: "customer_key.checked", actorUserId: "u2" });
    const secretBefore = h.tables.releaseSecret[0].ciphertext;
    kmsUp = false;
    const down = await checkCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps);
    expect(down).toMatchObject({ ok: true, check: { reachable: false, roundTrip: false, awsRequestId: "11111111-2222-3333-4444-555555555555", error: "kms_decrypt_http_400_DisabledException" } });
    expect(h.tables.releaseSecret[0].ciphertext).toBe(secretBefore);
  });

  it("is off until switched on, and only for owners", async () => {
    process.env.V19_CUSTOMER_KEYS = "";
    expect(await save()).toEqual({ ok: false, error: "not_available" });
    process.env.V19_CUSTOMER_KEYS = "on";
    expect(await saveCustomerKey({ organizationId: "ws_1", role: "admin", userId: "u1", raw: {} }, deps)).toEqual({ ok: false, error: "owner_required" });
    expect((await readCustomerKey("ws_1")).configured).toBe(false);
  });

  it("checks the key, moves existing secrets onto it and reads them back", async () => {
    expect(await save()).toEqual({ ok: true, moved: 1, failed: 0 });
    const stored = h.tables.releaseSecret[0].ciphertext;
    expect(isCustomerKeyEnvelope(stored)).toBe(true);
    expect(() => decryptScopedCredential(stored, ctx)).toThrow();
    expect(await decryptSecretValue("ws_1", stored, ctx, deps)).toBe("postgres://x");
    const fresh = await encryptSecretValue("ws_1", "new", ctx, deps);
    expect(isCustomerKeyEnvelope(fresh)).toBe(true);
    expect(h.audits.map((a) => a.kind)).toEqual(["customer_key.configured"]);
    expect(h.tables.workspaceCustomerKey[0].wrappedDataKey).toBe("d3JhcHBlZA==");
    expect(JSON.stringify(h.tables.workspaceCustomerKey[0])).not.toContain(Buffer.from(KEY).toString("base64"));
    expect(await save()).toEqual({ ok: false, error: "already_configured" });
  });

  it("refuses a key that doesn't work and keeps nothing", async () => {
    kmsUp = false;
    const r = await save();
    expect(r).toMatchObject({ ok: false, error: "key_check_failed", detail: "kms_generate_http_400_DisabledException" });
    expect(h.tables.workspaceCustomerKey).toHaveLength(0);
    expect(isCustomerKeyEnvelope(h.tables.releaseSecret[0].ciphertext)).toBe(false);
  });

  it("can't read once the customer turns the key off, and alerts once a day", async () => {
    await save();
    const stored = h.tables.releaseSecret[0].ciphertext;
    forgetCachedDataKeys(); kmsUp = false;
    await expect(decryptSecretValue("ws_1", stored, ctx, deps)).rejects.toThrow(/customer_key_unreachable/);
    await expect(decryptSecretValue("ws_1", stored, ctx, deps)).rejects.toThrow();
    expect(h.audits.filter((a) => a.kind === "customer_key.unreachable")).toHaveLength(1);
    expect((await readCustomerKey("ws_1")).status).toBe("unreachable");
    kmsUp = true;
    expect(await decryptSecretValue("ws_1", stored, ctx, deps)).toBe("postgres://x");
    expect(h.audits.at(-1)?.kind).toBe("customer_key.reachable_again");
  });

  it("removing moves secrets back to V19's keys; refused while unreachable unless abandoned", async () => {
    await save();
    forgetCachedDataKeys(); kmsUp = false;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toMatchObject({ ok: false, error: "key_unreachable" });
    kmsUp = true;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toEqual({ ok: true, moved: 1, lost: 0 });
    expect(decryptScopedCredential(h.tables.releaseSecret[0].ciphertext, ctx)).toBe("postgres://x");
    expect(h.tables.workspaceCustomerKey).toHaveLength(0);
  });

  it("abandoning an unreachable key deletes only the values it alone could open", async () => {
    await save();
    forgetCachedDataKeys(); kmsUp = false;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1", abandon: true }, deps)).toEqual({ ok: true, moved: 0, lost: 1 });
    expect(h.tables.releaseSecret).toHaveLength(0);
    expect(h.audits.at(-1)).toMatchObject({ kind: "customer_key.removed", detailJson: { abandoned: true, lost: 1 } });
  });

  it("seals the workspace's own AI provider keys with the customer key too, and moves them back on removal", async () => {
    const bctx = byokEncryptionContext("ws_1", "anthropic");
    h.tables.workspaceProviderKey.push({ organizationId: "ws_1", provider: "anthropic", encryptedKey: encryptScopedCredential("sk-ant-key", bctx) });
    expect(await save()).toEqual({ ok: true, moved: 2, failed: 0 });
    expect(isCustomerKeyEnvelope(h.tables.workspaceProviderKey[0].encryptedKey)).toBe(true);
    expect(await readWorkspaceByokCredentials("ws_1", { workspaceProviderKey: h.prisma.workspaceProviderKey } as never)).toEqual({ anthropic: [{ apiKey: "sk-ant-key" }] });
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toEqual({ ok: true, moved: 2, lost: 0 });
    expect(decryptScopedCredential(h.tables.workspaceProviderKey[0].encryptedKey, bctx)).toBe("sk-ant-key");
  });

  it("seals the Agent's connector sign-ins with the customer key, moves them back, and disables them if the key is abandoned", async () => {
    const cctx = connectorCredentialContext("ws_1", "srv_1");
    const token = { kind: "token" as const, token: "conn-token-123" };
    h.tables.workspaceMcpServer.push({ id: "srv_1", organizationId: "ws_1", enabled: true, credentialCiphertext: await sealCredential("ws_1", "srv_1", token) });
    expect(await save()).toEqual({ ok: true, moved: 2, failed: 0 });
    expect(isCustomerKeyEnvelope(h.tables.workspaceMcpServer[0].credentialCiphertext)).toBe(true);
    expect(await openCredential("ws_1", "srv_1", h.tables.workspaceMcpServer[0].credentialCiphertext)).toEqual(token);
    expect(await openCredential("ws_2", "srv_1", h.tables.workspaceMcpServer[0].credentialCiphertext)).toBeNull();
    expect(isCustomerKeyEnvelope(await sealCredential("ws_1", "srv_1", token))).toBe(true);
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toEqual({ ok: true, moved: 2, lost: 0 });
    expect(JSON.parse(decryptScopedCredential(h.tables.workspaceMcpServer[0].credentialCiphertext, cctx))).toEqual(token);
    await save();
    forgetCachedDataKeys(); kmsUp = false;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1", abandon: true }, deps)).toEqual({ ok: true, moved: 0, lost: 2 });
    expect(h.tables.workspaceMcpServer[0]).toMatchObject({ credentialCiphertext: null, enabled: false, lastCheckOutcome: "sign_in_lost" });
  });

  it("seals signal, Batches and Airflow connection credentials with the customer key, leaves other integrations alone, and pauses them if the key is abandoned", async () => {
    const pctx = connectionCredentialContext({ organizationId: "ws_1", provider: "pagerduty", connectionId: "c_pd" });
    const sctx = connectionCredentialContext({ organizationId: "ws_1", provider: "github", connectionId: "c_sl" });
    h.tables.tenantIntegrationConnection.push(
      { id: "c_pd", organizationId: "ws_1", provider: "pagerduty", status: "active", encryptedCredential: encryptScopedCredential('{"token":"pd-token"}', pctx) },
      { id: "c_sl", organizationId: "ws_1", provider: "github", status: "active", encryptedCredential: encryptScopedCredential("xoxb-token", sctx) },
    );
    expect(await save()).toEqual({ ok: true, moved: 2, failed: 0 });
    const [pd, sl] = h.tables.tenantIntegrationConnection;
    expect(isCustomerKeyEnvelope(pd.encryptedCredential)).toBe(true);
    expect(await decryptSecretValue("ws_1", pd.encryptedCredential, pctx, deps)).toBe('{"token":"pd-token"}');
    expect(decryptScopedCredential(sl.encryptedCredential, sctx)).toBe("xoxb-token");
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toEqual({ ok: true, moved: 2, lost: 0 });
    expect(decryptScopedCredential(pd.encryptedCredential, pctx)).toBe('{"token":"pd-token"}');
    await save();
    forgetCachedDataKeys(); kmsUp = false;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1", abandon: true }, deps)).toEqual({ ok: true, moved: 0, lost: 2 });
    expect(pd).toMatchObject({ encryptedCredential: "", status: "needs_attention" });
    expect(sl.status).toBe("active");
  });

  it("moves Linear, Teams, Slack, Jira, ServiceNow, Outlook and GitLab connections with the customer key", async () => {
    for (const provider of ["linear", "teams", "slack", "jira", "servicenow", "outlook", "gitlab"] as const) {
      const c = connectionCredentialContext({ organizationId: "ws_1", provider, connectionId: `c_${provider}` });
      h.tables.tenantIntegrationConnection.push({ id: `c_${provider}`, organizationId: "ws_1", provider, status: "active", encryptedCredential: encryptScopedCredential(`{"accessToken":"${provider}"}`, c) });
    }
    expect(await save()).toMatchObject({ ok: true, failed: 0 });
    for (const row of h.tables.tenantIntegrationConnection) {
      expect(isCustomerKeyEnvelope(row.encryptedCredential)).toBe(true);
      const c = connectionCredentialContext({ organizationId: "ws_1", provider: row.provider, connectionId: row.id });
      expect(await decryptSecretValue("ws_1", row.encryptedCredential, c, deps)).toContain(row.provider);
    }
  });

  it("moves a self-hosted Forgejo token with the customer key", async () => {
    const fctx = connectionCredentialContext({ organizationId: "ws_1", provider: "forgejo", connectionId: "c_fj" });
    h.tables.tenantIntegrationConnection.push({ id: "c_fj", organizationId: "ws_1", provider: "forgejo", status: "active", encryptedCredential: encryptScopedCredential('{"baseUrl":"https://code.example.com","token":"fj"}', fctx) });
    expect(await save()).toMatchObject({ ok: true, failed: 0 });
    const [fj] = h.tables.tenantIntegrationConnection;
    expect(isCustomerKeyEnvelope(fj.encryptedCredential)).toBe(true);
    expect(await decryptSecretValue("ws_1", fj.encryptedCredential, fctx, deps)).toContain("code.example.com");
  });

  it("moves deploy-gate connection tokens with the customer key, back on removal, and revokes them if the key is abandoned", async () => {
    const gctx = connectionVaultContext("ws_1", "gitlab", "https://gitlab.example.com");
    h.tables.externalGateConnection.push({ id: "g_1", organizationId: "ws_1", provider: "gitlab", baseUrl: "https://gitlab.example.com", revokedAt: null, tokenEncrypted: encryptScopedCredential("glpat-x", gctx) });
    expect(await save()).toMatchObject({ ok: true, failed: 0 });
    const [g] = h.tables.externalGateConnection;
    expect(isCustomerKeyEnvelope(g.tokenEncrypted)).toBe(true);
    expect(await decryptSecretValue("ws_1", g.tokenEncrypted, gctx, deps)).toBe("glpat-x");
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toMatchObject({ ok: true, lost: 0 });
    expect(decryptScopedCredential(g.tokenEncrypted, gctx)).toBe("glpat-x");
    await save();
    forgetCachedDataKeys(); kmsUp = false;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1", abandon: true }, deps)).toMatchObject({ ok: true, lost: 2 });
    expect(g.revokedAt).toBeInstanceOf(Date);
  });

  it("moves audit stream tokens (old field-key ones too) with the customer key, back on removal, and turns streams off if the key is abandoned", async () => {
    process.env.FIELD_ENCRYPTION_KEY = "test-field-key"; _resetEncryptionKeyCache();
    const legacy = encryptField("hec-old");
    expect(legacy.startsWith("enc:v1:")).toBe(true);
    const sealed = await sealAuditStreamToken("ws_1", "splunk", "hec-new");
    h.tables.auditStream.push({ id: "as_1", organizationId: "ws_1", name: "legacy", enabled: true, lastError: null, tokenEncrypted: legacy });
    h.tables.auditStream.push({ id: "as_2", organizationId: "ws_1", name: "splunk", enabled: true, lastError: null, tokenEncrypted: sealed });
    expect(await save()).toMatchObject({ ok: true, failed: 0 });
    const [a, b] = h.tables.auditStream;
    expect(isCustomerKeyEnvelope(a.tokenEncrypted) && isCustomerKeyEnvelope(b.tokenEncrypted)).toBe(true);
    expect(await decryptSecretValue("ws_1", a.tokenEncrypted, auditStreamTokenContext("ws_1", "legacy"), deps)).toBe("hec-old");
    expect(await openAuditStreamToken("ws_1", "splunk", b.tokenEncrypted)).toBe("hec-new");
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toMatchObject({ ok: true, lost: 0 });
    expect(decryptScopedCredential(a.tokenEncrypted, auditStreamTokenContext("ws_1", "legacy"))).toBe("hec-old");
    await save();
    forgetCachedDataKeys(); kmsUp = false;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1", abandon: true }, deps)).toMatchObject({ ok: true, lost: 3 });
    expect(a).toMatchObject({ tokenEncrypted: null, enabled: false });
    expect(a.lastError).toMatch(/^token_lost/);
    delete process.env.FIELD_ENCRYPTION_KEY; _resetEncryptionKeyCache();
  });

  it("moves webhook signing secrets (plain, field-key and sealed) with the customer key, back on removal, and revokes endpoints if the key is abandoned", async () => {
    process.env.FIELD_ENCRYPTION_KEY = "test-field-key"; _resetEncryptionKeyCache();
    h.tables.webhookEndpoint.push({ id: "we_1", organizationId: "ws_1", revokedAt: null, revokedReason: null, secret: "whsec_plain" });
    h.tables.webhookEndpoint.push({ id: "we_2", organizationId: "ws_1", revokedAt: null, revokedReason: null, secret: encryptField("whsec_old") });
    h.tables.webhookEndpoint.push({ id: "we_3", organizationId: "ws_1", revokedAt: null, revokedReason: null, secret: await sealWebhookSecret("ws_1", "whsec_new") });
    expect(await save()).toMatchObject({ ok: true, failed: 0 });
    const [a, b, c] = h.tables.webhookEndpoint;
    for (const e of [a, b, c]) expect(isCustomerKeyEnvelope(e.secret)).toBe(true);
    expect(await openWebhookSecret("ws_1", a.secret)).toBe("whsec_plain");
    expect(await decryptSecretValue("ws_1", b.secret, webhookSecretContext("ws_1"), deps)).toBe("whsec_old");
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toMatchObject({ ok: true, lost: 0 });
    expect(decryptScopedCredential(c.secret, webhookSecretContext("ws_1"))).toBe("whsec_new");
    await save();
    forgetCachedDataKeys(); kmsUp = false;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1", abandon: true }, deps)).toMatchObject({ ok: true, lost: 4 });
    expect(a.revokedAt).toBeInstanceOf(Date);
    expect(a.revokedReason).toMatch(/^signing_secret_lost/);
    delete process.env.FIELD_ENCRYPTION_KEY; _resetEncryptionKeyCache();
  });

  it("moves hosting alert and log drain destinations (field-key and sealed) with the customer key, back on removal, and clears them if the key is abandoned", async () => {
    process.env.FIELD_ENCRYPTION_KEY = "test-field-key"; _resetEncryptionKeyCache();
    const updatedAt = new Date("2026-12-08T00:00:00Z");
    h.tables.hostingApp.push({
      id: "app_1", organizationId: "ws_1", updatedAt,
      alerts: { email: true, slackUrl: encryptField("https://hooks.slack.com/services/x"), webhookUrl: await sealHostingDestination("ws_1", "app_1", "alerts", "webhookUrl", "https://example.com/hook"), webhookSecret: encryptField("v19whs_old"), rules: {} },
      logDrain: { url: encryptField("https://logs.example.com"), secret: await sealHostingDestination("ws_1", "app_1", "logDrain", "secret", "v19lds_new"), streams: ["app"] },
    });
    expect(await save()).toMatchObject({ ok: true, failed: 0 });
    const app = h.tables.hostingApp[0];
    for (const v of [app.alerts.slackUrl, app.alerts.webhookUrl, app.alerts.webhookSecret, app.logDrain.url, app.logDrain.secret]) expect(isCustomerKeyEnvelope(v)).toBe(true);
    expect(app.alerts.email).toBe(true);
    expect(app.logDrain.streams).toEqual(["app"]);
    expect(await openHostingDestination("ws_1", "app_1", "alerts", "webhookSecret", app.alerts.webhookSecret)).toBe("v19whs_old");
    expect(await decryptSecretValue("ws_1", app.logDrain.url, hostingDestinationContext("ws_1", "app_1", "logDrain", "url"), deps)).toBe("https://logs.example.com");
    // Bound to the setting: a secret never opens as another setting's or another app's.
    expect(await openHostingDestination("ws_1", "app_1", "alerts", "webhookUrl", app.alerts.webhookSecret)).toBeNull();
    expect(await openHostingDestination("ws_1", "app_2", "alerts", "webhookSecret", app.alerts.webhookSecret)).toBeNull();
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toMatchObject({ ok: true, lost: 0 });
    expect(decryptScopedCredential(app.logDrain.secret, hostingDestinationContext("ws_1", "app_1", "logDrain", "secret"))).toBe("v19lds_new");
    await save();
    forgetCachedDataKeys(); kmsUp = false;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1", abandon: true }, deps)).toMatchObject({ ok: true, lost: 6 });
    expect(app.alerts).toMatchObject({ email: true, slackUrl: null, webhookUrl: null, webhookSecret: null });
    expect(app.logDrain).toMatchObject({ url: null, secret: null, lastOk: false, streams: ["app"] });
    delete process.env.FIELD_ENCRYPTION_KEY; _resetEncryptionKeyCache();
  });

  it("moves inbound incident webhook signing secrets with the customer key, back on removal, and revokes the endpoint if the key is abandoned", async () => {
    const ictx = incidentWebhookContext("ws_1", "iwh_1");
    h.tables.workspaceIncidentWebhook.push({ id: "iwh_1", organizationId: "ws_1", provider: "pagerduty", revokedAt: null, encryptedSecret: encryptScopedCredential("pd-secret", ictx) });
    expect(await save()).toMatchObject({ ok: true, failed: 0 });
    const [w] = h.tables.workspaceIncidentWebhook;
    expect(isCustomerKeyEnvelope(w.encryptedSecret)).toBe(true);
    expect(await decryptSecretValue("ws_1", w.encryptedSecret, ictx, deps)).toBe("pd-secret");
    // Bound to the endpoint: it never opens as another endpoint's secret.
    await expect(decryptSecretValue("ws_1", w.encryptedSecret, incidentWebhookContext("ws_1", "iwh_2"), deps)).rejects.toThrow();
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toMatchObject({ ok: true, lost: 0 });
    expect(decryptScopedCredential(w.encryptedSecret, ictx)).toBe("pd-secret");
    await save();
    forgetCachedDataKeys(); kmsUp = false;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1", abandon: true }, deps)).toMatchObject({ ok: true, lost: 2 });
    expect(w.revokedAt).toBeInstanceOf(Date);
  });

  it("moves connected GCP project tokens, AWS role settings and both kinds of Azure connection with the customer key, and revokes the connections if the key is abandoned", async () => {
    const gctx = gcpAccountContext("ws_1", "acc_gcp", 1);
    const tokens = JSON.stringify({ kind: "gcp_guided_oauth_v1", projectId: "proj-1", refreshToken: "rt" });
    const validatedAt = new Date("2026-12-01T00:00:00Z");
    h.tables.cloudAccount.push({ id: "acc_gcp", organizationId: "ws_1", provider: "gcp", externalAccountId: "proj-1", credentialRef: "cloud-v2:acc_gcp", enabled: false, autopilotMode: "observe_only" });
    h.tables.cloudAccount.push({ id: "acc_aws", organizationId: "ws_1", provider: "aws", externalAccountId: "123456789012", credentialRef: "cloud-v2:acc_aws", enabled: false, autopilotMode: "observe_only" });
    h.tables.cloudAccount.push({ id: "acc_az", organizationId: "ws_1", provider: "azure", externalAccountId: "sub-1", credentialRef: "cloud-v2:acc_az", enabled: false, autopilotMode: "observe_only" });
    h.tables.cloudAccount.push({ id: "acc_az2", organizationId: "ws_1", provider: "azure", externalAccountId: "sub-2", credentialRef: "cloud-v2:acc_az2", enabled: false, autopilotMode: "observe_only" });
    h.tables.cloudAccountCredential.push({ id: "acc_gcp", organizationId: "ws_1", version: 1, revokedAt: null, validatedAt, encryptedConfiguration: encryptScopedCredential(tokens, gctx) });
    const actx = cloudCredentialContext({ organizationId: "ws_1", accountId: "acc_aws", version: 3 });
    const role = JSON.stringify({ roleArn: "arn:aws:iam::123456789012:role/v19", externalId: "axiom-" + "a".repeat(32), region: "us-east-1", expectedAccountId: "123456789012" });
    h.tables.cloudAccountCredential.push({ id: "acc_aws", organizationId: "ws_1", version: 3, revokedAt: null, validatedAt, encryptedConfiguration: encryptScopedCredential(role, actx) });
    // Azure: a service principal (acc_az) and a guided sign-in (acc_az2) use different contexts.
    const spCtx = azureCredentialContext({ organizationId: "ws_1", accountId: "acc_az", version: 2 });
    const sp = JSON.stringify({ tenantId: "t", subscriptionId: "sub-1", clientId: "c", clientSecret: "s" });
    h.tables.cloudAccountCredential.push({ id: "acc_az", organizationId: "ws_1", version: 2, revokedAt: null, validatedAt, encryptedConfiguration: encryptScopedCredential(sp, spCtx) });
    const dCtx = azureDelegatedContext("ws_1", "acc_az2", 1);
    const delegated = JSON.stringify({ kind: "azure_guided_delegated_v1", subscriptionId: "sub-2", accessToken: "at" });
    h.tables.cloudAccountCredential.push({ id: "acc_az2", organizationId: "ws_1", version: 1, revokedAt: null, validatedAt, encryptedConfiguration: encryptScopedCredential(delegated, dCtx) });
    expect(await save()).toMatchObject({ ok: true, failed: 0 });
    const [g, a, z, z2] = h.tables.cloudAccountCredential;
    for (const row of [g, a, z, z2]) expect(isCustomerKeyEnvelope(row.encryptedConfiguration)).toBe(true);
    expect(await decryptSecretValue("ws_1", z.encryptedConfiguration, spCtx, deps)).toBe(sp);
    expect(await decryptSecretValue("ws_1", z2.encryptedConfiguration, dCtx, deps)).toBe(delegated);
    // Each Azure value stays bound to its own kind of context.
    await expect(decryptSecretValue("ws_1", z2.encryptedConfiguration, azureCredentialContext({ organizationId: "ws_1", accountId: "acc_az2", version: 1 }), deps)).rejects.toThrow();
    expect(await decryptSecretValue("ws_1", a.encryptedConfiguration, actx, deps)).toBe(role);
    await expect(decryptSecretValue("ws_1", a.encryptedConfiguration, cloudCredentialContext({ organizationId: "ws_1", accountId: "acc_aws", version: 4 }), deps)).rejects.toThrow();
    // Bound to the account and its version.
    await expect(decryptSecretValue("ws_1", g.encryptedConfiguration, gcpAccountContext("ws_1", "acc_gcp", 2), deps)).rejects.toThrow();
    const open = (o: string, c: string, x: string) => decryptSecretValue(o, c, x, deps);
    const repo = { cloudAccount: { findMany: async () => [{ ...h.tables.cloudAccount[0], credential: g }] } };
    expect(await readGcpGuidedSummary(repo as any, "ws_1", open)).toMatchObject({ status: "read_only_connected" });
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toMatchObject({ ok: true, lost: 0 });
    expect(decryptScopedCredential(g.encryptedConfiguration, gctx)).toBe(tokens);
    expect(decryptScopedCredential(a.encryptedConfiguration, actx)).toBe(role);
    expect(decryptScopedCredential(z.encryptedConfiguration, spCtx)).toBe(sp);
    expect(decryptScopedCredential(z2.encryptedConfiguration, dCtx)).toBe(delegated);
    await save();
    forgetCachedDataKeys(); kmsUp = false;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1", abandon: true }, deps)).toMatchObject({ ok: true, lost: 5 });
    for (const c of [g, a, z, z2]) { expect(c.revokedAt).toBeInstanceOf(Date); expect(c.encryptedConfiguration).toBe(""); }
  });

  it("moves hosting database passwords (field-key and sealed) with the customer key, back on removal, and marks the database if the key is abandoned", async () => {
    process.env.FIELD_ENCRYPTION_KEY = "test-field-key"; _resetEncryptionKeyCache();
    h.tables.hostingDatabase.push({ id: "db_1", organizationId: "ws_1", slug: "orders-ab12", status: "running", reason: null, passwordCiphertext: encryptField("pw-old") });
    h.tables.hostingDatabase.push({ id: "db_2", organizationId: "ws_1", slug: "cache-cd34", status: "running", reason: null, passwordCiphertext: await sealHostingDatabasePassword("ws_1", "cache-cd34", "pw-new") });
    expect(await save()).toMatchObject({ ok: true, failed: 0 });
    const [a, b] = h.tables.hostingDatabase;
    for (const d of [a, b]) expect(isCustomerKeyEnvelope(d.passwordCiphertext)).toBe(true);
    expect(await openHostingDatabasePassword("ws_1", "orders-ab12", a.passwordCiphertext)).toBe("pw-old");
    // Bound to the database: a password never opens as another database's.
    expect(await openHostingDatabasePassword("ws_1", "cache-cd34", a.passwordCiphertext)).toBeNull();
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1" }, deps)).toMatchObject({ ok: true, lost: 0 });
    expect(decryptScopedCredential(b.passwordCiphertext, hostingDatabasePasswordContext("ws_1", "cache-cd34"))).toBe("pw-new");
    await save();
    forgetCachedDataKeys(); kmsUp = false;
    expect(await removeCustomerKey({ organizationId: "ws_1", role: "owner", userId: "u1", abandon: true }, deps)).toMatchObject({ ok: true, lost: 3 });
    expect(a.reason).toMatch(/^password_lost/);
    delete process.env.FIELD_ENCRYPTION_KEY; _resetEncryptionKeyCache();
  });

  it("a token bound to one stream does not open as another stream's", async () => {
    const sealed = await sealAuditStreamToken("ws_1", "splunk", "hec");
    await expect(openAuditStreamToken("ws_1", "datadog", sealed)).rejects.toThrow();
    await expect(openAuditStreamToken("ws_2", "splunk", sealed)).rejects.toThrow();
  });

  it("without a customer key, V19 Secrets keep using V19's own keys", async () => {
    const v = await encryptSecretValue("ws_1", "plain", ctx, deps);
    expect(isCustomerKeyEnvelope(v)).toBe(false);
    expect(await decryptSecretValue("ws_1", v, ctx, deps)).toBe("plain");
    expect(calls).toHaveLength(0);
  });

  it("every V19 Secrets read and write goes through the customer key helpers", () => {
    for (const f of ["lib/ai/workspaceByok.ts", "lib/integrations/signals/signalConnection.ts", "lib/integrations/signals/signalConnectionHttp.ts", "lib/integrations/batch/batchConnection.ts", "app/api/desktop/batch/[provider]/connection/route.ts", "lib/integrations/airflow/connection.ts", "app/api/desktop/airflow/connection/route.ts", "lib/integrations/connectorMarketplace/connectorCredentials.ts", "lib/integrations/forgejo/forgejoConnection.ts", "lib/desktop/connectedActionsHttp.ts", "lib/integrations/connectedActionConsentRuntime.ts", "app/api/desktop/integrations/teams/validate/route.ts", "app/api/desktop/integrations/linear/validate/route.ts", "app/api/integrations/teams/callback/route.ts", "app/api/integrations/linear/callback/route.ts", "lib/chat/announceApproval.ts", "lib/desktop/slackNotificationsHttp.ts", "lib/desktop/slackChannelsHttp.ts", "app/api/desktop/integrations/slack/validate/route.ts", "app/api/integrations/slack/callback/route.ts", "app/api/integrations/jira/callback/route.ts", "lib/releaseops/readJiraTicketChoices.ts", "lib/releaseops/readJiraCreateMetadata.ts", "lib/integrations/jira/jiraReadActivation.ts", "lib/integrations/jira/jiraSiteSelection.ts", "lib/integrations/jira/jiraRefreshPersistence.ts", "lib/integrations/jira/jiraTicketWriteConnection.ts", "lib/desktop/jiraTicketCredential.ts", "lib/desktop/jiraCreatePreviewHttp.ts", "lib/desktop/serviceNowTicketConnection.ts", "lib/integrations/servicenow/serviceNowRefreshPersistence.ts", "lib/integrations/servicenow/serviceNowTenantConnection.ts", "lib/desktop/outlookActionsHttp.ts", "lib/integrations/outlook/outlookConnectionStore.ts", "lib/externalGates/externalGateService.ts", "lib/audit/auditStreamToken.ts", "lib/webhooks/webhookSecret.ts", "lib/hosting/hostingDestinationSecret.ts", "lib/hosting/hostingDatabasePassword.ts", "lib/incidents/workspaceIncidentWebhook.ts", "lib/cloud/gcp/guided/summary.ts", "lib/cloud/gcp/guided/runtime.ts", "lib/cloud/aws/enrollment/service.ts", "lib/cloud/aws/enrollment/scopedConnection.ts", "lib/cloud/aws/guided/runtime.ts", "lib/cloud/azure/enrollment/service.ts", "lib/cloud/azure/guided/runtime.ts", "lib/releaseops/gitlabPendingRegistration.ts", "lib/releaseops/gitlabReadActivation.ts", "lib/releaseops/gitlabScopedEvidence.ts", "lib/secrets/secretsStore.ts", "lib/hosting/hostingStore.ts", "app/api/v1/deployments/[id]/secrets/route.ts", "app/api/control/services/secrets/route.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toMatch(/SecretValue\(/);
      expect(src, f).not.toMatch(/(en|de)cryptScopedCredential\([^)]*secret/i);
    }
  });
});
