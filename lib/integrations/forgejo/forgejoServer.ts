import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { z } from "zod";
import { unsafeAddress } from "@/lib/integrations/airflow/airflowClient";
import { readBoundedGithubBody, withGithubAbort } from "@/lib/connectors/github/boundedGithubRead";

/**
 * Self-hosted Forgejo / Gitea server access.
 *
 * A workspace connects one server (origin + access token). The token is
 * stored only in the encrypted TenantIntegrationConnection envelope and is
 * never returned to the browser or desktop.
 */

export interface ForgejoCredential {
  /** Normalized origin, e.g. "https://git.example.com". No path. */
  baseUrl: string;
  token: string;
}

export const forgejoCredentialSchema = z.object({
  baseUrl: z.string().url().max(512),
  token: z.string().min(1).max(4096).regex(/^[!-~]+$/),
}).strict();

/** Accepts a public HTTPS origin only. Returns the normalized origin. */
export async function validateForgejoBaseUrl(value: string): Promise<string> {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("forgejo_url_invalid"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("forgejo_https_url_required");
  }
  if (url.pathname !== "/" && url.pathname !== "") throw new Error("forgejo_origin_only_required");
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")
    || hostname.endsWith(".internal")) {
    throw new Error("forgejo_private_host_blocked");
  }
  const allowlist = (process.env.FORGEJO_ALLOWED_HOSTS ?? "").split(",")
    .map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (allowlist.length > 0 && !allowlist.includes(hostname)) throw new Error("forgejo_host_not_allowed");
  const bare = hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(bare) ? [{ address: bare }] : await lookup(hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some(({ address }) => unsafeAddress(address))) {
    throw new Error("forgejo_private_host_blocked");
  }
  return url.origin;
}

export interface ForgejoServerIdentity {
  /** "forgejo" when the version string says so, otherwise "gitea". */
  flavor: "forgejo" | "gitea";
  version: string | null;
  login: string;
}

const versionSchema = z.object({ version: z.string().max(200) });
const userSchema = z.object({ login: z.string().min(1).max(255) });

/** Proves the token works by reading /api/v1/version and /api/v1/user. */
export async function validateForgejoCredential(
  credential: ForgejoCredential,
  opts: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<ForgejoServerIdentity> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  async function read<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const deadline = AbortSignal.timeout(10_000);
    const signal = opts.signal ? AbortSignal.any([opts.signal, deadline]) : deadline;
    const response = await withGithubAbort(fetchImpl(new URL(path, credential.baseUrl), {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `token ${credential.token}` },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal,
    }), signal);
    if (response.status === 401 || response.status === 403) {
      void response.body?.cancel().catch(() => {});
      throw new Error("forgejo_auth_failed");
    }
    if (response.status !== 200
      || response.headers.get("content-type")?.split(";")[0]?.toLowerCase() !== "application/json") {
      void response.body?.cancel().catch(() => {});
      throw new Error("forgejo_api_failed");
    }
    const bytes = await readBoundedGithubBody(response, signal, 64 * 1024);
    return schema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  }
  try {
    const version = await read("/api/v1/version", versionSchema);
    const user = await read("/api/v1/user", userSchema);
    return {
      flavor: /forgejo/i.test(version.version) ? "forgejo" : "gitea",
      version: version.version || null,
      login: user.login,
    };
  } catch (error) {
    if (error instanceof Error && error.message === "forgejo_auth_failed") throw error;
    throw new Error("forgejo_api_failed");
  }
}

/** One pull mirror on the connected server, as the server reports it. */
export interface ForgejoMirrorRepository {
  fullName: string;
  htmlUrl: string;
  /** Where the server copies from, e.g. https://github.com/acme/app. Credentials stripped. */
  originalUrl: string | null;
  mirrorInterval: string | null;
  mirrorUpdatedAt: string | null;
}

const MAX_MIRRORS = 50;
const mirrorSchema = z.object({
  full_name: z.string().min(1).max(512),
  html_url: z.string().url().max(2048),
  mirror: z.boolean(),
  original_url: z.string().max(2048).nullish(),
  mirror_interval: z.string().max(64).nullish(),
  mirror_updated: z.string().max(64).nullish(),
}).passthrough();
const mirrorSearchSchema = z.object({ data: z.array(mirrorSchema).max(MAX_MIRRORS) }).passthrough();

/** Keeps only an https origin + path; drops any user:token@ the server echoed back. */
function safeOriginalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    return `${url.origin}${url.pathname}`.replace(/\.git$/, "");
  } catch {
    return null;
  }
}

/**
 * Lists up to 50 pull mirrors ("standby copies") the token can see, via
 * /api/v1/repos/search?mode=mirror. Read-only; one bounded request.
 */
export async function listForgejoMirrors(
  credential: ForgejoCredential,
  opts: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<ForgejoMirrorRepository[]> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const deadline = AbortSignal.timeout(10_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, deadline]) : deadline;
  const url = new URL("/api/v1/repos/search", credential.baseUrl);
  url.search = new URLSearchParams({ mode: "mirror", limit: String(MAX_MIRRORS), sort: "alpha" }).toString();
  try {
    const response = await withGithubAbort(fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `token ${credential.token}` },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal,
    }), signal);
    if (response.status === 401 || response.status === 403) {
      void response.body?.cancel().catch(() => {});
      throw new Error("forgejo_auth_failed");
    }
    if (response.status !== 200
      || response.headers.get("content-type")?.split(";")[0]?.toLowerCase() !== "application/json") {
      void response.body?.cancel().catch(() => {});
      throw new Error("forgejo_api_failed");
    }
    const bytes = await readBoundedGithubBody(response, signal, 1024 * 1024);
    const parsed = mirrorSearchSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    const origin = new URL(credential.baseUrl).origin;
    return parsed.data
      .filter((repo) => repo.mirror && new URL(repo.html_url).origin === origin)
      .map((repo) => ({
        fullName: repo.full_name,
        htmlUrl: repo.html_url,
        originalUrl: safeOriginalUrl(repo.original_url),
        mirrorInterval: repo.mirror_interval ?? null,
        mirrorUpdatedAt: repo.mirror_updated ?? null,
      }));
  } catch (error) {
    if (error instanceof Error && error.message === "forgejo_auth_failed") throw error;
    throw new Error("forgejo_api_failed");
  }
}
