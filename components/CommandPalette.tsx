"use client";

/**
 * CommandPalette — global ⌘K (or Ctrl+K) overlay.
 *
 * Press ⌘K anywhere on the site → opens a frosted-glass modal with a
 * search input and a typed list of every navigable surface. Type to
 * fuzzy-filter, ↑↓ to move, Enter to navigate. Esc closes.
 *
 * Mounted in app/layout.tsx so it's available globally.
 *
 * Apple/Linear/Vercel/Cron-grade kbd navigator. Coral accent on the
 * active row + result count, surface-frost material, mono-label
 * category headers.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CommandLineIcon,
  MagnifyingGlassIcon,
  SparklesIcon,
  BookOpenIcon,
  ShieldCheckIcon,
  RocketLaunchIcon,
  CloudIcon,
  CodeBracketIcon,
  DocumentTextIcon,
  PlayCircleIcon,
} from "@heroicons/react/24/outline";

interface CommandItem {
  id: string;
  label: string;
  hint?: string;
  href: string;
  category: "Product" | "Resources" | "Company" | "Connect" | "External";
  icon: typeof CommandLineIcon;
  external?: boolean;
  keywords?: readonly string[];
}

const COMMANDS: readonly CommandItem[] = [
  // Product
  { id: "home",       label: "Home",              href: "/",                       category: "Product",   icon: SparklesIcon,      hint: "The landing page" },
  { id: "axiom",      label: "V19 capabilities", href: "/product",          category: "Product",   icon: RocketLaunchIcon,  hint: "Verified product capability inventory" },
  { id: "releaseops", label: "V19 workflow",     href: "/product#workflow-overview",              category: "Product",   icon: ShieldCheckIcon,   hint: "Deployment intake through audit history" },
  { id: "demo",       label: "Try the sandbox",   href: "/demo",                   category: "Product",   icon: PlayCircleIcon,    hint: "Fictional sample data; no production execution" },
  { id: "operator",   label: "Download V19", href: "/download",               category: "Product", icon: CloudIcon, hint: "Install the application", keywords: ["start", "install", "onboard", "access"] },
  { id: "plans",      label: "Access and pricing", href: "/plans",                  category: "Product",   icon: DocumentTextIcon,  hint: "Contact-based production access", keywords: ["pricing", "cost"] },
  { id: "integrations", label: "Integrations",    href: "/integrations",           category: "Product",   icon: CommandLineIcon,   hint: "Every connector we ship" },
  { id: "download",   label: "Product download",  href: "/download",               category: "Product",   icon: CloudIcon, hint: "V19 is delivered as an installed application" },

  // Resources
  { id: "docs",       label: "Documentation",     href: "/docs",                   category: "Resources", icon: BookOpenIcon,      hint: "Self-serve guides for the platform" },
  { id: "blog",       label: "Blog",              href: "/blog",                   category: "Resources", icon: DocumentTextIcon,  hint: "Product notes + deep dives" },
  { id: "whats-new", label: "What's new", href: "/changelog", category: "Resources", icon: RocketLaunchIcon, hint: "Recent releases and improvements", keywords: ["what's new", "release notes", "new features"] },
  { id: "desktop-updates", label: "Desktop updates", href: "/docs/desktop-install#updates", category: "Resources", icon: RocketLaunchIcon, hint: "Installer updates and public release notes", keywords: ["changelog", "releases", "updates"] },
  { id: "insights",   label: "Insights",          href: "/insights",               category: "Resources", icon: BookOpenIcon,      hint: "Field notes from production" },
  { id: "design",     label: "Design system",     href: "/design",                 category: "Resources", icon: SparklesIcon,      hint: "Tokens, materials, primitives" },

  // Company
  { id: "manifesto",  label: "Manifesto",         href: "/manifesto",              category: "Company",   icon: SparklesIcon,      hint: "Seven things we believe" },
  { id: "principles", label: "Design principles", href: "/principles",             category: "Company",   icon: SparklesIcon,      hint: "How we make visual decisions" },
  { id: "handbook",   label: "Engineering handbook", href: "/handbook",            category: "Company",   icon: CodeBracketIcon,   hint: "How we build it" },
  { id: "team",       label: "Team",              href: "/team",                   category: "Company",   icon: SparklesIcon,      hint: "How a small team ships carefully" },
  { id: "trust",      label: "Trust",             href: "/trust",                  category: "Company",   icon: ShieldCheckIcon,   hint: "Safety contract" },
  { id: "security",   label: "Security",          href: "/security",               category: "Company",   icon: ShieldCheckIcon,   hint: "Trust center" },
  { id: "press",      label: "Press & Media",     href: "/press",                  category: "Company",   icon: DocumentTextIcon },
  { id: "contact",    label: "Contact",           href: "/contact",                category: "Company",   icon: DocumentTextIcon,  hint: "One operator, one form" },
  { id: "status",     label: "System status",     href: "/status",                 category: "Company",   icon: ShieldCheckIcon,   hint: "Live uptime" },
  { id: "accessibility", label: "Accessibility",  href: "/accessibility",          category: "Company",   icon: DocumentTextIcon,  hint: "Conformance summary and keyboard shortcuts", keywords: ["a11y", "wcag", "vpat", "screen reader", "keyboard", "shortcuts"] },

  // External
  { id: "linkedin",   label: "LinkedIn",          href: "https://www.linkedin.com/company/vision-xix-labs/", category: "External", icon: ArrowUpRightIcon, external: true },
  { id: "github",     label: "GitHub · V19 repo", href: "https://github.com/sahme209/axiom-releases",     category: "External", icon: ArrowUpRightIcon, external: true },
  { id: "x",          label: "X (Twitter)",       href: "https://x.com/VisionXIXLabs",                      category: "External", icon: ArrowUpRightIcon, external: true },
];

/* Cheap fuzzy match — checks all characters of the query appear, in
   order, as a (possibly non-contiguous) sub-sequence of the haystack.
   Returns a score (higher = better; based on position of first match
   and how clustered the matches are). */
