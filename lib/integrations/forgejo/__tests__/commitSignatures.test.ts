import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { createForgejoCodeClient } from "../forgejoCodeClient";
import { historyVerdict, signatureBadge, signatureState, signerIsCommitter, withServerKey, type CommitVerification, type HistoryCommit } from "../historyRules";
import { armoredKeyIds, reasonKeyId } from "../openpgpKeyIds";

// Public halves of throwaway keys made with gpg for this test (no secrets). Key IDs as gpg prints them.
const SERVER_KEY = "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nmDMEaxkdNxYJKwYBBAHaRw8BAQdAD74beYFBZHJgeL4TmAh5/FcxtfqcPDJqGdYA\n5J6/doy0IkdpdGVhIFNlcnZlciA8c2VydmVyQGV4YW1wbGUudGVzdD6IkwQTFgoA\nOxYhBNO7H3kLj7rB3n9DoeGfvCnO7xWfBQJrGR03AhsDBQsJCAcCAiICBhUKCQgL\nAgQWAgMBAh4HAheAAAoJEOGfvCnO7xWf+40A/1BI57elADa2EK6NAxaIDackDJT1\nFQBU24EjoSQQ316aAQDp8Xt0evS0wB3fun/qo4q0vQlr2r7lxmBTDm4EJgpJAw==\n=AOI4\n-----END PGP PUBLIC KEY BLOCK-----\n"; // ed25519, E19FBC29CEEF159F
const RSA_WITH_SUBKEY = "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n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\n=GreW\n-----END PGP PUBLIC KEY BLOCK-----\n"; // primary 0BE939B504DC3150, subkey CF39540781D19944

