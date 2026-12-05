/**
 * Reads one public web page for the Agent. GET only, no cookies or credentials, at most 2 MB,
 * 12 seconds and 4 redirects. Every connection is checked at connect time, so a host that resolves
 * (or re-resolves) to a private, loopback, link-local or metadata address is refused.
 */
import "server-only";
import http from "node:http";
import https from "node:https";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP } from "node:net";
import { isNonPublicAddress } from "@/lib/security/publicAddress";
import { boundedPageText, htmlToReadableText, type WebPageResult } from "./webResearch";

const MAX_BYTES = 2_000_000;
const TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 4;
const USER_AGENT = "V19-Agent/1.0 (+https://visionxixlabs.com/docs/surfaces)";

export type WebPageError = "invalid_web_url" | "web_page_private_address" | "web_page_unreachable" | "web_page_too_large" | "web_page_unsupported_type" | "web_page_http_error";

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** DNS lookup that only ever hands public addresses to the socket. */
function publicOnlyLookup(hostname: string, options: { all?: boolean }, callback: LookupCallback): void {
  dnsLookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error, "");
    const list = (addresses as LookupAddress[]) ?? [];
    if (list.length === 0 || list.some(entry => isNonPublicAddress(entry.address))) {
      const refused = Object.assign(new Error("web_page_private_address"), { code: "EV19PRIVATE" }) as NodeJS.ErrnoException;
      return callback(refused, "");
    }
    if (options?.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

function hostAllowed(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) return false;
  return isIP(host) ? !isNonPublicAddress(host) : host.includes(".");
}

type Fetched = { status: number; location?: string; contentType: string; body: Buffer };

function getOnce(url: URL, signal: AbortSignal): Promise<Fetched> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const request = client.request(url, {
      method: "GET",
      lookup: publicOnlyLookup as unknown as typeof dnsLookup,
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.1", "accept-encoding": "identity" },
      signal,
    }, response => {
      const status = response.statusCode ?? 0;
      const location = typeof response.headers.location === "string" ? response.headers.location : undefined;
      const contentType = String(response.headers["content-type"] ?? "").toLowerCase();
      if (status >= 300 && status < 400) { response.resume(); return resolve({ status, location, contentType, body: Buffer.alloc(0) }); }
      const declared = Number(response.headers["content-length"]);
      if (Number.isFinite(declared) && declared > MAX_BYTES) { response.destroy(); return reject(new Error("web_page_too_large")); }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) { response.destroy(); reject(new Error("web_page_too_large")); return; }
        chunks.push(chunk);
      });
      response.on("end", () => resolve({ status, contentType, body: Buffer.concat(chunks) }));
      response.on("error", reject);
    });
    request.on("error", reject);
    request.end();
  });
}

export async function fetchPublicWebPage(start: URL, deps: { get?: typeof getOnce } = {}): Promise<{ ok: true; result: WebPageResult } | { ok: false; error: WebPageError }> {
  const get = deps.get ?? getOnce;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(start.toString());
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return { ok: false, error: "invalid_web_url" };
      if (!hostAllowed(url)) return { ok: false, error: "web_page_private_address" };
      const page = await get(url, signal);
      if (page.status >= 300 && page.status < 400) {
        if (!page.location || hop === MAX_REDIRECTS) return { ok: false, error: "web_page_unreachable" };
        url = new URL(page.location, url);
        url.hash = "";
        continue;
      }
      if (page.status < 200 || page.status >= 300) return { ok: false, error: "web_page_http_error" };
      const type = page.contentType.split(";")[0].trim();
      const isHtml = type === "text/html" || type === "application/xhtml+xml" || type === "";
      const isText = type.startsWith("text/") || type === "application/json" || type.endsWith("+json") || type.endsWith("+xml") || type === "application/xml";
      if (!isHtml && !isText) return { ok: false, error: "web_page_unsupported_type" };
      const raw = page.body.toString("utf8");
      const readable = isHtml && /<[a-z!]/i.test(raw) ? htmlToReadableText(raw) : { title: "", text: raw.replace(/\r\n/g, "\n") };
      const bounded = boundedPageText(readable.text);
      return { ok: true, result: { kind: "web_page", url: url.toString(), title: readable.title || url.hostname, text: bounded.text, truncated: bounded.truncated } };
    }
    return { ok: false, error: "web_page_unreachable" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (message === "web_page_too_large") return { ok: false, error: "web_page_too_large" };
    if (code === "EV19PRIVATE" || message === "web_page_private_address") return { ok: false, error: "web_page_private_address" };
    return { ok: false, error: "web_page_unreachable" };
  }
}
