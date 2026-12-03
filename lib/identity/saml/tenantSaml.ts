/**
 * Per-workspace SAML 2.0 sign-in (docs/ENTERPRISE_IDENTITY_DESIGN.md, "Sign-in flow (SAML)").
 *
 * V19 is the service provider. Signature, audience, destination, time conditions and
 * InResponseTo validation are done by @node-saml/node-saml with: signed assertions required, the
 * IdP's entity ID pinned as the issuer, the IdP's signing certificates taken only from the
 * metadata the admin saved, and every response bound to the one AuthnRequest V19 sent for the
 * one sign-in attempt it belongs to. An unsolicited (IdP-initiated) response is never accepted:
 * `unsolicitedRoute` only reads which connection it names so V19 can start a fresh, bound sign-in.
 */
import { DOMParser } from "@xmldom/xmldom";
import * as xpath from "xpath";
import { SAML, ValidateInResponseTo, type CacheProvider, type Profile } from "@node-saml/node-saml";

export interface IdpMetadata { entityId: string; ssoUrl: string; certificates: string[] }
export class SamlError extends Error { constructor(readonly code: "sso.saml_metadata_invalid" | "sso.saml_response_invalid" | "sso.email_missing" | "sso.email_domain_mismatch") { super(code); } }

const select = xpath.useNamespaces({ md: "urn:oasis:names:tc:SAML:2.0:metadata", ds: "http://www.w3.org/2000/09/xmldsig#" });
const REDIRECT = "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect";

