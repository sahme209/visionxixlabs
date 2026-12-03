"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type DragEvent } from "react";
import { GitPullRequest, Sparkles, User } from "lucide-react";
import { BOARD_COLUMNS, STATUS_PREFIX, type BoardColumn } from "@/lib/integrations/forgejo/issueBoard";
import { labelStyle } from "./codeFormat";

/**
 * The issue board: four columns, cards you can drag between them or move
 * with the "Move to" menu (keyboard and screen readers). Moving sets the
 * issue's status label, or closes / reopens it for Done.
 */

export interface BoardCardView {
  number: number;
  title: string;
  href: string;
  column: BoardColumn;
  automatic: boolean;
  labels: Array<{ name: string; color: string | null }>;
  assignees: string[];
  milestone: string | null;
  pulls: Array<{ number: number; title: string; href: string }>;
}

const MOVE_ERROR: Record<string, string> = {
  forgejo_write_denied: "V19's token can't change issues here. Give it write access.",
  issue_not_found: "That issue is gone. Reload the board.",
};

export function IssueBoard({ repository, cards: initial, columnHints = true }: { repository: string; cards: BoardCardView[]; columnHints?: boolean }) {
  const router = useRouter();
  const [cards, setCards] = useState(initial);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<BoardColumn | null>(null);
  const [status, setStatus] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function move(number: number, column: BoardColumn) {
    const card = cards.find((row) => row.number === number);
    if (!card || card.column === column) return;
    const before = cards;
    setCards((rows) => rows.map((row) => (row.number === number ? { ...row, column, automatic: false } : row)));
    const title = BOARD_COLUMNS.find((row) => row.id === column)?.title ?? column;
    setStatus({ tone: "ok", text: `Moving #${number} to ${title}…` });
    const response = await fetch("/api/dashboard/forgejo-code/issues", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "move", repository, number, column }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) { setStatus({ tone: "ok", text: `Moved #${number} to ${title}.` }); router.refresh(); return; }
    setCards(before);
    setStatus({ tone: "error", text: MOVE_ERROR[body?.error] ?? `#${number} wasn't moved. Try again.` });
  }

  const drop = (column: BoardColumn) => (event: DragEvent) => {
    event.preventDefault();
    setOver(null);
    const number = Number(event.dataTransfer.getData("text/plain"));
    if (Number.isInteger(number) && number > 0) void move(number, column);
  };

  return (
    <div className="space-y-2">
      <p aria-live="polite" className={`min-h-[1.25rem] text-[12px] ${status?.tone === "error" ? "text-amber-200" : "text-zinc-400"}`}>{status?.text ?? ""}</p>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {BOARD_COLUMNS.map((column) => {
          const inColumn = cards.filter((card) => card.column === column.id);
          return (
            <section
              key={column.id}
              aria-label={`${column.title}, ${inColumn.length} issue${inColumn.length === 1 ? "" : "s"}`}
              onDragOver={(event) => { event.preventDefault(); setOver(column.id); }}
              onDragLeave={() => setOver((current) => (current === column.id ? null : current))}
              onDrop={drop(column.id)}
              className={`flex min-h-[12rem] flex-col rounded-xl border bg-white/[0.02] ${over === column.id && dragging !== null ? "border-sky-400/50 bg-sky-400/[0.04]" : "border-white/10"}`}
            >
              <header className="border-b border-white/10 px-3 py-2">
                <h2 className="flex items-center gap-2 text-[13px] font-medium text-zinc-100"><span aria-hidden className="h-2 w-2 rounded-full" style={{ backgroundColor: `#${column.color}` }} />{column.title}<span className="rounded-full bg-white/10 px-1.5 text-[11px] text-zinc-300">{inColumn.length}</span></h2>
                {columnHints && <p className="text-[11px] text-zinc-500">{column.hint}</p>}
              </header>
              <ul className="flex-1 space-y-2 p-2">
                {inColumn.map((card) => (
                  <li
                    key={card.number}
                    draggable
                    onDragStart={(event) => { event.dataTransfer.setData("text/plain", String(card.number)); event.dataTransfer.effectAllowed = "move"; setDragging(card.number); }}
                    onDragEnd={() => setDragging(null)}
                    className={`cursor-grab rounded-lg border border-white/10 bg-[#161616] p-2.5 active:cursor-grabbing ${dragging === card.number ? "opacity-50" : ""}`}
                  >
                    <Link href={card.href} className="block text-[13px] leading-5 text-zinc-100 hover:text-sky-200"><span className="text-zinc-500">#{card.number}</span> {card.title}</Link>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      {card.labels.filter((label) => !label.name.toLowerCase().startsWith(STATUS_PREFIX)).map((label) => <span key={label.name} className="rounded-full border px-1.5 text-[10px]" style={labelStyle(label.color)}>{label.name}</span>)}
                      {card.milestone && <span className="rounded-full border border-white/10 px-1.5 text-[10px] text-zinc-400">{card.milestone}</span>}
                    </div>
                    {card.pulls.length > 0 && (
                      <ul className="mt-1.5 space-y-0.5">
                        {card.pulls.map((pull) => <li key={pull.number}><Link href={pull.href} className="flex items-center gap-1 text-[11px] text-violet-200 hover:underline"><GitPullRequest aria-hidden className="h-3 w-3" />#{pull.number} {pull.title}</Link></li>)}
                      </ul>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                      {card.assignees.length > 0 && <span className="flex items-center gap-1"><User aria-hidden className="h-3 w-3" />{card.assignees.join(", ")}</span>}
                      {card.automatic && card.column !== "todo" && <span className="flex items-center gap-1 text-violet-200/80" title="V19 placed it here because a pull request mentions it. Move it to pin it."><Sparkles aria-hidden className="h-3 w-3" />Moved by V19</span>}
                      <label className="ml-auto flex items-center gap-1">
                        <span className="sr-only">Move #{card.number} to</span>
                        <select value={card.column} onChange={(event) => void move(card.number, event.target.value as BoardColumn)} className="rounded-md border border-white/10 bg-black/40 px-1 py-0.5 text-[11px] text-zinc-200">
                          {BOARD_COLUMNS.map((target) => <option key={target.id} value={target.id}>{target.title}</option>)}
                        </select>
                      </label>
                    </div>
                  </li>
                ))}
                {inColumn.length === 0 && <li className="px-1 py-4 text-center text-[12px] text-zinc-600">Nothing here</li>}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
