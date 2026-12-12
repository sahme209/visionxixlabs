/**
 * V19 Hosting private networking: apps of one environment on one server talk to each other by a stable private
 * name, like Render's private network and Railway's `*.railway.internal`. Pure rules, safe in the browser; sent to
 * the server by hostingStore.ts and applied by the agent (deploy/hosting/agent.mjs, 0.28.0).
 *
 * - Each environment gets its own Docker network on each server (`v19-env-<16 hex>`). A release joins its
 *   environment's network with the private name `<app>.internal`, so `http://api.internal:3000` works the same
 *   in staging and production, and staging can never reach production by name.
 * - Pull request and branch previews, folder deploys and release copies join `v19-previews`: they reach no
 *   release and no database.
 * - A database joins only the networks of the environments it serves (one environment, or every environment of
 *   its apps on that server). Before this round every container shared `v19-hosting`; a database leaves that
 *   shared network once no app container is left on it (after each environment's next deploy).
 * - Several copies share one private name, so connections spread across them. A background worker with a private
 *   name is a private service: reachable from its environment, never from outside.
 * - Only apps on the same server share a network. Apps on different servers reach each other through their
 *   public addresses (V19 doesn't link servers).
 */

export const PREVIEW_NETWORK = "v19-previews";
export const LEGACY_NETWORK = "v19-hosting";
export const NETWORK_RE = /^v19-(env-[0-9a-f]{16}|previews)$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

/** 32-bit FNV-1a, so the name stays stable without Node's crypto (this file also runs in the browser). */
function fnv(text: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/** The Docker network of one environment, the same on every server. */
export function envNetwork(environmentId: string): string {
  return `v19-env-${fnv(environmentId, 0x811c9dc5)}${fnv(environmentId, 0x01000193)}`;
}

/** The network a rollout joins: its environment's for a release, the previews network otherwise. Null keeps the old shared network. */
export function networkFor(kind: string, environmentId: string | null): string | null {
  if (kind === "release") return environmentId ? envNetwork(environmentId) : null;
  return PREVIEW_NETWORK;
}

/** The private name a release answers to inside its environment, or null for a slug that can't be one. */
export function privateHost(appSlug: string): string | null {
  return SLUG_RE.test(appSlug) ? `${appSlug}.internal` : null;
}

export function privateUrl(appSlug: string, port: number): string | null {
  const host = privateHost(appSlug);
  return host ? `http://${host}:${port}` : null;
}

/** The networks a database joins: those of the environments it serves on its server, sorted and without repeats. */
export function databaseNetworks(db: { environmentId: string | null; appIds: string[] }, targets: Array<{ appId: string | null; environmentId: string }>): string[] {
  const envs = targets.filter((t) => t.appId && db.appIds.includes(t.appId) && (db.environmentId === null || db.environmentId === t.environmentId)).map((t) => t.environmentId);
  if (db.environmentId && !envs.includes(db.environmentId)) envs.push(db.environmentId);
  return [...new Set(envs.map(envNetwork))].sort();
}

/** Every network a server should keep: one per environment it runs, plus previews when it runs any. */
export function serverNetworks(environmentIds: string[], hasPreviews: boolean): string[] {
  return [...new Set(environmentIds.map(envNetwork)), ...(hasPreviews ? [PREVIEW_NETWORK] : [])].sort();
}