/** Reads entity ID, HTTP-Redirect SSO URL and signing certificates from IdP metadata. Refuses anything incomplete or non-HTTPS. */
export function parseIdpMetadata(xml: string): IdpMetadata {
  if (typeof xml !== "string" || xml.length > 512 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new SamlError("sso.saml_metadata_invalid");
  let doc: Document;
  try {
    const errors: string[] = [];
    doc = new DOMParser({ errorHandler: (level: string, msg: unknown) => { if (level !== "warning") errors.push(String(msg)); } }).parseFromString(xml, "text/xml") as unknown as Document;
    if (errors.length) throw new Error("parse");
  } catch {
    throw new SamlError("sso.saml_metadata_invalid");
  }
  const entity = select("//md:EntityDescriptor[md:IDPSSODescriptor]", doc as unknown as Node) as Element[];
  if (entity.length !== 1) throw new SamlError("sso.saml_metadata_invalid");
  const entityId = entity[0].getAttribute("entityID") ?? "";
  const sso = (select("md:IDPSSODescriptor/md:SingleSignOnService", entity[0]) as Element[]).find((e) => e.getAttribute("Binding") === REDIRECT);
  const ssoUrl = sso?.getAttribute("Location") ?? "";
  const certs = (select("md:IDPSSODescriptor/md:KeyDescriptor[not(@use) or @use='signing']/ds:KeyInfo/ds:X509Data/ds:X509Certificate", entity[0]) as Element[])
    .map((e) => (e.textContent ?? "").replace(/\s+/g, ""))
    .filter((c) => /^[A-Za-z0-9+/=]{100,20000}$/.test(c));
  let https = false;
  try { https = new URL(ssoUrl).protocol === "https:"; } catch { /* invalid URL */ }
  if (!entityId || entityId.length > 1024 || !https || certs.length === 0) throw new SamlError("sso.saml_metadata_invalid");
  return { entityId, ssoUrl, certificates: [...new Set(certs)] };
}

/** The SP entity ID and ACS URL V19 presents for one provider row. */
export function spEndpoints(origin: string, providerId: string) {
  return { entityId: `${origin}/api/sso/saml/${providerId}/metadata`, acsUrl: `${origin}/api/sso/saml/acs` };
}

function client(meta: IdpMetadata, sp: { entityId: string; acsUrl: string }, cacheProvider: CacheProvider) {
  return new SAML({
    entryPoint: meta.ssoUrl,
    issuer: sp.entityId,
    callbackUrl: sp.acsUrl,
    audience: sp.entityId,
    idpIssuer: meta.entityId,
    idpCert: meta.certificates,
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: false,
    validateInResponseTo: ValidateInResponseTo.always,
    requestIdExpirationPeriodMs: 10 * 60_000,
    acceptedClockSkewMs: 60_000,
    maxAssertionAgeMs: 10 * 60_000,
    identifierFormat: "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
    disableRequestedAuthnContext: true,
    cacheProvider,
  });
}

/** Builds the AuthnRequest redirect. Returns the request ID so the response can be bound to it. */
export async function samlAuthorize(meta: IdpMetadata, sp: { entityId: string; acsUrl: string }, relayState: string): Promise<{ url: string; requestId: string }> {
  let requestId = "";
  const capture: CacheProvider = {
    async saveAsync(key, value) { requestId = key; return { value, createdAt: Date.now() }; },
    async getAsync() { return null; },
    async removeAsync() { return null; },
  };
  const url = await client(meta, sp, capture).getAuthorizeUrlAsync(relayState, undefined, {});
  if (!requestId) throw new SamlError("sso.saml_metadata_invalid");
  return { url, requestId };
}

export interface SamlIdentity { email: string; claims: Record<string, unknown> }

/** Validates a POSTed SAMLResponse that must answer exactly `requestId`. */
export async function samlValidate(meta: IdpMetadata, sp: { entityId: string; acsUrl: string }, input: { samlResponse: string; requestId: string; requestCreatedAt: Date; managedDomains: readonly string[] }): Promise<SamlIdentity> {
  // Only the one request ID this attempt sent is known; the attempt row itself was consumed once already.
  const created = input.requestCreatedAt.toISOString();
  let consumed = false;
  const bound: CacheProvider = {
    async saveAsync() { return null; },
    async getAsync(key) { return key === input.requestId ? created : null; },
    async removeAsync(key) { if (key === input.requestId && !consumed) { consumed = true; return created; } return null; },
    async consumeAsync(key) { if (key === input.requestId && !consumed) { consumed = true; return created; } return null; },
  };
  let profile: Profile | null;
  try {
    ({ profile } = await client(meta, sp, bound).validatePostResponseAsync({ SAMLResponse: input.samlResponse }));
  } catch {
    throw new SamlError("sso.saml_response_invalid");
  }
  if (!profile || profile.issuer !== meta.entityId) throw new SamlError("sso.saml_response_invalid");
  const candidates = [profile.email, profile.mail, profile["urn:oid:0.9.2342.19200300.100.1.3"], profile["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress"], profile.nameID];
  const raw = candidates.find((v): v is string => typeof v === "string" && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/.test(v.trim()));
  if (!raw) throw new SamlError("sso.email_missing");
  const email = raw.trim().toLowerCase();
  if (!input.managedDomains.some((d) => d.toLowerCase() === email.split("@")[1])) throw new SamlError("sso.email_domain_mismatch");
  const claims: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(profile)) if (typeof v !== "function") claims[k] = v;
  const classRef = authnContextClassRef(profile);
  if (classRef && claims.acr === undefined) claims.acr = classRef;
  if (!Array.isArray(claims.amr) && samlIndicatesMfa(claims, classRef)) claims.amr = ["mfa"];
  const name = samlDisplayName(claims);
  if (name && typeof claims.name !== "string") claims.name = name;
  return { email, claims };
}

const ENTRA_AUTHN_METHODS = "http://schemas.microsoft.com/claims/authnmethodsreferences";
/** AuthnContext classes that mean more than one factor (SAML 2.0 authn context classes plus common IdP values). */
const MFA_CLASSES = new Set([
  "urn:oasis:names:tc:SAML:2.0:ac:classes:MobileTwoFactorContract",
  "urn:oasis:names:tc:SAML:2.0:ac:classes:MobileTwoFactorUnregistered",
  "urn:oasis:names:tc:SAML:2.0:ac:classes:TimeSyncToken",
  "urn:oasis:names:tc:SAML:2.0:ac:classes:Smartcard",
  "urn:oasis:names:tc:SAML:2.0:ac:classes:SmartcardPKI",
  "urn:oasis:names:tc:SAML:2.0:ac:classes:X509",
  "http://schemas.microsoft.com/claims/multipleauthn",
]);