function fuzzyScore(query: string, target: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const t = target.toLowerCase();

  // Exact substring is best.
  const idx = t.indexOf(q);
  if (idx >= 0) return 1000 - idx;

  // Subsequence match — accumulate score, penalize gaps.
  let ti = 0, score = 0, lastIdx = -1;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return 0;
    if (lastIdx >= 0) score -= (found - lastIdx - 1); // gap penalty
    score += 10;
    lastIdx = found;
    ti = found + 1;
  }
  return score;
}

export function CommandPalette() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  // Global ⌘K / Ctrl+K listener
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const isMac = navigator.platform.toLowerCase().includes("mac");
      const cmdKey = isMac ? e.metaKey : e.ctrlKey;
      if (cmdKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (document.activeElement instanceof HTMLElement && !dialogRef.current?.contains(document.activeElement)) returnFocus.current = document.activeElement;
        setOpen((prev) => !prev);
        return;
      }
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // Focus the input when palette opens
  useEffect(() => {
    if (open) {
      // Defer to next tick so the modal mounts first.
      const t = setTimeout(() => inputRef.current?.focus(), 30);
      return () => clearTimeout(t);
    } else {
      setQuery("");
      setActiveIdx(0);
      // WCAG 2.4.3: return focus to where the person was before opening.
      const previous = returnFocus.current;
      returnFocus.current = null;
      if (previous?.isConnected) previous.focus();
    }
  }, [open]);

  // Search-scored, sorted results
  const results = useMemo(() => {
    if (!query.trim()) {
      // No query → group by category, return everything.
      return COMMANDS.map((c) => ({ cmd: c, score: 1 }));
    }
    return COMMANDS
      .map((cmd) => {
        const fields = [cmd.label, cmd.hint ?? "", cmd.category, ...(cmd.keywords ?? [])].join(" ");
        return { cmd, score: fuzzyScore(query, fields) };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);
  }, [query]);

  // Clamp activeIdx into the new results length whenever it changes.
  useEffect(() => {
    if (activeIdx >= results.length) setActiveIdx(Math.max(0, results.length - 1));
  }, [results.length, activeIdx]);

  // Per-section grouping (only when no query — Apple Spotlight style)
  const grouped = useMemo(() => {
    if (query.trim()) return null;
    const out: Record<string, CommandItem[]> = {};
    for (const r of results) {
      (out[r.cmd.category] ??= []).push(r.cmd);
    }
    return out;
  }, [query, results]);

  const onSelect = useCallback((cmd: CommandItem) => {
    setOpen(false);
    if (cmd.external) {
      window.open(cmd.href, "_blank", "noopener,noreferrer");
    } else {
      router.push(cmd.href);
    }
  }, [router]);

  // ↑↓ Enter handling on the input
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Home" && results.length) {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === "End" && results.length) {
      e.preventDefault();
      setActiveIdx(results.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = results[activeIdx]?.cmd;
      if (target) onSelect(target);
    }
  };

  if (!open || ["/control", "/account", "/auth"].some(prefix => pathname?.startsWith(prefix))) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      className="fixed inset-0 z-200 flex items-start justify-center pt-[12vh] px-4"
      ref={dialogRef}
      onKeyDown={(e) => {
        // Keep Tab inside the open dialog (WCAG 2.4.3 focus order).
        if (e.key !== "Tab") return;
        e.preventDefault();
        inputRef.current?.focus();
      }}
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close command palette"
        tabIndex={-1}
        onClick={() => setOpen(false)}
        className="absolute inset-0 bg-black/55 backdrop-blur-sm"
      />

      {/* Modal */}
      <div className="surface-frost relative w-full max-w-xl rounded-2xl overflow-hidden shadow-[0_40px_100px_-30px_rgba(0,0,0,0.6)]">
        {/* Search row */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-white/6">
          <MagnifyingGlassIcon aria-hidden="true" className="h-4 w-4 text-brand-coral/85" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Search the site"
            aria-expanded="true"
            aria-controls="site-command-results"
            aria-autocomplete="list"
            aria-activedescendant={results[activeIdx] ? `site-command-${results[activeIdx].cmd.id}` : undefined}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActiveIdx(0); }}
            onKeyDown={onKeyDown}
            placeholder="Search the site… type, then ↵"
            className="flex-1 bg-transparent text-[14.5px] text-white placeholder:text-zinc-500 outline-hidden border-0 focus:ring-0"
            autoComplete="off"
            spellCheck={false}
          />
          <span role="status" aria-live="polite" className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-400 border border-white/10 rounded-sm px-1.5 py-0.5 tabular-nums">
            <span className="sr-only">{results.length} {results.length === 1 ? "result" : "results"}</span>
            <span aria-hidden="true">{results.length} / {COMMANDS.length}</span>
          </span>
          <kbd aria-hidden="true" className="text-[10px] font-mono text-zinc-400 border border-white/10 rounded-sm px-1.5 py-0.5">ESC</kbd>
        </div>

        {/* Results */}
        <div id="site-command-results" role={results.length ? "listbox" : undefined} aria-label={results.length ? "Site destinations" : undefined} className="max-h-[55vh] overflow-y-auto py-2">
          {results.length === 0 ? (
            <div role="status" className="px-4 py-10 text-center">
              <p className="text-[13px] text-zinc-400 mb-2">No matches.</p>
              <p className="text-[11.5px] text-zinc-400">Try “demo”, “pricing”, “handbook”, or “status”.</p>
            </div>
          ) : grouped ? (
            // No query — grouped Spotlight-style
            (["Product", "Resources", "Company", "External"] as const).map((cat) => {
              const items = grouped[cat];
              if (!items || items.length === 0) return null;
              return (
                <div key={cat} role="group" aria-labelledby={`site-command-group-${cat}`} className="mb-2">
                  <p id={`site-command-group-${cat}`} className="mono-label px-4 py-1.5 text-[9.5px] text-zinc-400">{cat}</p>
                  {items.map((cmd) => {
                    const idx = results.findIndex((r) => r.cmd.id === cmd.id);
                    const active = idx === activeIdx;
                    return <Row key={cmd.id} cmd={cmd} active={active} onSelect={onSelect} onHover={() => setActiveIdx(idx)} />;
                  })}
                </div>
              );
            })
          ) : (
            // Query active — flat list ranked by score
            results.map((r, idx) => (
              <Row
                key={r.cmd.id}
                cmd={r.cmd}
                active={idx === activeIdx}
                onSelect={onSelect}
                onHover={() => setActiveIdx(idx)}
              />
            ))
          )}
        </div>

        {/* Footer — keyboard hints */}
        <div aria-hidden="true" className="flex items-center justify-between gap-3 px-4 py-2 border-t border-white/6 text-[10px] font-mono text-zinc-400">
          <div className="flex items-center gap-2">
            <kbd className="border border-white/10 rounded-sm px-1.5 py-0.5">↑</kbd>
            <kbd className="border border-white/10 rounded-sm px-1.5 py-0.5">↓</kbd>
            <span>move</span>
            <kbd className="border border-white/10 rounded-sm px-1.5 py-0.5 ml-2">↵</kbd>
            <span>open</span>
          </div>
          <span>
            ⌘K / Ctrl+K from anywhere
          </span>
        </div>
      </div>
    </div>
  );
}

