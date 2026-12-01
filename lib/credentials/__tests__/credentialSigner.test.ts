// @vitest-environment node
import { createPublicKey, createVerify } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ rows: [] as Array<{ kid: string; privateKeyEnc: string; publicJwk: unknown; status: string; createdAt: Date }>, configured: true }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/security/fieldEncryption", () => ({ isEncryptionConfigured: () => m.configured, encryptField: (s: string) => `enc:${s}`, decryptField: (s: string) => s.slice(4) }));
vi.mock("@/lib/db", () => ({ prisma: { credentialSigningKey: {
  findFirst: vi.fn(async () => m.rows[0] ?? null),
  findMany: vi.fn(async () => m.rows),
  create: vi.fn(async ({ data }: { data: { kid: string; privateKeyEnc: string; publicJwk: unknown } }) => { m.rows.push({ ...data, status: "active", createdAt: new Date() }); return data; }),
} } }));
import { publishedKeys, signDeployToken } from "../credentialSigner";

beforeEach(() => { m.rows.length = 0; m.configured = true; });

it("signs RS256 tokens that verify against the published key, storing the private key encrypted", async () => {
  const token = await signDeployToken({ sub: "org:o:env:prod" });
  expect(token).toBeTruthy();
  expect(m.rows[0]!.privateKeyEnc.startsWith("enc:")).toBe(true);
  const [h, p, s] = token!.split(".");
  const header = JSON.parse(Buffer.from(h!, "base64url").toString());
  const [jwk] = await publishedKeys();
  expect(header).toMatchObject({ alg: "RS256", kid: jwk!.kid });
  const ok = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(createPublicKey({ key: jwk as never, format: "jwk" }), Buffer.from(s!, "base64url"));
  expect(ok).toBe(true);
  // The same key keeps signing.
  await signDeployToken({ sub: "x" });
  expect(m.rows).toHaveLength(1);
});

it("refuses without field encryption", async () => {
  m.configured = false;
  expect(await signDeployToken({ sub: "x" })).toBeNull();
  expect(m.rows).toHaveLength(0);
});
