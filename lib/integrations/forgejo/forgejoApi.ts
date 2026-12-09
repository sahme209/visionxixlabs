import "server-only";

import { z } from "zod";
import { readBoundedGithubBody, withGithubAbort } from "@/lib/connectors/github/boundedGithubRead";
import type { ForgejoCredential } from "./forgejoServer";

/**
 * Low-level, bounded access to the workspace's Forgejo / Gitea API for V19 Code.
 * Same rules as the merge-check client: only the connected server's origin,
 * no redirects, no cookies, a deadline on every call, size limits on every
 * response, and the token never leaves the server.
 */

export const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/;
export const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

export type ForgejoApiError = "forgejo_auth_failed" | "forgejo_not_found" | "forgejo_api_failed" | "forgejo_write_denied" | "forgejo_conflict";

export function forgejoErrorCode(error: unknown): ForgejoApiError {
  const message = error instanceof Error ? error.message : "";
  return message === "forgejo_auth_failed" || message === "forgejo_not_found" || message === "forgejo_write_denied" || message === "forgejo_conflict"
    ? message
    : "forgejo_api_failed";
}

export interface ForgejoApiOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export function createForgejoApi(credential: ForgejoCredential, opts: ForgejoApiOptions = {}) {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const origin = new URL(credential.baseUrl).origin;

  function deadline(ms = 10_000): AbortSignal {
    const timer = AbortSignal.timeout(ms);
    return opts.signal ? AbortSignal.any([opts.signal, timer]) : timer;
  }

  function url(path: string, query: Record<string, string> = {}): URL {
    if (!path.startsWith("/api/v1/")) throw new Error("forgejo_api_failed");
    const u = new URL(path, origin);
    if (u.origin !== origin) throw new Error("forgejo_api_failed");
    u.search = new URLSearchParams(query).toString();
    return u;
  }

  async function send(path: string, query: Record<string, string>, init: { method: string; body?: unknown; accept: string }, ms?: number) {
    const signal = deadline(ms);
    const response = await withGithubAbort(fetchImpl(url(path, query), {
      method: init.method,
      headers: {
        Accept: init.accept,
        Authorization: `token ${credential.token}`,
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal,
    }), signal);
    return { response, signal };
  }

  function fail(response: Response, write: boolean): never {
    void response.body?.cancel().catch(() => {});
    if (response.status === 401) throw new Error("forgejo_auth_failed");
    if (response.status === 403) throw new Error(write ? "forgejo_write_denied" : "forgejo_auth_failed");
    if (response.status === 404) throw new Error("forgejo_not_found");
    if (response.status === 405 || response.status === 409 || response.status === 422) throw new Error("forgejo_conflict");
    throw new Error("forgejo_api_failed");
  }

  return {
    origin,

    /** GET JSON. `allowMissing` turns a 404 into null. */
    async getJson<T>(path: string, query: Record<string, string>, schema: z.ZodType<T>, opts2: { allowMissing?: boolean; limit?: number } = {}): Promise<T | null> {
      const { response, signal } = await send(path, query, { method: "GET", accept: "application/json" });
      if (opts2.allowMissing && response.status === 404) {
        void response.body?.cancel().catch(() => {});
        return null;
      }
      if (response.status !== 200) fail(response, false);
      if (response.headers.get("content-type")?.split(";")[0]?.toLowerCase() !== "application/json") fail(response, false);
      const bytes = await readBoundedGithubBody(response, signal, opts2.limit ?? 1024 * 1024);
      return schema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    },

    /** The server's X-Total-Count for a list (fetches one row); null on 404 or when the server doesn't send it. */
    async count(path: string, query: Record<string, string>): Promise<number | null> {
      const { response } = await send(path, { ...query, limit: "1", page: "1" }, { method: "GET", accept: "application/json" });
      void response.body?.cancel().catch(() => {});
      if (response.status === 404) return null;
      if (response.status !== 200) fail(response, false);
      const total = Number(response.headers.get("x-total-count"));
      return Number.isInteger(total) && total >= 0 ? total : null;
    },

    /** GET text (a diff). Returns null when it is larger than `limit` bytes. */
    async getText(path: string, query: Record<string, string>, limit: number): Promise<string | null> {
      const { response, signal } = await send(path, query, { method: "GET", accept: "text/plain" }, 20_000);
      if (response.status !== 200) fail(response, false);
      try {
        const bytes = await readBoundedGithubBody(response, signal, limit);
        return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      } catch (error) {
        if (error instanceof Error && /too_large|limit|too large|exceed/i.test(error.message)) return null;
        throw error;
      }
    },

    /** GET raw bytes (an archive). Returns null when it is larger than `limit` bytes; 404 throws forgejo_not_found. */
    async getBytes(path: string, query: Record<string, string>, limit: number, ms = 30_000): Promise<Uint8Array | null> {
      const { response, signal } = await send(path, query, { method: "GET", accept: "application/octet-stream" }, ms);
      if (response.status !== 200) fail(response, false);
      const declared = Number(response.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > limit) {
        void response.body?.cancel().catch(() => {});
        return null;
      }
      try {
        return await readBoundedGithubBody(response, signal, limit);
      } catch (error) {
        if (error instanceof Error && /too_large|limit|too large|exceed/i.test(error.message)) return null;
        throw error;
      }
    },

    /** POST/PATCH/PUT/DELETE JSON; returns the parsed body when there is one. */
    async write(method: "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown, ms = 30_000, query: Record<string, string> = {}): Promise<unknown> {
      const { response, signal } = await send(path, query, { method, body, accept: "application/json" }, ms);
      if (response.status < 200 || response.status >= 300) fail(response, true);
      if (response.status === 204 || response.headers.get("content-type")?.split(";")[0]?.toLowerCase() !== "application/json") {
        void response.body?.cancel().catch(() => {});
        return null;
      }
      const bytes = await readBoundedGithubBody(response, signal, 256 * 1024);
      try { return JSON.parse(new TextDecoder("utf-8", { fatal: false }).decode(bytes)); } catch { return null; }
    },
  };
}

export type ForgejoApi = ReturnType<typeof createForgejoApi>;