function Row({
  cmd, active, onSelect, onHover,
}: {
  cmd: CommandItem;
  active: boolean;
  onSelect: (cmd: CommandItem) => void;
  onHover: () => void;
}) {
  const Icon = cmd.icon;
  return (
    <button
      type="button"
      role="option"
      id={`site-command-${cmd.id}`}
      aria-selected={active}
      tabIndex={-1}
      onMouseEnter={onHover}
      onClick={() => onSelect(cmd)}
      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${
        active
          ? "bg-brand-coral/8 text-white"
          : "text-zinc-300 hover:bg-white/3"
      }`}
    >
      <Icon aria-hidden="true" className={`h-4 w-4 shrink-0 ${active ? "text-brand-coral" : "text-zinc-400"}`} />
      <div className="flex-1 min-w-0">
        <p className={`text-[13.5px] font-medium truncate ${active ? "text-white" : "text-zinc-100"}`}>
          {cmd.label}
        </p>
        {cmd.hint && <p className="text-[11.5px] text-zinc-400 truncate">{cmd.hint}</p>}
        {cmd.external && <span className="sr-only"> (opens in a new tab)</span>}
      </div>
      {cmd.external ? (
        <ArrowUpRightIcon aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 ${active ? "text-brand-coral" : "text-zinc-600"}`} />
      ) : (
        <ArrowRightIcon aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 ${active ? "text-brand-coral" : "text-zinc-600"}`} />
      )}
    </button>
  );
}