const A = "a".repeat(40);
const credential = { baseUrl: "https://code.example.com", token: "tok" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Exactly what Gitea 1.25 returned in the live check (reason, signer, committer).
const person = (over: Partial<CommitVerification> = {}): CommitVerification => ({ ok: true, reason: "v19 / 4C26D004EE7C2182", signer: "v19", signerLogin: "v19", signerEmail: "v19@example.test", committerLogin: "v19", committerEmail: "v19@example.test", ...over });
const serverSigned = (over: Partial<CommitVerification> = {}): CommitVerification => ({ ok: true, reason: "Gitea Server / E19FBC29CEEF159F", signer: "Gitea Server", signerLogin: "Gitea Server", signerEmail: "server@example.test", committerLogin: "v19", committerEmail: "v19@example.test", ...over });

describe("OpenPGP key IDs", () => {
  it("reads the key IDs gpg prints, for an ed25519 key and an RSA key with a signing subkey", () => {
    expect(armoredKeyIds(SERVER_KEY)).toEqual(["E19FBC29CEEF159F"]);
    expect(armoredKeyIds(RSA_WITH_SUBKEY)).toEqual(["0BE939B504DC3150", "CF39540781D19944"]);
  });

  it("returns nothing for anything that isn't a key block, and never throws", () => {
    expect(armoredKeyIds("")).toEqual([]);
    expect(armoredKeyIds("not a key")).toEqual([]);
    expect(armoredKeyIds("-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n!!!\n-----END PGP PUBLIC KEY BLOCK-----")).toEqual([]);
    expect(armoredKeyIds(SERVER_KEY.replace(/mDME/, "mDMA"))).toEqual([]);
  });

  it("finds the key ID at the end of a signature check", () => {
    expect(reasonKeyId("Gitea Server / e19fbc29ceef159f")).toBe("E19FBC29CEEF159F");
    expect(reasonKeyId("gpg.error.not_signed_commit")).toBeNull();
  });
});

describe("who signed a commit", () => {
  it("is Verified when the signer is the committer, by account or by email", () => {
    expect(signatureState({ verified: withServerKey(person(), ["E19FBC29CEEF159F"]) })).toBe("verified");
    expect(signerIsCommitter(person({ committerEmail: "v19+work@example.test" }))).toBe(true);
    expect(signerIsCommitter(person({ committerLogin: null }))).toBe(true);
  });

  it("is Signed by someone else when a valid key isn't the committer's (Gitea still says verified)", () => {
    const v = withServerKey(person({ committerLogin: null, committerEmail: "other@example.test" }), ["E19FBC29CEEF159F"]);
    expect(signatureState({ verified: v })).toBe("other_signer");
    expect(signatureBadge(v)).toMatchObject({ state: "other_signer", label: "Signed by someone else" });
    expect(signatureBadge(v)!.detail).toContain("v19's key while the commit names other@example.test");
    expect(signatureState({ verified: withServerKey(person({ committerLogin: "dana", committerEmail: "dana@example.test" }), []) })).toBe("other_signer");
  });

  it("is Verified when the server's own key signed a commit it wrote", () => {
    const v = withServerKey(serverSigned(), ["0BE939B504DC3150", "E19FBC29CEEF159F"]);
    expect(v!.serverKey).toBe(true);
    expect(signatureState({ verified: v })).toBe("verified");
    expect(signatureBadge(v)!.detail).toContain("server's own key");
  });

  it("can't say who signed when the server's key couldn't be read, so it's never Verified then", () => {
    const v = withServerKey(serverSigned(), null);
    expect(signatureState({ verified: v })).toBe("not_known");
    expect(signatureBadge(v)).toMatchObject({ state: "not_known", label: "Signed" });
    // Without the server key a person's own signature is still Verified.
    expect(signatureState({ verified: withServerKey(person(), null) })).toBe("verified");
  });

  it("explains an unverified signature in plain words and shows nothing for an unsigned commit", () => {
    expect(signatureBadge({ ok: false, reason: "gpg.error.not_signed_commit", signer: null })).toBeNull();
    expect(signatureBadge({ ok: false, reason: "gpg.error.no_gpg_keys_found", signer: null })).toMatchObject({ state: "unverified", detail: "Signed with a key that no account on this server has added." });
    expect(signatureBadge({ ok: false, reason: "gpg.error.probable_bad_signature", signer: null })!.detail).toContain("changed after signing");
    expect(signatureBadge({ ok: false, reason: "something new", signer: null })!.detail).toBe("The server couldn't verify the signature.");
    expect(signatureBadge(null)).toBeNull();
  });

  it("refuses a branch that requires signed commits when a commit is signed by someone else", () => {
    const commit = (verified: CommitVerification | null): HistoryCommit => ({ sha: A, title: "x", parentCount: 1, verified });
    const rules = { signedRequired: true, serverSigns: true, styles: { merge: true, rebase: true, squash: true } };
    const bad = historyVerdict([commit(withServerKey(person({ committerLogin: null, committerEmail: "other@example.test" }), ["E19FBC29CEEF159F"]))], rules);
    expect(bad.blocking[0]).toContain("signed by someone other than its committer");
    expect(historyVerdict([commit(withServerKey(serverSigned(), ["E19FBC29CEEF159F"]))], rules).blocking).toEqual([]);
    expect(historyVerdict([commit(withServerKey(serverSigned(), null))], rules).blocking[0]).toContain("signature not known");
  });
});

describe("client: signatures on the commit list and the server key", () => {
  it("lists commits with the signer and the committer's account and email", async () => {
    const fetchImpl = vi.fn(async (url: URL | string) => {
      const u = new URL(String(url));
      if (u.pathname === "/api/v1/repos/acme/api/commits") {
        expect(u.searchParams.get("verification")).toBe("true");
        return json([{ sha: A, commit: { message: "p good key wrong email", author: { name: "V19", date: "2026-12-09T00:00:00Z" }, committer: { name: "V19", email: "other@example.test" }, verification: { verified: true, reason: "v19 / 4C26D004EE7C2182", signer: { name: "v19", email: "v19@example.test", username: "v19" } } }, author: null, committer: null }]);
      }
      if (u.pathname === "/api/v1/repos/acme/api/signing-key.gpg") return new Response(SERVER_KEY, { status: 200 });
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
    const client = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl });
    const [row] = await client.listCommits("main", 30, undefined, 1, { signatures: true });
    expect(row!.verified).toEqual({ ok: true, reason: "v19 / 4C26D004EE7C2182", signer: "v19", signerLogin: "v19", signerEmail: "v19@example.test", committerLogin: null, committerEmail: "other@example.test" });
    expect(await client.serverSigningKey()).toEqual({ signs: true, keyIds: ["E19FBC29CEEF159F"] });
    expect(await client.serverSigns()).toBe(true);
  });

  it("says the server has no key on 404 and doesn't know on a failure", async () => {
    const none = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: (async () => new Response(null, { status: 404 })) as unknown as typeof fetch });
    expect(await none.serverSigningKey()).toEqual({ signs: false, keyIds: [] });
    const down = createForgejoCodeClient(credential, { owner: "acme", name: "api" }, { fetchImpl: (async () => new Response("x", { status: 500 })) as unknown as typeof fetch });
    expect(await down.serverSigningKey()).toEqual({ signs: null, keyIds: null });
  });
});
