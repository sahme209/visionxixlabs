import { useState } from "react";
import { Globe } from "lucide-react";
import { openExternal } from "../lib/notifications";

/** Web research the Agent did this conversation, shown like Claude's and ChatGPT's source list.
 * Display only: titles and links come from recorded tool results; nothing here fetches a page. */
export const WEB_RESEARCH_TOOLS = new Set(["search_web", "read_web_page"]);
export const isWebResearchAction = (action: { toolName: string }) => WEB_RESEARCH_TOOLS.has(action.toolName);

export type WebSource = { title: string; url: string; host: string; read: boolean; published?: string };
type RecordedAction = { id?: string; toolName: string; status: string; argsJson?: unknown; resultJson?: unknown };

function httpsUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url : null; } catch { return null; }
}

/** Pure: searches run and sources found, newest research last, de-duplicated by URL. Pages the Agent opened are marked read. */
export function webResearchSummary(actions: ReadonlyArray<RecordedAction>): { searches: string[]; sources: WebSource[]; failed: number } {
  const searches: string[] = [];
  const byUrl = new Map<string, WebSource>();
  let failed = 0;
  for (const action of actions) {
    if (!isWebResearchAction(action)) continue;
    if (action.status === "failed") { failed += 1; continue; }
    if (action.status !== "executed") continue;
    const result = action.resultJson && typeof action.resultJson === "object" ? action.resultJson as Record<string, unknown> : {};
    if (action.toolName === "search_web" && result.kind === "web_search") {
      if (typeof result.query === "string" && result.query) searches.push(result.query.slice(0, 200));
      for (const hit of Array.isArray(result.results) ? result.results : []) {
        const row = hit && typeof hit === "object" ? hit as Record<string, unknown> : {};
        const url = httpsUrl(row.url);
        if (!url || byUrl.has(url.href)) continue;
        byUrl.set(url.href, { title: typeof row.title === "string" && row.title ? row.title.slice(0, 200) : url.hostname, url: url.href, host: url.hostname.replace(/^www\./, ""), read: false,
          ...(typeof row.published === "string" ? { published: row.published.slice(0, 10) } : {}) });
      }
    }
    if (action.toolName === "read_web_page" && result.kind === "web_page") {
      const url = httpsUrl(result.url);
      if (!url) continue;
      const existing = byUrl.get(url.href);
      byUrl.set(url.href, { ...(existing ?? { title: typeof result.title === "string" && result.title ? result.title.slice(0, 200) : url.hostname, url: url.href, host: url.hostname.replace(/^www\./, "") }), read: true });
    }
  }
  return { searches, sources: [...byUrl.values()], failed };
}

export function AgentWebSources({ actions }: { actions: ReadonlyArray<RecordedAction> }) {
  const { searches, sources, failed } = webResearchSummary(actions);
  const [open, setOpen] = useState(false);
  if (searches.length === 0 && sources.length === 0 && failed === 0) return null;
  const read = sources.filter(source => source.read);
  const shown = open ? sources.slice(0, 24) : (read.length ? read : sources).slice(0, 4);
  const summary = [searches.length ? `Searched the web${searches.length > 1 ? ` ${searches.length} times` : ""}` : "", sources.length ? `${sources.length} source${sources.length === 1 ? "" : "s"}` : "", read.length ? `${read.length} read` : "", failed ? `${failed} failed` : ""].filter(Boolean).join(" · ");
  return (
    <section aria-label="Web sources" className="rounded-xl border border-white/10 px-4 py-3 text-xs">
      <button data-help-id="agent.workspace.web-sources" type="button" aria-expanded={open} onClick={() => setOpen(current => !current)} className="flex w-full items-center justify-between gap-3 text-left text-zinc-300">
        <span className="flex items-center gap-2"><Globe size={13} aria-hidden="true" className="text-zinc-500" />{summary}</span>
        {sources.length > shown.length || open ? <span className="text-zinc-500">{open ? "Show less" : "Show all"}</span> : null}
      </button>
      {open && searches.length > 0 && <p className="mt-2 text-[11px] text-zinc-500">{searches.map(query => `“${query}”`).join(", ")}</p>}
      {shown.length > 0 && <ul className="mt-2 space-y-1.5">
        {shown.map(source => <li key={source.url} className="flex min-w-0 items-baseline gap-2">
          <a href={source.url} onClick={event => { event.preventDefault(); void openExternal(source.url); }} className="min-w-0 truncate text-zinc-300 underline decoration-zinc-300/30 underline-offset-2 hover:text-white">{source.title}</a>
          <span className="shrink-0 text-[11px] text-zinc-500">{source.host}{source.published ? ` · ${source.published}` : ""}{source.read ? " · read" : ""}</span>
        </li>)}
      </ul>}
    </section>
  );
}
