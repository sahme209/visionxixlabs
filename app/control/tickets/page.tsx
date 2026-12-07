import { EmptyFigure } from "@/components/cockpit/EmptyFigure";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { IncidentActions } from "@/components/cockpit/IncidentActions";
import { TicketReleaseDraft } from "@/components/cockpit/TicketReleaseDraft";
import { V19ChangeTickets } from "@/components/cockpit/changeTickets/V19ChangeTickets";
import { Recovery } from "@/components/cockpit/Recovery";
import { readRecovery } from "@/lib/releaseops/recoveryRead";
import { canStartReleaseFrom, inTicketFilter, parseTicketFilter, readTicketInbox, TICKET_FILTERS, TICKET_FILTER_LABELS, type TicketInbox, type TicketInboxRow } from "@/lib/cockpit/ticketInbox";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tickets · V19" };

const label = (value: string) => value.replaceAll("_", " ");
const when = (at: string) => new Date(at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
const provider = (row: TicketInboxRow) => row.kind === "incident" ? "Deployment incident" : row.provider === "jira" ? "Jira" : row.provider === "servicenow" ? "ServiceNow" : "Change ticket";

export default async function TicketsPage({ searchParams }: { searchParams?: Promise<{ filter?: string; new?: string; environmentId?: string; start?: string; ticket?: string }> }) {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/tickets");
  const params = (await searchParams) ?? {};
  const filter = parseTicketFilter(params.filter);
  const prefill = params.new === "1" ? { environmentId: params.environmentId, start: params.start } : null;
  const focusKey = typeof params.ticket === "string" && /^V19-\d{1,9}$/.test(params.ticket) ? params.ticket : null;
  const inbox: TicketInbox = await readTicketInbox(String(context.organizationId)).catch(() => ({ rows: [], changes: "unavailable", incidents: "unavailable" }));
  const recovery = await readRecovery(String(context.organizationId));
  const visible = inbox.rows.filter((row) => inTicketFilter(row, filter));
  const count = (f: (typeof TICKET_FILTERS)[number]) => inbox.rows.filter((row) => inTicketFilter(row, f)).length;
  const unavailable = [inbox.changes === "unavailable" && "change tickets", inbox.incidents === "unavailable" && "deployment incidents"].filter(Boolean);
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-[-0.045em]">Tickets</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">V19 change tickets, deployment incidents and Jira or ServiceNow change tickets, the same lists as Tickets in the desktop app. Raise and approve changes here, investigate and resolve incidents, or start a release draft straight from a Jira or ServiceNow ticket.</p>
        </div>
        <TicketReleaseDraft />
      </div>
      {recovery ? <Recovery data={recovery} /> : null}
      <V19ChangeTickets prefill={prefill} focusKey={focusKey} />
      <h2 className="mt-8 text-lg font-semibold text-zinc-100">Incidents, Jira and ServiceNow</h2>
      <nav aria-label="Ticket filters" className="mt-4 flex flex-wrap gap-2 text-sm">
        {TICKET_FILTERS.map((f) => <Link key={f} href={f === "open" ? "/control/tickets" : `/control/tickets?filter=${f}`} aria-current={f === filter ? "page" : undefined}
          className={`rounded-full border px-3 py-1 ${f === filter ? "border-white/30 bg-white/10 text-zinc-100" : "border-white/10 text-zinc-400 hover:text-zinc-200"}`}>{TICKET_FILTER_LABELS[f]}{count(f) > 0 && <> <span className="text-zinc-500">{count(f)}</span></>}</Link>)}
      </nav>
      {unavailable.length > 0 && <p role="status" className="mt-4 text-sm text-amber-300">Couldn&apos;t read {unavailable.join(" or ")} right now. Reload to try again; the list below may be incomplete.</p>}
      {visible.length === 0
        ? inbox.rows.length === 0
          ? <div className="cockpit-empty mt-6">
            <EmptyFigure kind="connection" />
            <p className="cockpit-empty-title">No incidents or outside tickets yet</p>
            <p className="cockpit-empty-text">Deployment incidents appear here when someone reports one. If your team already runs changes in Jira or ServiceNow, connect it to bring those tickets in beside V19&apos;s own.</p>
            <Link className="cockpit-empty-action cockpit-empty-action-quiet" href="/control/integrations">Connect Jira or ServiceNow</Link>
          </div>
          : <p className="cockpit-empty-line mt-6">No tickets match this filter.</p>
        : <ul aria-label={`${TICKET_FILTER_LABELS[filter]} tickets`} className="mt-6 divide-y divide-white/[0.06] rounded-lg border border-white/10">
          {visible.map((row) => <li key={`${row.kind}:${row.id}`} className="flex flex-wrap items-start gap-x-4 gap-y-2 p-4 text-sm">
            <div className="min-w-0 flex-1">
              <p className="text-zinc-100">{row.title}</p>
              <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-zinc-400">
                <span>{provider(row)}</span>
                {row.kind === "change" && <span className="font-mono">{row.reference}</span>}
                <span>{label(row.status)}</span>
                <span>{row.kind === "incident" ? `${label(row.severity)} severity` : `${label(row.priority)} priority`}</span>
                {row.kind === "change" && row.linkedReleaseCount > 0 && <span>{row.linkedReleaseCount} linked release{row.linkedReleaseCount === 1 ? "" : "s"}</span>}
                <span className="text-zinc-500">{when(row.at)}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {row.webUrl && <a href={row.webUrl} target="_blank" rel="noreferrer" className="text-xs text-zinc-300 underline underline-offset-2">Open in {row.kind === "change" ? provider(row) : "source"}</a>}
              {row.kind === "incident" && <Link href={`/control/releases/${encodeURIComponent(row.releaseId)}`} className="text-xs text-zinc-300 underline underline-offset-2">Open release</Link>}
              {row.kind === "incident" && <IncidentActions incidentId={row.id} reference={row.title || row.reference} />}
              {row.kind === "change" && canStartReleaseFrom(row) && <TicketReleaseDraft source={{ id: row.id, reference: row.reference, provider: row.provider as "jira" | "servicenow", title: row.title }} />}
            </div>
          </li>)}
        </ul>}
      <p className="mt-6 max-w-2xl text-xs leading-5 text-zinc-500">Investigate an incident to add notes, assign an owner or change its status. Owners, admins and operators change status and owners; security reviewers can add notes. Every action is recorded in the audit log, the same as in the desktop app.</p>
    </div>
  );
}
