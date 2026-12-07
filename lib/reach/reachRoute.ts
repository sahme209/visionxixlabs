import "server-only";
/**
 * The answer both Reach routes give (/api/desktop/reach and /api/control/reach), once the caller is known
 * to be a member of the workspace:
 * - `?approval=<id>` or `?gateway=<id>`: the full picture and the reach recorded on its decisions.
 * - the same with `&glance=1`: the approval row's one line (lib/reach/reach.ts reachGlance), read without
 *   the GitHub compare so a list of approvals stays quick. Never used as "the picture you saw".
 * - `?records=<id>,<id>`: only the reach recorded on these decided requests (up to 50), with who decided.
 */
import { readReach } from "./reachRead";
import { listReachRecords } from "./reachStore";
import { reachGlance } from "./reach";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function answerReach(organizationId: string, params: URLSearchParams): Promise<{ status: number; body: Record<string, unknown> }> {
  const records = params.get("records");
  if (records !== null) {
    const ids = records.split(",").filter((id) => ID.test(id)).slice(0, 50);
    if (ids.length === 0) return { status: 400, body: { ok: false, error: "invalid_subject" } };
    return { status: 200, body: { ok: true, data: { records: await listReachRecords(organizationId, ids) } } };
  }
  const approval = params.get("approval"); const gateway = params.get("gateway");
  const ref = approval && ID.test(approval) ? { kind: "approval" as const, id: approval } : gateway && ID.test(gateway) ? { kind: "gateway" as const, id: gateway } : null;
  if (!ref) return { status: 400, body: { ok: false, error: "invalid_subject" } };
  try {
    const glance = params.get("glance") === "1";
    const data = await readReach(organizationId, ref, new Date(), glance ? { code: false } : {});
    if (!data) return { status: 404, body: { ok: false, error: "not_found" } };
    const recorded = await listReachRecords(organizationId, [ref.id]);
    return { status: 200, body: { ok: true, data: glance ? { glance: reachGlance(data), records: recorded } : { reach: data, records: recorded } } };
  } catch {
    return { status: 503, body: { ok: false, error: "reach_unavailable" } };
  }
}
