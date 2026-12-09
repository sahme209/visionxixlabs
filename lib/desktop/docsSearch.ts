/**
 * Desktop Documentation search (DC03). Pure.
 *
 * Searches the public guides by title, headings and body text, using the same public sources Ask
 * V19 cites: the docs heading index (guide titles and headings) and the docs corpus (the visible
 * text of every public docs section). Every result links to a public page.
 */
import headingIndex from "../docs/guide-heading-index.json";
import docsCorpus from "../support/docsCorpus.json";

export interface DocsSearchResult {
  /** Public path, e.g. "/docs/rollback#verify". */
  href: string;
  title: string;
  /** Short text around the first match, or the section's opening words. */
  snippet: string;
  /** The section's own text (bounded), so the desktop can show it without leaving the app. */
  text: string;
  matchedIn: "title" | "heading" | "body";
}

interface Entry { href: string; title: string; headings: string; body: string }

function pageTitle(href: string, fields: readonly string[]): string {
  const first = (fields[0] ?? "").trim();
  // Guide pages open with a headline sentence ("Rollback is specific to the execution path."),
  // which reads badly as a result title; the address names the guide better.
  if (first && first.length <= 70 && !first.endsWith(".")) return first;
  const slug = href.split("/").filter(Boolean).pop() ?? "docs";
  return slug.replace(/[-_]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

function buildEntries(): Entry[] {
  const guides = (headingIndex as { guides: { href: string; fields: string[] }[] }).guides;
  const sections = (docsCorpus as { sections: { href: string; title: string; text: string }[] }).sections;
  const guideTitle = new Map(guides.map((g) => [g.href, pageTitle(g.href, g.fields)] as const));
  const entries: Entry[] = guides.map((g) => ({ href: g.href, title: guideTitle.get(g.href)!, headings: g.fields.join(" \n "), body: "" }));
  for (const s of sections) {
    const page = s.href.split("#")[0];
    const parent = guideTitle.get(page);
    entries.push({ href: s.href, title: parent && parent !== s.title ? `${parent}: ${s.title}` : s.title, headings: s.title, body: s.text });
  }
  return entries;
}

let cache: Entry[] | null = null;
const entries = () => (cache ??= buildEntries());

export function tokenize(query: string): string[] {
  return query.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
}

/** Every query word must appear in the guide's title, headings or body. Title hits rank first. */
export function searchDocs(query: string, limit = 8): DocsSearchResult[] {
  const tokens = tokenize(query);
  if (!tokens.length) return [];
  const scored: Array<{ score: number; result: DocsSearchResult }> = [];
  for (const e of entries()) {
    const title = e.title.toLowerCase(), headings = e.headings.toLowerCase(), body = e.body.toLowerCase();
    let score = 0;
    let matchedIn: DocsSearchResult["matchedIn"] = "title";
    let ok = true;
    for (const t of tokens) {
      if (title.includes(t)) score += 6;
      else if (headings.includes(t)) { score += 3; if (matchedIn === "title") matchedIn = "heading"; }
      else if (body.includes(t)) { score += 1; matchedIn = "body"; }
      else { ok = false; break; }
    }
    if (!ok) continue;
    scored.push({ score, result: { href: e.href, title: e.title, snippet: snippetFor(e.body || e.headings, tokens[0]), text: sectionText(e), matchedIn } });
  }
  const seen = new Set<string>();
  return scored
    .sort((a, b) => b.score - a.score || a.result.href.length - b.result.href.length)
    .filter(({ result }) => (seen.has(result.href) ? false : (seen.add(result.href), true)))
    .slice(0, limit)
    .map(({ result }) => result);
}

function snippetFor(text: string, token: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const at = clean.toLowerCase().indexOf(token);
  if (at < 0 || clean.length <= 140) return clean.slice(0, 140) + (clean.length > 140 ? "…" : "");
  const start = Math.max(0, at - 50);
  return `${start > 0 ? "…" : ""}${clean.slice(start, start + 140).trim()}${start + 140 < clean.length ? "…" : ""}`;
}

const TEXT_LIMIT = 2400;
function sectionText(e: Entry): string {
  const clean = (e.body || e.headings.split(" \n ").slice(1, 2).join("")).replace(/\s+/g, " ").trim();
  return clean.length > TEXT_LIMIT ? `${clean.slice(0, TEXT_LIMIT).replace(/\s+\S*$/, "")}…` : clean;
}

export interface DocsReading {
  /** Public path that was read, e.g. "/docs/rollback" or "/docs/rollback#limits". */
  href: string;
  title: string;
  /** The page's (or the one section's) visible text, in order. Empty when V19 has no copy of it. */
  sections: { href: string; title: string; text: string }[];
}

/** The bundled copy of a public guide page or section, so the desktop can show it in place. */
export function readDocs(href: string): DocsReading | null {
  const path = href.replace(/^https:\/\/visionxixlabs\.com/, "");
  const [page, anchor] = path.split("#");
  const all = entries();
  const pageEntry = all.find((e) => e.href === page && !e.body);
  const bodies = all.filter((e) => e.body && (anchor ? e.href === path : e.href.split("#")[0] === page));
  if (!bodies.length) return null;
  let budget = 12_000;
  const sections = bodies.map((e) => {
    const text = e.body.replace(/\s+/g, " ").trim().slice(0, Math.max(0, budget));
    budget -= text.length;
    return { href: e.href, title: e.headings, text };
  }).filter((section) => section.text);
  const intro = !anchor ? pageEntry?.headings.split(" \n ")[1]?.trim() : undefined;
  if (intro) sections.unshift({ href: page, title: "Overview", text: intro });
  const title = anchor ? bodies[0].title : pageEntry?.title ?? bodies[0].title.split(":")[0];
  return { href: path, title, sections };
}
