import type { ReactNode } from "react";

/**
 * Safe Markdown for READMEs and pull request descriptions. No HTML is ever
 * rendered from the source: everything goes through React text nodes.
 * Supports headings, paragraphs, lists, task lists, quotes, fenced code,
 * tables, rules, and inline code, bold, italic and links. Links to other
 * repository files open inside V19 Code via `resolveLink`.
 */

type Resolve = (href: string) => string | null;

function safeHref(href: string, resolve?: Resolve): string | null {
  const trimmed = href.trim();
  if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("#")) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  return resolve ? resolve(trimmed) : null;
}

export function renderInline(text: string, resolve?: Resolve, keyPrefix = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(`+)([\s\S]*?)\1|!\[([^\]]*)\]\(([^)\s]+)[^)]*\)|\[([^\]]+)\]\(([^)\s]+)[^)]*\)|\*\*([^*]+)\*\*|__([^_]+)__|(?<![A-Za-z0-9])\*([^*\s][^*]*)\*|(?<![A-Za-z0-9])_([^_\s][^_]*)_|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
  let last = 0;
  let n = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) out.push(text.slice(last, index));
    const key = `${keyPrefix}-${n++}`;
    if (match[1]) out.push(<code key={key} className="rounded bg-white/[0.07] px-1 py-px font-mono text-[0.92em] text-zinc-100">{match[2]}</code>);
    else if (match[4] !== undefined) {
      const href = safeHref(match[4], resolve);
      out.push(href ? <a key={key} href={href} className="text-sky-300 underline underline-offset-2" rel="noreferrer noopener" target={href.startsWith("/") || href.startsWith("#") ? undefined : "_blank"}>{match[3] || "image"}</a> : match[3] || "");
    } else if (match[5] !== undefined) {
      const href = safeHref(match[6], resolve);
      const label = renderInline(match[5], resolve, key);
      out.push(href ? <a key={key} href={href} className="text-sky-300 underline underline-offset-2" rel="noreferrer noopener" target={href.startsWith("/") || href.startsWith("#") ? undefined : "_blank"}>{label}</a> : <span key={key}>{label}</span>);
    } else if (match[7] !== undefined || match[8] !== undefined) out.push(<strong key={key} className="font-semibold text-zinc-100">{renderInline(match[7] ?? match[8], resolve, key)}</strong>);
    else if (match[9] !== undefined || match[10] !== undefined) out.push(<em key={key}>{match[9] ?? match[10]}</em>);
    else if (match[11]) out.push(<a key={key} href={match[11]} className="text-sky-300 underline underline-offset-2" rel="noreferrer noopener" target="_blank">{match[11]}</a>);
    last = index + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 80);
}

const HEADING_CLASS = ["", "mt-6 border-b border-white/10 pb-2 text-xl font-semibold", "mt-6 border-b border-white/10 pb-1.5 text-lg font-semibold", "mt-4 text-base font-semibold", "mt-4 text-sm font-semibold", "mt-4 text-sm font-semibold", "mt-4 text-xs font-semibold uppercase tracking-wide text-zinc-400"];

export function CodeMarkdown({ source, resolveLink, maxBlocks = 400 }: { source: string; resolveLink?: Resolve; maxBlocks?: number }) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  const isBlockStart = (line: string) => /^(#{1,6}\s|```|~~~|>\s?|\s*([-*+]|\d+[.)])\s|\s*(-{3,}|\*{3,}|_{3,})\s*$|\|)/.test(line);
  while (i < lines.length && blocks.length < maxBlocks) {
    const line = lines[i];
    const key = `b-${blocks.length}`;
    if (!line.trim()) { i += 1; continue; }
    const fence = /^(```|~~~)\s*([\w+-]*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith(fence[1])) { body.push(lines[i]); i += 1; }
      i += 1;
      blocks.push(<pre key={key} className="mt-3 overflow-x-auto rounded-lg border border-white/10 bg-black/40 p-3 font-mono text-[12px] leading-5 text-zinc-200">{fence[2] && <span className="mb-1 block text-[11px] uppercase tracking-wide text-zinc-500">{fence[2]}</span>}{body.join("\n")}</pre>);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const Tag = `h${Math.min(6, level + 1)}` as "h2";
      blocks.push(<Tag key={key} id={slug(heading[2])} className={HEADING_CLASS[level]}>{renderInline(heading[2], resolveLink, key)}</Tag>);
      i += 1;
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { blocks.push(<hr key={key} className="my-4 border-white/10" />); i += 1; continue; }
    if (/^>\s?/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { body.push(lines[i].replace(/^>\s?/, "")); i += 1; }
      blocks.push(<blockquote key={key} className="mt-3 border-l-2 border-white/20 pl-3 text-zinc-400">{renderInline(body.join(" "), resolveLink, key)}</blockquote>);
      continue;
    }
    if (/^\|.*\|\s*$/.test(line) && /^\|?\s*:?-{2,}/.test(lines[i + 1] ?? "")) {
      const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
      const header = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) { rows.push(cells(lines[i])); i += 1; }
      blocks.push(
        <div key={key} className="mt-3 overflow-x-auto">
          <table className="min-w-full border-collapse text-left text-[12px]">
            <thead><tr>{header.map((cell, c) => <th key={c} className="border border-white/10 bg-white/[0.04] px-2 py-1 font-semibold">{renderInline(cell, resolveLink, `${key}-h${c}`)}</th>)}</tr></thead>
            <tbody>{rows.slice(0, 200).map((row, r) => <tr key={r}>{header.map((_, c) => <td key={c} className="border border-white/10 px-2 py-1 align-top">{renderInline(row[c] ?? "", resolveLink, `${key}-${r}-${c}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    const listItem = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
    if (listItem.test(line)) {
      const ordered = /\d/.test(listItem.exec(line)![2]);
      const items: string[] = [];
      while (i < lines.length && (listItem.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length > 0))) {
        const m = listItem.exec(lines[i]);
        if (m) items.push(m[3]); else items[items.length - 1] += ` ${lines[i].trim()}`;
        i += 1;
      }
      const ListTag = ordered ? "ol" : "ul";
      blocks.push(
        <ListTag key={key} className={`mt-3 space-y-1 pl-5 ${ordered ? "list-decimal" : "list-disc"}`}>
          {items.map((item, n) => {
            const task = /^\[([ xX])\]\s+(.*)$/.exec(item);
            return <li key={n} className={task ? "list-none -ml-5" : ""}>{task ? <span className="inline-flex items-start gap-2"><input type="checkbox" disabled checked={task[1] !== " "} className="mt-1" aria-label={task[1] !== " " ? "Done" : "Not done"} /><span>{renderInline(task[2], resolveLink, `${key}-${n}`)}</span></span> : renderInline(item, resolveLink, `${key}-${n}`)}</li>;
          })}
        </ListTag>,
      );
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && (paragraph.length === 0 || !isBlockStart(lines[i]))) { paragraph.push(lines[i].trim()); i += 1; }
    blocks.push(<p key={key} className="mt-3 leading-6">{renderInline(paragraph.join(" "), resolveLink, key)}</p>);
  }
  return <div className="text-[13px] text-zinc-300 [&>:first-child]:mt-0">{blocks}</div>;
}
