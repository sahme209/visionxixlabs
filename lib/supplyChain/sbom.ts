/**
 * Software bill of materials for build-once releases (pure, no IO).
 *
 * CI sends the components of the build with its build-once result. V19 keeps a compact,
 * normalized list (name, version, ecosystem) and can show exactly what changes between the
 * release running in an environment and the one about to be deployed: added, removed and
 * changed-version components. Full SBOM files stay with the customer's build.
 */
export const MAX_SBOM_COMPONENTS = 5000;

export interface SbomComponent { name: string; version: string; ecosystem: string | null }
export interface SbomDiff { added: SbomComponent[]; removed: SbomComponent[]; changed: Array<{ name: string; ecosystem: string | null; from: string; to: string }>; unchanged: number }

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Ecosystem from a package URL (pkg:npm/..., pkg:pypi/...), else null. */
function ecosystemOf(purl: unknown): string | null {
  const m = /^pkg:([a-z0-9.+-]{1,32})\//i.exec(clean(purl, 512));
  return m ? m[1].toLowerCase() : null;
}

/**
 * Accepts the compact list V19 documents ({ name, version, purl? }[]), an SPDX JSON document
 * (packages[]) or a CycloneDX JSON document (components[]). Returns null when it is none of them
 * or has more than MAX_SBOM_COMPONENTS entries.
 */
export function normalizeSbom(raw: unknown): SbomComponent[] | null {
  let list: unknown[] | null = null;
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if (Array.isArray(o.packages)) list = o.packages;
    else if (Array.isArray(o.components)) list = o.components;
  }
  if (!list || list.length > MAX_SBOM_COMPONENTS) return null;
  const seen = new Map<string, SbomComponent>();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const name = clean(o.name, 200);
    const version = clean(o.version ?? o.versionInfo, 100);
    if (!name || !version) continue;
    const refs = Array.isArray(o.externalRefs) ? (o.externalRefs as Array<Record<string, unknown>>) : [];
    const purl = o.purl ?? refs.find((r) => r?.referenceType === "purl")?.referenceLocator;
    const c = { name, version, ecosystem: ecosystemOf(purl) };
    seen.set(`${c.ecosystem ?? ""}\u0000${name}\u0000${version}`, c);
  }
  return [...seen.values()].sort((a, b) => (a.ecosystem ?? "").localeCompare(b.ecosystem ?? "") || a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** What changes going from `running` to `candidate`. A package present in several versions is compared as a set. */
export function diffSbom(running: SbomComponent[], candidate: SbomComponent[]): SbomDiff {
  const key = (c: { name: string; ecosystem: string | null }) => `${c.ecosystem ?? ""}\u0000${c.name}`;
  const group = (list: SbomComponent[]) => {
    const m = new Map<string, SbomComponent[]>();
    for (const c of list) m.set(key(c), [...(m.get(key(c)) ?? []), c]);
    return m;
  };
  const before = group(running), after = group(candidate);
  const diff: SbomDiff = { added: [], removed: [], changed: [], unchanged: 0 };
  for (const [k, next] of after) {
    const prev = before.get(k);
    if (!prev) { diff.added.push(...next); continue; }
    const pv = prev.map((c) => c.version).sort().join(", "), nv = next.map((c) => c.version).sort().join(", ");
    if (pv === nv) diff.unchanged += 1;
    else diff.changed.push({ name: next[0].name, ecosystem: next[0].ecosystem, from: pv, to: nv });
  }
  for (const [k, prev] of before) if (!after.has(k)) diff.removed.push(...prev);
  return diff;
}
