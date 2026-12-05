import { afterEach, describe, expect, it } from "vitest";
import { GET } from "../route";
import { changeRecordSigner } from "@/lib/integrations/forgejo/changeRecordSigning";

const original = process.env.AUDIT_SIGNING_KEY;
afterEach(() => { if (original === undefined) delete process.env.AUDIT_SIGNING_KEY; else process.env.AUDIT_SIGNING_KEY = original; });

describe("GET /api/trust/change-record-key", () => {
  it("publishes the public key change records are signed with, never the secret", async () => {
    process.env.AUDIT_SIGNING_KEY = "q".repeat(48);
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    const signer = changeRecordSigner("q".repeat(48))!;
    expect(body).toEqual({ ok: true, alg: "Ed25519", keyId: signer.keyId, publicKey: signer.publicKey, publicKeyPem: signer.publicKeyPem });
    expect(JSON.stringify(body)).not.toContain("q".repeat(48));
    expect(body.publicKeyPem).toContain("BEGIN PUBLIC KEY");
  });
  it("is 404 when the server has no signing key", async () => {
    delete process.env.AUDIT_SIGNING_KEY;
    expect((await GET()).status).toBe(404);
  });
});
