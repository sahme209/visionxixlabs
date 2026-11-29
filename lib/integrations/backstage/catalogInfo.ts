/**
 * Reads ownership from a Backstage catalog-info.yaml (pure). Uses the first `kind: Component`
 * entity (or the first entity if none is a Component). Values are bounded and limited to the
 * characters Backstage entity references use; anything else is ignored rather than stored.
 */
import { parseAllDocuments } from "yaml";

export interface CatalogOwnership { name: string | null; owner: string | null; system: string | null; lifecycle: string | null }
export const CATALOG_FILE_PATHS = ["catalog-info.yaml", "catalog-info.yml"] as const;
export const CODEOWNERS_PATHS = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"] as const;

const SAFE = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,119}$/;
const clean = (v: unknown): string | null => (typeof v === "string" && SAFE.test(v.trim()) ? v.trim() : null);
/** "group:default/payments" and "payments" both display as "payments". */
export const displayRef = (ref: string | null): string | null => (ref ? ref.replace(/^[a-z]+:/i, "").replace(/^default\//, "") : null);

export function parseCatalogInfo(text: string): CatalogOwnership | null {
  if (text.length > 100_000) return null;
  let entities: Record<string, unknown>[];
  try {
    entities = parseAllDocuments(text)
      .filter((d) => d.errors.length === 0)
      .map((d) => d.toJS({ maxAliasCount: 20 }) as unknown)
      .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === "object" && !Array.isArray(e));
  } catch {
    return null;
  }
  const entity = entities.find((e) => e.kind === "Component") ?? entities[0];
  if (!entity) return null;
  const metadata = (entity.metadata ?? {}) as Record<string, unknown>;
  const spec = (entity.spec ?? {}) as Record<string, unknown>;
  const out = { name: clean(metadata.name), owner: displayRef(clean(spec.owner)), system: displayRef(clean(spec.system)), lifecycle: clean(spec.lifecycle) };
  return out.owner || out.system || out.lifecycle || out.name ? out : null;
}
