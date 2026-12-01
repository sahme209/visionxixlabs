/**
 * Config contracts (pure). The biggest outages of recent years shipped a generated config or content
 * file that was valid enough to deploy but broke its reader: Cloudflare's bot-management feature file
 * doubled past its 200-feature limit (Nov 2025); CrowdStrike's channel file had 21 fields where the
 * sensor expected 20 (Jul 2024). A contract states what a target's content must look like; V19 checks
 * the exact submitted bytes (their sha256 must be the change's contentHash) before any stage is allowed.
 */

export const CONTRACT_FORMATS = ["json", "lines", "text"] as const;
export type ContractFormat = (typeof CONTRACT_FORMATS)[number];

export interface ConfigContractRule {
  /** Exact target, or a prefix ending in `*` (e.g. "flags/*"). */
  target: string;
  format: ContractFormat;
  maxBytes: number | null;
  maxEntries: number | null;
  /** lines: every entry must have exactly this many fields. */
  fieldCount: number | null;
  fieldDelimiter: string;
  /** json: keys each object entry (or the top-level object) must have. */
  requiredKeys: readonly string[];
  /** Largest allowed growth over the last applied content of this target, in percent (entries and bytes). */
  maxGrowthPercent: number | null;
}

export interface ContentFacts { bytes: number; entries: number }

export function contractMatches(rule: Pick<ConfigContractRule, "target">, target: string): boolean {
  return rule.target.endsWith("*") ? target.startsWith(rule.target.slice(0, -1)) : rule.target === target;
}

/** The most specific contract for a target: an exact match, else the longest matching prefix. */
export function matchContract<T extends Pick<ConfigContractRule, "target">>(rules: readonly T[], target: string): T | null {
  const exact = rules.find((r) => !r.target.endsWith("*") && r.target === target);
  if (exact) return exact;
  return rules.filter((r) => r.target.endsWith("*") && contractMatches(r, target)).sort((a, b) => b.target.length - a.target.length)[0] ?? null;
}

const MAX_REPORTED = 5;

export function evaluateContract(rule: ConfigContractRule, content: string, previous: ContentFacts | null): { ok: boolean; facts: ContentFacts; violations: string[] } {
  const violations: string[] = [];
  const bytes = Buffer.byteLength(content, "utf8");
  let entries = 0;
  if (rule.format === "json") {
    let doc: unknown;
    try { doc = JSON.parse(content); } catch { return { ok: false, facts: { bytes, entries: 0 }, violations: ["content is not valid JSON"] }; }
    const items: unknown[] = Array.isArray(doc) ? doc : doc && typeof doc === "object" ? [doc] : [];
    entries = Array.isArray(doc) ? doc.length : doc && typeof doc === "object" ? Object.keys(doc).length : 0;
    if (rule.requiredKeys.length) {
      let missing = 0;
      items.forEach((item, i) => {
        const absent = rule.requiredKeys.filter((k) => !item || typeof item !== "object" || !(k in (item as Record<string, unknown>)));
        if (absent.length && missing++ < MAX_REPORTED) violations.push(`${Array.isArray(doc) ? `entry ${i + 1}` : "document"} is missing ${absent.join(", ")}`);
      });
      if (missing > MAX_REPORTED) violations.push(`${missing - MAX_REPORTED} more entries are missing required keys`);
    }
  } else {
    const lines = content.split(/\r?\n/).filter((l) => l.trim() !== "" && !(rule.format === "lines" && l.trimStart().startsWith("#")));
    entries = lines.length;
    if (rule.format === "lines" && rule.fieldCount !== null) {
      let bad = 0;
      lines.forEach((line, i) => {
        const fields = line.split(rule.fieldDelimiter).length;
        if (fields !== rule.fieldCount && bad++ < MAX_REPORTED) violations.push(`entry ${i + 1} has ${fields} fields, expected ${rule.fieldCount}`);
      });
      if (bad > MAX_REPORTED) violations.push(`${bad - MAX_REPORTED} more entries have the wrong number of fields`);
    }
  }
  if (rule.maxBytes !== null && bytes > rule.maxBytes) violations.push(`${bytes} bytes exceeds the limit of ${rule.maxBytes}`);
  if (rule.maxEntries !== null && entries > rule.maxEntries) violations.push(`${entries} entries exceeds the limit of ${rule.maxEntries}`);
  if (rule.maxGrowthPercent !== null && previous) {
    const grew = (now: number, before: number) => before > 0 ? ((now - before) / before) * 100 : 0;
    const entryGrowth = grew(entries, previous.entries), byteGrowth = grew(bytes, previous.bytes);
    if (entryGrowth > rule.maxGrowthPercent) violations.push(`entries grew ${Math.round(entryGrowth)}% (from ${previous.entries} to ${entries}); the limit is ${rule.maxGrowthPercent}%`);
    if (byteGrowth > rule.maxGrowthPercent) violations.push(`size grew ${Math.round(byteGrowth)}% (from ${previous.bytes} to ${bytes} bytes); the limit is ${rule.maxGrowthPercent}%`);
  }
  return { ok: violations.length === 0, facts: { bytes, entries }, violations };
}

type ContractShape = { format: string; maxBytes: number | null; maxEntries: number | null; fieldCount: number | null; fieldDelimiter: string; requiredKeys: string[]; maxGrowthPercent: number | null };
/** Ways a contract change accepts content the old contract refused. Empty when it only tightens. */
export function contractLoosenings(before: ContractShape, after: ContractShape): string[] {
  const out: string[] = [];
  const looserLimit = (b: number | null, a: number | null) => b !== null && (a === null || a > b);
  if (before.format !== after.format) out.push("format changed");
  if (looserLimit(before.maxBytes, after.maxBytes)) out.push("larger or no size limit");
  if (looserLimit(before.maxEntries, after.maxEntries)) out.push("more or unlimited entries");
  if (looserLimit(before.maxGrowthPercent, after.maxGrowthPercent)) out.push("more growth allowed");
  if (before.fieldCount !== null && after.fieldCount !== before.fieldCount) out.push("field count changed");
  if (before.fieldDelimiter !== after.fieldDelimiter) out.push("field delimiter changed");
  const dropped = before.requiredKeys.filter((k) => !after.requiredKeys.includes(k));
  if (dropped.length) out.push(`required keys removed: ${dropped.join(", ")}`);
  return out;
}
