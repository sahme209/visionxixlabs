import { afterAll, describe, expect, it } from "vitest";
import { parseIdpMetadata, providerIdFromEntityId, samlAuthorize, samlDisplayName, samlIndicatesMfa, samlValidate, unsolicitedRoute } from "../tenantSaml";
import { cleanup, IDP, idp, metadataXml, response, rogue, sp } from "./samlFixture";

afterAll(cleanup);

describe("tenant SAML", () => {
  const meta = parseIdpMetadata(metadataXml(idp.certBody));

  it("reads IdP metadata and refuses incomplete or dangerous metadata", () => {
    expect(meta).toEqual({ entityId: IDP, ssoUrl: "https://sts.example-idp.com/saml2", certificates: [idp.certBody] });
    expect(() => parseIdpMetadata(metadataXml(idp.certBody, "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"))).toThrow("sso.saml_metadata_invalid");
    expect(() => parseIdpMetadata(metadataXml(""))).toThrow("sso.saml_metadata_invalid");
    expect(() => parseIdpMetadata(`<!DOCTYPE x [<!ENTITY a "b">]>${metadataXml(idp.certBody)}`)).toThrow("sso.saml_metadata_invalid");
    expect(() => parseIdpMetadata("not xml")).toThrow("sso.saml_metadata_invalid");
  });

  it("sends an AuthnRequest to the IdP and accepts the signed answer to it", async () => {
    const { url, requestId } = await samlAuthorize(meta, sp, "relay-state-1");
    expect(url.startsWith("https://sts.example-idp.com/saml2?SAMLRequest=")).toBe(true);
    expect(new URL(url).searchParams.get("RelayState")).toBe("relay-state-1");
    const id = await samlValidate(meta, sp, { samlResponse: response({ requestId, email: "Alex@Example.com" }), requestId, requestCreatedAt: new Date(), managedDomains: ["example.com"] });
    expect(id.email).toBe("alex@example.com");
    expect(id.claims.groups).toEqual("engineering");
  });

  it("refuses a different signer, a different request, the wrong audience or issuer, expiry, and foreign domains", async () => {
    const { requestId } = await samlAuthorize(meta, sp, "r");
    const v = (samlResponse: string, managedDomains = ["example.com"]) => samlValidate(meta, sp, { samlResponse, requestId, requestCreatedAt: new Date(), managedDomains });
    await expect(v(response({ requestId, signer: rogue }))).rejects.toThrow("sso.saml_response_invalid");
    await expect(v(response({ requestId: "_unsolicited" }))).rejects.toThrow("sso.saml_response_invalid");
    await expect(v(response({ requestId, audience: "https://other-sp.example" }))).rejects.toThrow("sso.saml_response_invalid");
    await expect(v(response({ requestId, issuer: "https://evil.example/" }))).rejects.toThrow("sso.saml_response_invalid");
    await expect(v(response({ requestId, notOnOrAfter: new Date(Date.now() - 10 * 60_000) }))).rejects.toThrow("sso.saml_response_invalid");
    await expect(v(response({ requestId, email: "alex@other.com" }))).rejects.toThrow("sso.email_domain_mismatch");
    const tampered = Buffer.from(Buffer.from(response({ requestId }), "base64").toString().replace("engineering", "admins")).toString("base64");
    await expect(v(tampered)).rejects.toThrow("sso.saml_response_invalid");
  });

  it("turns multi-factor evidence into amr mfa: Entra's authnmethodsreferences or a two-factor AuthnContext", async () => {
    const v = async (o: Parameters<typeof response>[0]) => { const { requestId } = await samlAuthorize(meta, sp, "r"); return samlValidate(meta, sp, { samlResponse: response({ ...o, requestId }), requestId, requestCreatedAt: new Date(), managedDomains: ["example.com"] }); };
    const plain = await v({});
    expect(plain.claims.amr).toBeUndefined();
    expect(plain.claims.acr).toBe("urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport");
    expect((await v({ attributes: { "http://schemas.microsoft.com/claims/authnmethodsreferences": ["http://schemas.microsoft.com/ws/2008/06/identity/authenticationmethod/password", "http://schemas.microsoft.com/claims/multipleauthn"] } })).claims.amr).toEqual(["mfa"]);
    expect((await v({ authnContext: "urn:oasis:names:tc:SAML:2.0:ac:classes:MobileTwoFactorContract" })).claims.amr).toEqual(["mfa"]);
    expect(samlIndicatesMfa({}, "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport")).toBe(false);
  });

  it("reads a display name from common attributes", async () => {
    expect(samlDisplayName({ "http://schemas.microsoft.com/identity/claims/displayname": "Alex Rivera" })).toBe("Alex Rivera");
    expect(samlDisplayName({ firstName: ["Alex"], lastName: "Rivera" })).toBe("Alex Rivera");
    expect(samlDisplayName({})).toBeNull();
    const { requestId } = await samlAuthorize(meta, sp, "r");
    const id = await samlValidate(meta, sp, { samlResponse: response({ requestId, attributes: { displayName: ["Alex R."] } }), requestId, requestCreatedAt: new Date(), managedDomains: ["example.com"] });
    expect(id.claims.name).toBe("Alex R.");
  });

  it("never accepts an app-tile (unsolicited) response, but can read which connection it names", async () => {
    const tile = response({});
    await expect(samlValidate(meta, sp, { samlResponse: tile, requestId: "_any", requestCreatedAt: new Date(), managedDomains: ["example.com"] })).rejects.toThrow("sso.saml_response_invalid");
    expect(unsolicitedRoute(tile)).toEqual({ issuer: IDP, audience: sp.entityId });
    expect(providerIdFromEntityId("https://visionxixlabs.com", sp.entityId)).toBe("idp_1");
    expect(providerIdFromEntityId("https://visionxixlabs.com", "https://evil.example/api/sso/saml/idp_1/metadata")).toBeNull();
    expect(unsolicitedRoute(Buffer.from('<!DOCTYPE x [<!ENTITY a "b">]><x/>').toString("base64"))).toBeNull();
    expect(unsolicitedRoute("not base64 xml")).toBeNull();
  });
});
