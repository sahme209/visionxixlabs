/**
 * Honesty and safety checks for every marketing post (pure). A post with any issue is never
 * published automatically; it waits for the founder. The rules are Samir's standing ones:
 * no SOC 2 or compliance claims, no uptime or SLA promises, no invented customers or numbers,
 * no asking for upvotes, never name or target Optum, UnitedHealth or Change Healthcare.
 */
import { CHANNELS, type ChannelId } from "./channels";

export interface PostDraft {
  channel: ChannelId;
  title?: string;
  text: string;
  tags: readonly string[];
  imageUrl?: string;
  link?: string;
}

const RULES: ReadonlyArray<{ re: RegExp; issue: string }> = [
  { re: /\bsoc\s*-?\s*2\b|\biso\s*27001\b|\bhipaa[- ]compliant\b|\bfedramp\b|\bcertified\b|\bcompliant\b/i, issue: "Mentions a certification or compliance claim (SOC 2, ISO, compliant, certified)." },
  { re: /\bsla\b|\buptime\b|\b99\.\d+\s*%|\bguarantee/i, issue: "Promises uptime, an SLA or a guarantee." },
  { re: /\boptum\b|\bunited\s*health|\bchange\s+healthcare\b/i, issue: "Names Optum, UnitedHealth or Change Healthcare." },
  { re: /\bupvote|\blike and share\b|\bplease (like|share|vote)\b|\bsmash\b/i, issue: "Asks people for upvotes, likes or shares." },
  { re: /\btrusted by\b|\bused by \d|\bour customers (say|love)\b|\bthousands of (teams|companies|customers)\b|\bleading (banks|companies|teams) use\b/i, issue: "Claims customers V19 does not have." },
  { re: /\bbest\b(?! practice)|\bnumber one\b|\bworld'?s first\b|(^|\s)#1\b/i, issue: "Makes a superlative claim that is not proven." },
];

/** Hashtags written inline in the text plus the tag list. */
export function hashtagCount(text: string, tags: readonly string[]): number {
  return (text.match(/(^|\s)#[A-Za-z][\w]*/g) ?? []).length + tags.length;
}

/**
 * Every number in `text` must appear in `facts`: a draft may not invent figures. Version numbers
 * and the product name V19 are allowed.
 */
export function inventedNumbers(text: string, facts: string): string[] {
  const nums = text.replace(/https?:\/\/\S+/g, "").replace(/\bV19\b/gi, "").replace(/\b\d+\.\d+\.\d+\b/g, "").match(/\d+(?:[.,]\d+)?%?/g) ?? [];
  return [...new Set(nums.filter((n) => !facts.includes(n.replace(/%$/, ""))))];
}

/** All issues with a draft; empty means it may go out on its own. `facts` is what the draft was written from. */
export function checkPost(d: PostDraft, facts: string): string[] {
  const c = CHANNELS[d.channel];
  const issues: string[] = [];
  const all = `${d.title ?? ""}\n${d.text}`;
  for (const r of RULES) if (r.re.test(all)) issues.push(r.issue);
  if (!d.text.trim()) issues.push("The post is empty.");
  if (d.text.length > c.maxChars) issues.push(`Longer than ${c.maxChars.toLocaleString("en-US")} characters.`);
  if (hashtagCount(d.text, d.tags) > c.maxHashtags) issues.push(`More than ${c.maxHashtags} hashtags.`);
  if (c.needsImage && !d.imageUrl) issues.push(`${c.label} needs an image.`);
  if (d.imageUrl && !/sample data/i.test(d.text)) issues.push("Shows a product screen without saying it is sample data.");
  if (d.channel === "x" && /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(com|io|dev|ai|net)\b/i.test(d.text)) issues.push(`${c.label} posts carry no links.`);
  if (c.kind === "article" && !d.title?.trim()) issues.push("The article has no title.");
  const made = inventedNumbers(all, facts);
  if (made.length) issues.push(`Uses numbers that are not in V19's records: ${made.slice(0, 4).join(", ")}.`);
  return issues;
}
