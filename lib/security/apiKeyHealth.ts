/**
 * API keys as one Workspace health line (lib/security/workspaceHealth.ts): the same needs Key lifelines
 * lists on the API keys page (keyNeeds in keyLifelines.ts), counted, never re-judged. Pure: no I/O.
 * "Narrow it" needs the key's recorded calls, which this line doesn't read, so it is left to the page.
 */
import { keyNeeds, type KlKey } from "./keyLifelines";
import type { WhsScene } from "./workspaceHealth";

export function apiKeyHealthScene(keys: readonly KlKey[], now: Date): WhsScene {
  const n = now.getTime();
  const needs = keyNeeds(keys, now).filter((x) => x.kind !== "narrow");
  const working = keys.filter((k) => !k.revokedAt && !(k.expiresAt && Date.parse(k.expiresAt) <= n)).length;
  if (needs.length === 0) {
    return { tone: "ok", headline: working === 0 ? "No API keys work right now" : `${working} API ${working === 1 ? "key works" : "keys work"}; none needs you`, needs: [] };
  }
  const tone = needs.some((x) => x.tone === "bad") ? "bad" : "wait";
  const more = needs.length - 1;
  return {
    tone,
    headline: more ? `${needs[0]!.title}, and ${more} more` : needs[0]!.title,
    needs: needs.map((x) => ({ tone: x.tone === "bad" ? "bad" as const : "wait" as const })),
  };
}
