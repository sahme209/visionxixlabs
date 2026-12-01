import "server-only";

import { createHash, createPrivateKey, createPublicKey, createSign, generateKeyPairSync } from "node:crypto";
import { prisma } from "@/lib/db";
import { decryptField, encryptField, isEncryptionConfigured } from "@/lib/security/fieldEncryption";
import { signingInput } from "./deployToken";

type Jwk = { kty: "RSA"; n: string; e: string };

/** RFC 7638 thumbprint of an RSA public JWK. */
export function jwkThumbprint(jwk: Jwk): string {
  return createHash("sha256").update(JSON.stringify({ e: jwk.e, kty: jwk.kty, n: jwk.n })).digest("base64url");
}

/**
 * The key V19 signs deploy credentials with, created on first use. Refuses (null) without field
 * encryption: an unencrypted private key in the database would let a database leak mint cloud access.
 */
async function activeKey(): Promise<{ kid: string; privateKeyPem: string } | null> {
  if (!isEncryptionConfigured()) return null;
  const existing = await prisma.credentialSigningKey.findFirst({ where: { status: "active" }, orderBy: { createdAt: "asc" }, select: { kid: true, privateKeyEnc: true } });
  if (existing) return { kid: existing.kid, privateKeyPem: decryptField(existing.privateKeyEnc) };
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" }) as Jwk;
  const publicJwk = { kty: "RSA" as const, n: jwk.n, e: jwk.e };
  const kid = jwkThumbprint(publicJwk);
  const privateKeyPem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  await prisma.credentialSigningKey.create({ data: { kid, privateKeyEnc: encryptField(privateKeyPem), publicJwk } });
  // Two first requests may race and both create a key; both are published, the oldest signs.
  const winner = await prisma.credentialSigningKey.findFirst({ where: { status: "active" }, orderBy: { createdAt: "asc" }, select: { kid: true, privateKeyEnc: true } });
  return winner ? { kid: winner.kid, privateKeyPem: decryptField(winner.privateKeyEnc) } : null;
}

/** Signs claims as an RS256 JWT, or returns null when the issuer isn't configured. */
export async function signDeployToken(claims: object): Promise<string | null> {
  const key = await activeKey();
  if (!key) return null;
  const input = signingInput({ alg: "RS256", typ: "JWT", kid: key.kid }, claims);
  const signature = createSign("RSA-SHA256").update(input).sign(createPrivateKey(key.privateKeyPem)).toString("base64url");
  return `${input}.${signature}`;
}

/** Public keys for /oidc/jwks (active and retiring, so tokens signed before a rotation still verify). */
export async function publishedKeys(): Promise<Array<Jwk & { kid: string; use: "sig"; alg: "RS256" }>> {
  const rows = await prisma.credentialSigningKey.findMany({ where: { status: { in: ["active", "retiring"] } }, orderBy: { createdAt: "asc" }, select: { kid: true, publicJwk: true } });
  return rows.map((r) => {
    const jwk = r.publicJwk as Jwk;
    createPublicKey({ key: { kty: "RSA", n: jwk.n, e: jwk.e }, format: "jwk" }); // validates the stored key
    return { kty: "RSA", n: jwk.n, e: jwk.e, kid: r.kid, use: "sig", alg: "RS256" };
  });
}