/** The AuthnContextClassRef of the validated assertion (node-saml has already checked its signature). */
function authnContextClassRef(profile: Profile): string | null {
  const xml = typeof profile.getAssertionXml === "function" ? profile.getAssertionXml() : "";
  const m = /<(?:[A-Za-z0-9_-]+:)?AuthnContextClassRef>\s*([^<\s]{1,512})\s*<\//.exec(xml);
  return m ? m[1] : null;
}

/**
 * SAML has no `amr`. Multi-factor sign-in shows up as Microsoft Entra's authnmethodsreferences
 * attribute (multipleauthn) or a multi-factor AuthnContextClassRef; either becomes amr ["mfa"].
 */
export function samlIndicatesMfa(claims: Record<string, unknown>, classRef: string | null): boolean {
  const methods = claims[ENTRA_AUTHN_METHODS];
  const list = Array.isArray(methods) ? methods : methods === undefined ? [] : [methods];
  if (list.some((m) => typeof m === "string" && /multipleauthn|mfa|multifactor/i.test(m))) return true;
  return !!classRef && (MFA_CLASSES.has(classRef) || /multifactor|mfa|twofactor/i.test(classRef));
}

const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
/** A display name from the attributes Entra, Okta, Google and Keycloak commonly send. */
export function samlDisplayName(claims: Record<string, unknown>): string | null {
  const direct = [claims["http://schemas.microsoft.com/identity/claims/displayname"], claims.displayName, claims.displayname, claims["urn:oid:2.16.840.1.113730.3.1.241"]].map(first)
    .find((v): v is string => typeof v === "string" && !!v.trim());
  if (direct) return direct.trim().slice(0, 120);
  const given = [claims["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname"], claims.firstName, claims.givenName, claims["urn:oid:2.5.4.42"]].map(first).find((v): v is string => typeof v === "string" && !!v.trim());
  const family = [claims["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname"], claims.lastName, claims.surname, claims["urn:oid:2.5.4.4"]].map(first).find((v): v is string => typeof v === "string" && !!v.trim());
  const joined = [given, family].filter(Boolean).join(" ").trim();
  return joined ? joined.slice(0, 120) : null;
}

/**
 * For a response V19 did not ask for (someone clicked the app tile in their identity provider's
 * portal): reads only the IdP issuer and the SP audience so V19 can find the one connection it
 * names and start a normal, bound sign-in. Nothing in it is trusted or used to sign anyone in.
 */
export function unsolicitedRoute(samlResponse: string): { issuer: string; audience: string } | null {
  if (typeof samlResponse !== "string" || !samlResponse || samlResponse.length > 512 * 1024) return null;
  let xml: string;
  try { xml = Buffer.from(samlResponse, "base64").toString("utf8"); } catch { return null; }
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  let doc: Document;
  try {
    const errors: string[] = [];
    doc = new DOMParser({ errorHandler: (level: string, msg: unknown) => { if (level !== "warning") errors.push(String(msg)); } }).parseFromString(xml, "text/xml") as unknown as Document;
    if (errors.length) return null;
  } catch { return null; }
  const text = (q: string) => ((xpath.select(q, doc as unknown as Node) as Node[])[0]?.textContent ?? "").trim();
  const issuer = text("//*[local-name()='Assertion']/*[local-name()='Issuer']") || text("/*[local-name()='Response']/*[local-name()='Issuer']");
  const audience = text("//*[local-name()='Assertion']/*[local-name()='Conditions']/*[local-name()='AudienceRestriction']/*[local-name()='Audience']");
  return issuer && audience && issuer.length <= 1024 && audience.length <= 2048 ? { issuer, audience } : null;
}

/** The connection id inside V19's own SP entity ID (`<origin>/api/sso/saml/<id>/metadata`), or null. */
export function providerIdFromEntityId(origin: string, entityId: string): string | null {
  const m = /^\/api\/sso\/saml\/([A-Za-z0-9_-]{1,64})\/metadata$/.exec(entityId.startsWith(origin) ? entityId.slice(origin.length) : "");
  return m ? m[1] : null;
}
