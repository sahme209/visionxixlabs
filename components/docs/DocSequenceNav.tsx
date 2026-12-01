"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeftIcon, ArrowRightIcon } from "@heroicons/react/24/outline";
import { DOC_SECTIONS } from "./DocsSidebar";

/** The reading order of the guides is the sidebar order, so Previous/Next always agree with it. */
export const DOC_SEQUENCE = DOC_SECTIONS.flatMap(section => section.items.filter(item => item.status !== "coming-soon"));

export function docNeighbours(pathname: string) {
  const path = pathname.replace(/\/+$/u, "") || "/";
  const index = DOC_SEQUENCE.findIndex(item => item.href === path);
  if (index < 0) return null;
  return { prev: DOC_SEQUENCE[index - 1], next: DOC_SEQUENCE[index + 1] };
}

export function DocSequenceNav() {
  const neighbours = docNeighbours(usePathname() ?? "");
  if (!neighbours || (!neighbours.prev && !neighbours.next)) return null;
  const { prev, next } = neighbours;
  return (
    <nav aria-label="Documentation pagination" className="mt-16 pt-6 border-t border-white/6 grid sm:grid-cols-2 gap-3">
      {prev ? (
        <Link href={prev.href} className="rounded-xl border border-white/6 bg-white/2 p-4 hover:border-white/12 hover:bg-white/3 transition-all group">
          <p className="text-[10px] font-semibold text-zinc-400 uppercase tracking-widest mb-1 inline-flex items-center gap-1.5">
            <ArrowLeftIcon className="h-3 w-3" /> Previous
          </p>
          <p className="text-sm font-semibold text-white group-hover:text-orange-300 transition-colors">{prev.label}</p>
        </Link>
      ) : <span />}
      {next ? (
        <Link href={next.href} className="rounded-xl border border-white/6 bg-white/2 p-4 hover:border-white/12 hover:bg-white/3 transition-all group text-right sm:text-right">
          <p className="text-[10px] font-semibold text-zinc-400 uppercase tracking-widest mb-1 inline-flex items-center justify-end gap-1.5 w-full">
            Next <ArrowRightIcon className="h-3 w-3" />
          </p>
          <p className="text-sm font-semibold text-white group-hover:text-orange-300 transition-colors">{next.label}</p>
        </Link>
      ) : <span />}
    </nav>
  );
}
