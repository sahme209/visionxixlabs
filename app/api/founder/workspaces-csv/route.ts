import { NextResponse, type NextRequest } from "next/server";
import { founderContext } from "@/lib/founder/founderAccess";
import { readCustomers } from "@/lib/founder/founderWorkspace";
import { customerList, customerListCsv, parseFilter, parseSort, withStoppedFeatures, withTags } from "@/lib/founder/customerList";
import { readAccountTags } from "@/lib/founder/founderAccountTags";
import { normalizeTag } from "@/lib/founder/accountNotes";
import { readFeaturesByWorkspace } from "@/lib/founder/founderFeatureAdoption";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/** GET: the workspace list as CSV, with the same filter and sort as the page. Founder only; anyone else gets 404. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  if (!await founderContext()) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers: noStore });
  const [rows, features, notes] = await Promise.all([readCustomers(), readFeaturesByWorkspace().catch(() => null), readAccountTags()]);
  const withFeatures = rows && features ? withStoppedFeatures(rows, features) : rows;
  const all = withFeatures && notes ? withTags(withFeatures, notes.accounts) : withFeatures;
  if (!all) return NextResponse.json({ ok: false, error: "workspaces_unavailable" }, { status: 503, headers: noStore });
  const filter = parseFilter(req.nextUrl.searchParams.get("filter")), sort = parseSort(req.nextUrl.searchParams.get("sort"));
  const rawTag = req.nextUrl.searchParams.get("tag"), tag = rawTag ? normalizeTag(rawTag) : null;
  // Without the notes a tag list would be wrongly empty, so it refuses instead.
  if (rawTag && (!tag || !notes)) return NextResponse.json({ ok: false, error: tag ? "tags_unavailable" : "tag_invalid" }, { status: tag ? 503 : 400, headers: noStore });
  const now = new Date();
  // Without feature use the "stopped a feature" list would be wrongly empty, so it refuses instead.
  if (filter === "feature_stopped" && !features) return NextResponse.json({ ok: false, error: "features_unavailable" }, { status: 503, headers: noStore });
  const list = customerList(all, filter, sort, 10_000, now, features !== null, { tag });
  const day = now.toISOString().slice(0, 10);
  return new NextResponse(customerListCsv(list), {
    headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="v19-workspaces-${filter.replaceAll("_", "-")}${tag ? `-${tag}` : ""}-${day}.csv"` },
  });
}
