"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { FOUNDER_PAGES, GROUP_ORDER, activePage, commandResults, pageForKey, type Command } from "@/lib/founder/navigation";

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/**
 * The founder console frame: pages grouped in a sidebar, where you are in the top bar, and a command
 * bar (⌘K, Ctrl+K or /) that jumps to any page or finds a workspace by id or member email. "g" then
 * a letter opens a page directly; "?" lists the letters.
 */
export function FounderShell({ email, children }: { email: string; children: React.ReactNode }) {
  const pathname = usePathname() ?? "/founder";
  const router = useRouter();
  const current = activePage(pathname);
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [keysHelp, setKeysHelp] = useState(false);
  const pendingG = useRef<number | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || open) return;
      if (e.key === "/") { e.preventDefault(); setOpen(true); return; }
      if (e.key === "?") { setKeysHelp((v) => !v); return; }
      if (e.key === "Escape") { setKeysHelp(false); return; }
      if (pendingG.current !== null) {
        window.clearTimeout(pendingG.current); pendingG.current = null;
        const page = pageForKey(e.key);
        if (page) { e.preventDefault(); router.push(page.href); }
        return;
      }
      if (e.key === "g") pendingG.current = window.setTimeout(() => { pendingG.current = null; }, 1200);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, router]);

  return (
    <div className="min-h-screen bg-[#08080a] text-zinc-100 lg:grid lg:grid-cols-[232px_1fr]">
      <aside className={`${menu ? "fixed inset-0 z-40 block bg-[#08080a]/95 backdrop-blur" : "hidden"} lg:sticky lg:top-0 lg:block lg:h-screen lg:border-r lg:border-white/[0.06]`}>
        <div className="flex h-12 items-center justify-between px-4">
          <Link href="/founder" className="flex items-center gap-2 text-sm font-semibold tracking-tight"><span aria-hidden className="grid h-5 w-5 place-items-center rounded-md bg-gradient-to-br from-sky-300 to-indigo-500 text-[10px] font-bold text-black">19</span>V19 Founder</Link>
          <button type="button" onClick={() => setMenu(false)} className="rounded-md px-2 py-1 text-xs text-zinc-400 hover:bg-white/5 lg:hidden">Close</button>
        </div>
        <nav aria-label="Founder" className="space-y-5 overflow-y-auto px-2 pb-6 pt-2 lg:h-[calc(100vh-3rem)]">
          {GROUP_ORDER.map((g) => (
            <div key={g}>
              <p className="px-2 pb-1 text-[10px] font-medium uppercase tracking-[0.12em] text-zinc-500">{g}</p>
              <ul className="space-y-px">{FOUNDER_PAGES.filter((p) => p.group === g).map((p) => {
                const on = current?.href === p.href;
                return (
                  <li key={p.href}>
                    <Link href={p.href} onClick={() => setMenu(false)} aria-current={on ? "page" : undefined} className={`group flex items-center justify-between rounded-md px-2 py-1.5 text-[13px] transition ${on ? "bg-white/[0.08] text-white" : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100"}`}>
                      <span className="flex items-center gap-2"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${on ? "bg-sky-300" : "bg-transparent group-hover:bg-zinc-600"}`} />{p.label}</span>
                      {p.key && <kbd className="hidden font-sans text-[10px] text-zinc-600 group-hover:inline">g {p.key}</kbd>}
                    </Link>
                  </li>
                );
              })}</ul>
            </div>
          ))}
          <div>
            <p className="px-2 pb-1 text-[10px] font-medium uppercase tracking-[0.12em] text-zinc-500">Product</p>
            <Link href="/control" className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-zinc-400 transition hover:bg-white/[0.04] hover:text-zinc-100"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-transparent group-hover:bg-zinc-600" />Cockpit<span aria-hidden className="text-zinc-600">↗</span></Link>
          </div>
        </nav>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex h-12 items-center gap-3 border-b border-white/[0.06] bg-[#08080a]/80 px-4 backdrop-blur">
          <button type="button" onClick={() => setMenu(true)} aria-label="Open the founder menu" className="rounded-md px-2 py-1 text-sm text-zinc-300 hover:bg-white/5 lg:hidden">☰</button>
          <p className="min-w-0 truncate text-[13px] text-zinc-500">{current ? <>{current.group}<span className="px-1.5 text-zinc-700">/</span><span className="text-zinc-200">{current.label}</span></> : "Founder console"}</p>
          <button type="button" onClick={() => setOpen(true)} className="ml-auto flex w-full max-w-xs items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-left text-xs text-zinc-500 transition hover:border-white/15 hover:text-zinc-300">
            <span aria-hidden>⌕</span><span className="flex-1">Jump to a page or find a workspace</span><kbd className="rounded border border-white/10 px-1 font-sans text-[10px]">⌘K</kbd>
          </button>
          <span className="hidden truncate text-xs text-zinc-500 md:inline">{email}</span>
        </header>
        <main className="px-4 py-5 sm:px-6">{children}</main>
      </div>

      {open && <CommandBar onClose={() => setOpen(false)} onGo={(href) => { setOpen(false); router.push(href); }} />}
      {keysHelp && (
        <div role="dialog" aria-modal="false" aria-label="Keyboard shortcuts" className="fixed bottom-4 right-4 z-50 w-64 rounded-xl border border-white/10 bg-[#111114] p-4 text-xs shadow-2xl">
          <p className="font-medium text-zinc-100">Keyboard shortcuts</p>
          <ul className="mt-2 space-y-1 text-zinc-400">
            <li className="flex justify-between"><span>Command bar</span><kbd>⌘K or /</kbd></li>
            {FOUNDER_PAGES.filter((p) => p.key).map((p) => <li key={p.href} className="flex justify-between"><span>{p.label}</span><kbd>g {p.key}</kbd></li>)}
          </ul>
          <button type="button" onClick={() => setKeysHelp(false)} className="mt-3 text-zinc-300 underline underline-offset-4">Close</button>
        </div>
      )}
    </div>
  );
}

/** The ⌘K dialog: type to filter, arrows to move, Enter to open, Escape to close. */
export function CommandBar({ onClose, onGo }: { onClose: () => void; onGo: (href: string) => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const listId = useId();
  const results = useMemo(() => commandResults(q), [q]);
  const choose = useCallback((c: Command | undefined) => { if (c) onGo(c.href); }, [onGo]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(results.length - 1, s + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); choose(results[sel]); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh] backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Command bar" className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/10 bg-[#111114] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]">
        <input
          autoFocus value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} onKeyDown={onKey}
          role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={results[sel] ? `${listId}-${sel}` : undefined} aria-label="Page or workspace"
          placeholder="Go to a page, or type a workspace id or member email…"
          className="w-full border-b border-white/[0.08] bg-transparent px-4 py-3.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-500"
        />
        <ul id={listId} role="listbox" aria-label="Results" className="max-h-80 overflow-y-auto p-1.5">
          {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-zinc-500">Nothing matches. Try a page name, a workspace id or an email.</li>}
          {results.map((c, i) => (
            <li key={c.id} id={`${listId}-${i}`} role="option" aria-selected={i === sel} onMouseEnter={() => setSel(i)} onMouseDown={(e) => { e.preventDefault(); choose(c); }}
              className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 ${i === sel ? "bg-white/[0.07]" : ""}`}>
              <span className="min-w-0"><span className="block truncate text-sm text-zinc-100">{c.label}</span><span className="block truncate text-xs text-zinc-500">{c.hint}</span></span>
              <span className="shrink-0 text-[10px] uppercase tracking-wider text-zinc-600">{c.kind === "page" ? c.group : "Search"}</span>
            </li>
          ))}
        </ul>
        <p className="flex gap-3 border-t border-white/[0.06] px-4 py-2 text-[11px] text-zinc-500"><span>↑↓ move</span><span>↵ open</span><span>esc close</span><span className="ml-auto">? shortcuts</span></p>
      </div>
    </div>
  );
}
