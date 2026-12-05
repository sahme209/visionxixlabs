"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Search, ShieldAlert } from "lucide-react";

/**
 * "Viewed" marks on a pull request's changed files, like GitHub: tick a file
 * once you've read it and it folds away. Marks are kept in this browser per
 * file *version* (a digest of its diff), so a file that changes after you
 * viewed it comes back unticked.
 */

const EVENT = "v19-viewed-change";

function read(key: string): Record<string, string> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, string> : {};
  } catch {
    return {};
  }
}

function write(key: string, value: Record<string, string>) {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* kept for this page only */ }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: key }));
}

/** Which files are viewed at their current version. */
function useViewed(storageKey: string, digests: Record<string, string>): [Set<string>, (path: string, viewed: boolean) => void] {
  const [marks, setMarks] = useState<Record<string, string>>({});
  useEffect(() => {
    const load = () => setMarks(read(storageKey));
    load();
    const onChange = (event: Event) => { if ((event as CustomEvent).detail === storageKey) load(); };
    window.addEventListener(EVENT, onChange);
    window.addEventListener("storage", load);
    return () => { window.removeEventListener(EVENT, onChange); window.removeEventListener("storage", load); };
  }, [storageKey]);
  const viewed = useMemo(() => new Set(Object.keys(digests).filter((path) => marks[path] === digests[path])), [marks, digests]);
  const set = useCallback((path: string, on: boolean) => {
    const next = read(storageKey);
    if (on) next[path] = digests[path] ?? ""; else delete next[path];
    write(storageKey, next);
  }, [storageKey, digests]);
  return [viewed, set];
}

export function ViewedCheckbox({ storageKey, path, digest }: { storageKey: string; path: string; digest: string }) {
  const digests = useMemo(() => ({ [path]: digest }), [path, digest]);
  const [viewed, set] = useViewed(storageKey, digests);
  const on = viewed.has(path);
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-white/10 px-1.5 py-0.5 text-[11px] text-zinc-400 hover:text-white" onClick={(event) => event.stopPropagation()}>
      <input
        type="checkbox"
        checked={on}
        onChange={(event) => {
          set(path, event.target.checked);
          // Fold a file away once it's viewed, like GitHub.
          if (event.target.checked) {
            const details = event.target.closest("details");
            if (details) details.open = false;
          }
        }}
        className="h-3 w-3 accent-emerald-500"
      />
      Viewed
    </label>
  );
}

export function ChangedFilesNav({ storageKey, files }: { storageKey: string; files: Array<{ path: string; anchor: string; status: string; digest: string; flagged: boolean }> }) {
  const digests = useMemo(() => Object.fromEntries(files.map((file) => [file.path, file.digest])), [files]);
  const [viewed] = useViewed(storageKey, digests);
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const shown = needle ? files.filter((file) => file.path.toLowerCase().includes(needle)) : files;
  const done = files.filter((file) => viewed.has(file.path)).length;
  return (
    <div className="sticky top-20 max-h-[calc(100vh-7rem)] space-y-2 overflow-y-auto rounded-xl border border-white/10 p-2">
      <div className="px-2">
        <p className="text-[11px] uppercase tracking-wide text-zinc-500">{done} of {files.length} {files.length === 1 ? "file" : "files"} viewed</p>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/5"><div className="h-full bg-emerald-400/70 transition-all" style={{ width: `${files.length ? (done / files.length) * 100 : 0}%` }} /></div>
      </div>
      {files.length > 6 && (
        <label className="mx-1 flex items-center gap-1.5 rounded-md border border-white/10 bg-black/30 px-2 py-1">
          <Search aria-hidden className="h-3 w-3 text-zinc-500" />
          <span className="sr-only">Filter changed files</span>
          <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter files" className="w-full bg-transparent text-[12px] text-zinc-100 outline-none placeholder:text-zinc-600" />
        </label>
      )}
      <ul>
        {shown.map((file) => (
          <li key={file.path}>
            <a href={`#${file.anchor}`} className={`flex items-center gap-2 rounded-md px-2 py-1 text-[12px] hover:bg-white/5 ${viewed.has(file.path) ? "text-zinc-500" : "text-zinc-300"}`}>
              {viewed.has(file.path)
                ? <Check aria-label="Viewed" className="h-3 w-3 shrink-0 text-emerald-400" />
                : <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${file.status === "added" ? "bg-emerald-400" : file.status === "deleted" ? "bg-rose-400" : file.status === "renamed" ? "bg-sky-400" : "bg-amber-300"}`} />}
              <span className="min-w-0 flex-1 truncate font-mono" title={file.path}>{file.path.split("/").pop()}</span>
              {file.flagged && <ShieldAlert aria-label="Flagged by the risk check" className="h-3 w-3 shrink-0 text-amber-200" />}
            </a>
          </li>
        ))}
        {shown.length === 0 && <li className="px-2 py-1 text-[12px] text-zinc-500">No changed file matches.</li>}
      </ul>
    </div>
  );
}

/** Cookie that remembers Unified or Split for every pull request (read on the server). */
export const DIFF_LAYOUT_COOKIE = "v19_diff_layout";

/** Unified / Split switch above a pull request's changed files. The choice is remembered in this browser. */
export function DiffLayoutToggle({ layout }: { layout: "unified" | "split" }) {
  const router = useRouter();
  const choose = (next: "unified" | "split") => {
    if (next === layout) return;
    document.cookie = `${DIFF_LAYOUT_COOKIE}=${next}; path=/control/code; max-age=31536000; samesite=lax`;
    const url = new URL(window.location.href);
    url.searchParams.delete("diff");
    router.replace(`${url.pathname}${url.search}${url.hash}`);
    router.refresh();
  };
  return (
    <div role="group" aria-label="Diff layout" className="inline-flex overflow-hidden rounded-md border border-white/10 text-[11px]">
      {(["unified", "split"] as const).map((option) => (
        <button key={option} type="button" aria-pressed={layout === option} onClick={() => choose(option)} className={`px-2 py-0.5 capitalize ${layout === option ? "bg-white/10 text-zinc-100" : "text-zinc-400 hover:text-white"}`}>{option}</button>
      ))}
    </div>
  );
}
