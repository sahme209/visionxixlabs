import Link from "next/link";
import { findWorkspaces, readCustomers } from "@/lib/founder/founderWorkspace";
import { customerList, parseFilter, parseSort, withStoppedFeatures, withTags } from "@/lib/founder/customerList";
import { readAccountTags } from "@/lib/founder/founderAccountTags";
import { normalizeTag, tagCounts } from "@/lib/founder/accountNotes";
import { readFeaturesByWorkspace } from "@/lib/founder/founderFeatureAdoption";
import { CustomerListView } from "@/components/founder/CustomerList";
import { RevenueAtRiskView } from "@/components/founder/RevenueAtRisk";
import { revenueAtRisk } from "@/lib/founder/revenueAtRisk";
import { RoomToGrowView } from "@/components/founder/RoomToGrow";
import { roomToGrow } from "@/lib/founder/roomToGrow";
import { HealthHistoryView } from "@/components/founder/HealthHistory";
import { readHealthHistory } from "@/lib/founder/founderHealthHistory";
import { parseLookupQuery } from "@/lib/founder/workspaceLookup";
import { workspaceLabel } from "@/lib/founder/business";
import { BTN_PRIMARY, BTN_SECONDARY } from "@/components/founder/buttons";

export const dynamic = "force-dynamic";

/** Every workspace, or find one by part of its id or a member's email. The layout has already checked the founder. */
export default async function FounderWorkspacesPage({ searchParams }: { searchParams: Promise<{ q?: string; filter?: string; sort?: string; tag?: string }> }) {
  const sp = await searchParams;
  const raw = sp.q ?? "";
  const query = parseLookupQuery(raw);
  const matches = query ? await findWorkspaces(query) : null;
  const [rows, health, features, notes] = raw ? [null, null, null, null] : await Promise.all([readCustomers(), readHealthHistory(), readFeaturesByWorkspace().catch(() => null), readAccountTags()]);
  const withFeatures = rows && features ? withStoppedFeatures(rows, features) : rows;
  const customers = withFeatures && notes ? withTags(withFeatures, notes.accounts) : withFeatures;
  const tag = sp.tag ? normalizeTag(sp.tag) : null;
  const now = new Date();
  return (
    <div className="max-w-5xl space-y-4 pb-10">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Workspaces</h1>
          <Link href="/founder/outreach" className={BTN_PRIMARY}>Reach out today<span aria-hidden>→</span></Link>
        </div>
        <p className="mt-1 text-sm text-zinc-400">Every customer workspace is listed below. To jump to one, search by the end of its id (as shown on Run the business) or by a member&apos;s email. Open a workspace to see its plan, people, payments, support conversations, activity and what V19 did for it automatically.</p>
      </div>
      <form method="get" role="search" className="flex gap-2">
        <label htmlFor="q" className="sr-only">Workspace id or member email</label>
        <input id="q" name="q" defaultValue={raw} maxLength={120} placeholder="abc123 or name@company.com" className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600" />
        <button type="submit" className={BTN_SECONDARY}>Search</button>
      </form>
      {raw && !query && <p role="status" className="text-sm text-zinc-300">Enter at least 4 letters or digits of a workspace id, or part of an email address.</p>}
      {query && matches === null && <p role="status" className="text-sm text-zinc-300">The search could not run right now. Try again.</p>}
      {matches && (matches.length === 0 ? <p role="status" className="text-sm text-zinc-400">No workspace matches.</p> : (
        <ul className="space-y-1.5">{matches.map((m) => (
          <li key={m.organizationId}>
            <Link href={`/founder/workspaces/${m.organizationId}`} className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-white/8 bg-black/20 px-3 py-2 text-sm hover:bg-white/[0.04]">
              <span className="text-zinc-100">{workspaceLabel(m.organizationId)}{m.matchedEmail && <span className="ml-2 text-xs text-zinc-400">{m.matchedEmail}</span>}</span>
              <span className="text-xs text-zinc-500"><span className="capitalize">{m.tier ?? "free"}</span> · {m.members} member{m.members === 1 ? "" : "s"}</span>
            </Link>
          </li>
        ))}</ul>
      ))}
      {raw ? <p className="text-sm"><Link href="/founder/workspaces" className="text-zinc-400 hover:text-white">← All workspaces</Link></p> : <><div className="grid gap-4 lg:grid-cols-2"><RevenueAtRiskView data={customers && revenueAtRisk(customers, now, 5, features !== null)} /><RoomToGrowView data={customers && roomToGrow(customers, now)} /></div><HealthHistoryView data={health} /><CustomerListView list={customers && customerList(customers, parseFilter(sp.filter), parseSort(sp.sort), 200, now, features !== null, { tag, tags: notes ? tagCounts(notes) : null })} /></>}
    </div>
  );
}
