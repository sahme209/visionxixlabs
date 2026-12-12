import "server-only";
/**
 * The answer both Reach routes give (/api/desktop/reach and /api/control/reach), once the caller is known
 * to be a member of the workspace:
 * - `?approval=<id>`, `?gateway=<id>` or `?run=<id>` (a release paused for a person): the full picture and the reach recorded on its decisions.
 * - the same with `&glance=1`: the approval row's one line (lib/reach/reach.ts reachGlance), read without
 *   the GitHub compare so a list of approvals stays quick. Never used as "the picture you saw".
 * - `?records=<id>,<id>`: only the reach recorded on these decided requests (up to 50), with who decided.
 * - `?glances=<id>,<id>`: the one-line glance for up to 20 waiting approvals at once, so the queue can put
 *   the riskiest first without one request per row. An approval that can't be read is left out.
 */
import { readReach } from "./reachRead";
import { listReachRecords } from "./reachStore";
import { reachGlance } from "./reach";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export type GlanceEntry = { glance: ReturnType<typeof reachGlance>; records: Awaited<ReturnType<typeof listReachRecords>> };

/** Glances for up to 20 waiting approvals, read five at a time without the GitHub compare. */
export async function readGlances(organizationId: string, approvalIds: readonly string[], now = new Date()): Promise<Record<string, GlanceEntry>> {
  const ids = [...new Set(approvalIds.filter((id) => ID.test(id)))].slice(0, 20);
  const out: Record<string, GlanceEntry> = {};
  const records = await listReachRecords(organizationId, ids).catch(() => []);
  for (let i = 0; i < ids.length; i += 5) {
    await Promise.all(ids.slice(i, i + 5).map(async (id) => {
      const data = await readReach(organizationId, { kind: "approval", id }, now, { code: false }).catch(() => null);
      if (data) out[id] = { glance: reachGlance(data), records: records.filter((r) => r.subjectId === id) };
    }));
  }
  return out;
}

export async function answerReach(organizationId: string, params: URLSearchParams): Promise<{ status: number; body: Record<string, unknown> }> {
  const records = params.get("records");
  if (records !== null) {
    const ids = records.split(",").filter((id) => ID.test(id)).slice(0, 50);
    if (ids.length === 0) return { status: 400, body: { ok: false, error: "invalid_subject" } };
    return { status: 200, body: { ok: true, data: { records: await listReachRecords(organizationId, ids) } } };
  }
  const glances = params.get("glances");
  if (glances !== null) {
    const ids = glances.split(",").filter((id) => ID.test(id));
    if (ids.length === 0) return { status: 400, body: { ok: false, error: "invalid_subject" } };
    try { return { status: 200, body: { ok: true, data: { glances: await readGlances(organizationId, ids) } } }; }
    catch { return { status: 503, body: { ok: false, error: "reach_unavailable" } }; }
  }
  const approval = params.get("approval"); const gateway = params.get("gateway"); const run = params.get("run");
  const ref = approval && ID.test(approval) ? { kind: "approval" as const, id: approval } : gateway && ID.test(gateway) ? { kind: "gateway" as const, id: gateway } : run && ID.test(run) ? { kind: "release_run" as const, id: run } : null;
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
