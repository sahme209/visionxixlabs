/**
 * Environment tags and tenant fan-out planning (pure). Tags are `key:value` labels such as
 * `tenant:acme`, `region:eu` or `ring:1`. A release can target a selector; V19 resolves the
 * matching environments and orders them into rings. Planning never dispatches anything: each
 * planned environment still gets its own deployment with its own gates and record.
 */
import { ringOf } from "./ringGate";
import { parseVersionRange, VERSION_RULE_PREFIX } from "./versionRule";

export const MAX_TAGS_PER_ENVIRONMENT = 20;

/**
 * Tags that hold a V19 Code merge rule (`merge:approvals:2`, `merge:deployed:staging`,
 * `merge:path-block:infra/**`, …). Each rule has its own settings panel in cockpit
 * Integrations → V19 Code; the plain tag editors (desktop Settings, environments as code)
 * leave them out and keep them exactly as they are. They don't count toward the tag limit.
 */
export const RULE_TAG_PREFIX = "merge:" as const;

export function isRuleTag(tag: string): boolean {
  return tag.startsWith(RULE_TAG_PREFIX);
}

/** The tags a person edits by hand: everything but the merge rule tags. */
export function plainTags(tags: readonly string[]): string[] {
  return tags.filter((tag) => !isRuleTag(tag));
}

/** The merge rule tags, unchanged. */
export function ruleTags(tags: readonly string[]): string[] {
  return tags.filter(isRuleTag);
}
const TAG = /^[a-z][a-z0-9-]{0,31}:[a-z0-9][a-z0-9._-]{0,63}$/;
/** A version rule's value is a version range, which may hold spaces and >=, <, ^, ~, ||. */
const isVersionRuleTag = (t: string) => t.startsWith(VERSION_RULE_PREFIX) && t.length <= 200 && parseVersionRange(t.slice(VERSION_RULE_PREFIX.length).trim()) !== null;

/**
 * Splits typed tags on spaces and commas, keeping a version rule whole: the words after
 * `version-rule:` that aren't key:value tags belong to its range (`version-rule:>=2.0.0 <3.0.0`).
 */
export function splitTagText(text: string): string[] {
  const out: string[] = [];
  for (const word of text.split(/[\s,]+/).filter(Boolean)) {
    const last = out[out.length - 1];
    if (last?.toLowerCase().startsWith(VERSION_RULE_PREFIX) && !word.includes(":")) out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
  }
  return out;
}

export function normalizeTags(raw: readonly string[]): { ok: true; tags: string[] } | { ok: false; invalid: string[]; reasons: string[] } {
  const tags = [...new Set(raw.map((t) => t.trim().replace(/\s+/g, " ").toLowerCase()).filter(Boolean))].sort();
  // Report what the person typed, not the lowercased form, so "Ring:1" doesn't look valid.
  const typed = (t: string) => raw.find((r) => r.trim().toLowerCase() === t)?.trim() ?? t;
  const reasons: string[] = [];
  const invalid: string[] = tags.filter((t) => (t.startsWith(VERSION_RULE_PREFIX) ? !isVersionRuleTag(t) : !TAG.test(t)));
  if (invalid.some((t) => !t.startsWith(VERSION_RULE_PREFIX))) reasons.push("Tags are key:value, start with a letter, and use lowercase letters, digits, dots, dashes or underscores.");
  if (invalid.some((t) => t.startsWith(VERSION_RULE_PREFIX))) reasons.push("A version rule needs a version range, such as version-rule:>=2.0.0 <3.0.0, version-rule:^2.4 or version-rule:stable.");
  if (tags.filter((t) => t.startsWith(VERSION_RULE_PREFIX)).length > 1) { invalid.push(...tags.filter((t) => t.startsWith(VERSION_RULE_PREFIX)).slice(1)); reasons.push("An environment can have only one version rule."); }
  // Rings must be unambiguous: one ring tag, written ring:0, ring:1, ... (no leading zeros).
  const rings = tags.filter((t) => t.startsWith("ring:"));
  const badRings = rings.filter((t) => !/^ring:(0|[1-9]\d{0,3})$/.test(t));
  if (badRings.length) { invalid.push(...badRings); reasons.push("Write rings as ring:0, ring:1, ring:2 and so on, without leading zeros."); }
  if (rings.length > 1) { invalid.push(...rings.slice(1)); reasons.push("An environment can be in only one ring."); }
  if (invalid.length) return { ok: false, invalid: [...new Set(invalid)].map(typed), reasons };
  if (tags.length > MAX_TAGS_PER_ENVIRONMENT) return { ok: false, invalid: tags.slice(MAX_TAGS_PER_ENVIRONMENT).map(typed), reasons: [`An environment can have at most ${MAX_TAGS_PER_ENVIRONMENT} tags (this has ${tags.length}).`] };
  return { ok: true, tags };
}

