/**
 * OAuth 1.0a request signing for the X API (pure apart from the injected nonce and clock).
 * X's v2 "create post" endpoint takes a JSON body, which is not part of the signature.
 */
import { createHmac } from "node:crypto";

export interface XKeys { apiKey: string; apiSecret: string; accessToken: string; accessSecret: string }

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function oauthHeader(method: string, url: string, keys: XKeys, nonce: string, timestamp: number, formParams: Record<string, string> = {}): string {
  const params: Record<string, string> = {
    oauth_consumer_key: keys.apiKey,
    oauth_nonce: nonce,
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: String(timestamp),
    oauth_token: keys.accessToken,
    oauth_version: "1.0",
  };
  const u = new URL(url);
  const all: Array<[string, string]> = [...Object.entries(params), ...[...u.searchParams.entries()], ...Object.entries(formParams)];
  const paramString = all.map(([k, v]) => [enc(k), enc(v)] as const).sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  const base = [method.toUpperCase(), enc(`${u.origin}${u.pathname}`), enc(paramString)].join("&");
  const signature = createHmac("sha1", `${enc(keys.apiSecret)}&${enc(keys.accessSecret)}`).update(base).digest("base64");
  return `OAuth ${Object.entries({ ...params, oauth_signature: signature }).map(([k, v]) => `${enc(k)}="${enc(v)}"`).join(", ")}`;
}
