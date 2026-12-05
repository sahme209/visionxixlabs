"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { FileText, Search } from "lucide-react";
import { findFiles } from "@/lib/integrations/forgejo/fileFinder";

/**
 * "Go to file": type part of a path, arrow to a result, Enter to open it.
 * Matching runs in the browser over the paths the page loaded.
 */
export function FileFinder({ paths, blobHrefPrefix, initialQuery = "" }: { paths: string[]; blobHrefPrefix: string; initialQuery?: string }) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => findFiles(query, paths, 60), [query, paths]);
  const hrefFor = (path: string) => `${blobHrefPrefix}${encodeURIComponent(path)}`;

  useEffect(() => { input.current?.focus(); }, []);

  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((value) => Math.min(matches.length - 1, value + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((value) => Math.max(0, value - 1)); }
    else if (event.key === "Enter" && matches[active]) { event.preventDefault(); router.push(hrefFor(matches[active].path)); }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-white/10">
      <label className="flex items-center gap-2 border-b border-white/10 bg-white/[0.03] px-3 py-2">
        <Search aria-hidden className="h-4 w-4 text-zinc-500" />
        <span className="sr-only">Find a file</span>
        <input
          ref={input}
          value={query}
          onChange={(event) => { setQuery(event.target.value); setActive(0); }}
          onKeyDown={onKey}
          role="combobox"
          aria-expanded="true"
          aria-controls="file-finder-results"
          aria-activedescendant={matches[active] ? `file-finder-${active}` : undefined}
          placeholder="Type part of a file name or path"
          className="w-full bg-transparent text-[13px] text-zinc-100 outline-none placeholder:text-zinc-600"
        />
        <span className="shrink-0 text-[11px] text-zinc-500">{matches.length}{matches.length === 60 ? "+" : ""} of {paths.length}</span>
      </label>
      <ul id="file-finder-results" role="listbox" aria-label="Matching files" className="max-h-[60vh] divide-y divide-white/[0.05] overflow-auto">
        {matches.map((match, index) => (
          <li key={match.path} id={`file-finder-${index}`} role="option" aria-selected={index === active}>
            <Link href={hrefFor(match.path)} onMouseEnter={() => setActive(index)} className={`flex items-center gap-2 px-3 py-1.5 font-mono text-[12px] ${index === active ? "bg-sky-400/10 text-zinc-100" : "text-zinc-300 hover:bg-white/[0.03]"}`}>
              <FileText aria-hidden className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              <Highlighted path={match.path} positions={match.positions} />
            </Link>
          </li>
        ))}
        {matches.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-zinc-500">No file matches “{query}”.</li>}
      </ul>
    </div>
  );
}

function Highlighted({ path, positions }: { path: string; positions: number[] }) {
  const marked = new Set(positions);
  return <span className="truncate">{path.split("").map((char, index) => marked.has(index) ? <mark key={index} className="bg-transparent font-semibold text-sky-200">{char}</mark> : <span key={index}>{char}</span>)}</span>;
}

/** Press "t" anywhere on a repository page (outside a text field) to open Go to file. */
export function GoToFileShortcut({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key !== "t" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      event.preventDefault();
      router.push(href);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [href, router]);
  return null;
}