/** Selector: space-separated `key:value` terms, all of which must match (AND). `key:*` matches any value. */
export function parseSelector(selector: string): { ok: true; terms: Array<{ key: string; value: string | "*" }> } | { ok: false } {
  const parts = selector.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (parts.length === 0 || parts.length > 5) return { ok: false };
  const terms: Array<{ key: string; value: string | "*" }> = [];
  for (const p of parts) {
    const m = /^([a-z][a-z0-9-]{0,31}):(\*|[a-z0-9][a-z0-9._-]{0,63})$/.exec(p);
    if (!m) return { ok: false };
    terms.push({ key: m[1], value: m[2] });
  }
  return { ok: true, terms };
}

export interface TaggedEnvironment { id: string; name: string; tier: string; tags: readonly string[] }
export interface FanOutPlan { rings: Array<{ ring: number | null; environments: TaggedEnvironment[] }>; matched: number }

export function planFanOut(environments: readonly TaggedEnvironment[], selector: string): { ok: true; plan: FanOutPlan } | { ok: false; error: "selector_invalid" } {
  const parsed = parseSelector(selector);
  if (!parsed.ok) return { ok: false, error: "selector_invalid" };
  const matches = environments.filter((e) => parsed.terms.every((t) => e.tags.some((tag) => { const [k, v] = tag.split(":"); return k === t.key && (t.value === "*" || v === t.value); })));
  const ringOfEnv = (e: TaggedEnvironment) => ringOf(e.tags);
  const groups = new Map<number | null, TaggedEnvironment[]>();
  for (const e of matches) { const r = ringOfEnv(e); (groups.get(r) ?? groups.set(r, []).get(r)!).push(e); }
  const rings = [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a - b))
    .map(([ring, envs]) => ({ ring, environments: envs.sort((x, y) => x.name.localeCompare(y.name)) }));
  return { ok: true, plan: { rings, matched: matches.length } };
}

/**
 * Tag changes that weaken a control, so only an owner may make them: an earlier ring or no ring (skips
 * waiting on the previous ring), dropping rollout:all (waits for one previous-ring environment, not all), or
 * waiting on the previous ring), a larger or removed batch limit, or a removed tenant tag (an archived
 * tenant's environments would no longer be held).
 */
export function tagLoosenings(before: readonly string[], after: readonly string[]): string[] {
  const out: string[] = [];
  const rb = ringOf(before), ra = ringOf(after);
  if (rb !== null && ra === null) out.push("ring tag removed, so the previous-ring gate no longer applies");
  else if (rb !== null && ra !== null && ra < rb) out.push(`moved from ring ${rb} to an earlier ring ${ra}`);
  const batch = (t: readonly string[]) => { const x = t.find((v) => v.startsWith("batch:")); const n = x ? Number(x.slice(6)) : NaN; return Number.isInteger(n) ? n : null; };
  const bb = batch(before), ba = batch(after);
  if (bb !== null && (ba === null || ba > bb)) out.push("batch limit raised or removed");
  for (const t of before) if (t.startsWith("tenant:") && !after.includes(t)) out.push(`${t} tag removed`);
  if (before.includes("rollout:all") && !after.includes("rollout:all")) out.push("rollout:all removed, so it waits for one previous-ring environment instead of all");
  return out;
}
