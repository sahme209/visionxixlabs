import "server-only";
/**
 * Shared variables for V19 Hosting (Hosting → Shared variables): one plain value kept once for the workspace and
 * linked to many apps. Composes hostingSharedVariables.ts (pure) with Prisma. Every change is audited by name only;
 * values are never written to the audit log. Owners and admins change them (checked by the routes).
 */
import { prisma } from "@/lib/db";
import { looksSecret } from "@/lib/hosting/hostingEnvPaste";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { PREVIEW_SCOPE, variablesOf, type AppVariables } from "@/lib/hosting/hostingOps";
import {
  MAX_SHARED_VARIABLES, overriddenIn, sharedChangeSummary, sharedLayerFor, validateSharedVariable, withShared,
  type SharedVariable, type SharedVariableError,
} from "@/lib/hosting/hostingSharedVariables";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
type Row = { id: string; key: string; value: string; scope: string; appIds: string[]; updatedAt: Date };
const toShared = (r: Row): SharedVariable => ({ id: r.id, key: r.key, value: r.value, scope: r.scope, appIds: r.appIds, updatedAt: r.updatedAt.toISOString() });

export async function readSharedVariables(organizationId: string): Promise<SharedVariable[]> {
  const rows = await prisma.hostingSharedVariable.findMany({
    where: { organizationId }, orderBy: [{ key: "asc" }, { scope: "asc" }], take: MAX_SHARED_VARIABLES,
    select: { id: true, key: true, value: true, scope: true, appIds: true, updatedAt: true },
  });
  return rows.map(toShared);
}

/** Prisma's "table does not exist": before the migration is applied there can be no shared variables at all. */
const tableMissing = (e: unknown) => Boolean(e && typeof e === "object" && (e as { code?: unknown }).code === "P2021");

/**
 * The shared variables one app gets (scope → key → value). Not best-effort: a failed read throws, so a deploy is
 * refused rather than sent without them. Only a missing table (migration not applied yet) reads as none.
 */
export async function sharedLayerForApp(organizationId: string, appId: string): Promise<AppVariables> {
  try {
    const rows = await prisma.hostingSharedVariable.findMany({
      where: { organizationId, appIds: { has: appId } }, take: MAX_SHARED_VARIABLES,
      select: { id: true, key: true, value: true, scope: true, appIds: true, updatedAt: true },
    });
    return sharedLayerFor(rows.map(toShared), appId);
  } catch (e) {
    if (tableMissing(e)) return {};
    throw e;
  }
}

/** An app's own variables with its shared variables underneath (the app's own value wins). */
export async function effectiveAppVariables(organizationId: string, appId: string, rawAppVariables: unknown): Promise<AppVariables> {
  return withShared(await sharedLayerForApp(organizationId, appId), variablesOf(rawAppVariables));
}

async function known(organizationId: string) {
  const [envs, apps] = await Promise.all([
    prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true, slug: true, tier: true }, take: 200 }),
    prisma.hostingApp.findMany({ where: { organizationId }, select: { id: true, name: true, slug: true, variables: true }, orderBy: { name: "asc" }, take: 500 }),
  ]);
  return { envs, apps };
}

function scopeNameOf(envs: Array<{ id: string; name: string }>, scope: string): string {
  if (scope === "*") return "all environments";
  if (scope === PREVIEW_SCOPE) return "all previews";
  return envs.find((e) => e.id === scope)?.name ?? "a removed environment";
}

export interface SharedVariableView {
  id: string; key: string; value: string; scope: string; scopeName: string; updatedAt: string;
  apps: Array<{ id: string; name: string; slug: string }>;
  /** Linked apps whose own variable of the same name hides this one. */
  overriddenIn: Array<{ id: string; name: string }>;
}

export async function sharedVariablesView(organizationId: string): Promise<{
  variables: SharedVariableView[];
  apps: Array<{ id: string; name: string; slug: string }>;
  environments: Array<{ id: string; name: string; tier: string }>;
}> {
  const [shared, k] = await Promise.all([readSharedVariables(organizationId), known(organizationId)]);
  const appById = new Map(k.apps.map((a) => [a.id, a]));
  const varsById = Object.fromEntries(k.apps.map((a) => [a.id, variablesOf(a.variables)]));
  return {
    variables: shared.map((v) => ({
      id: v.id, key: v.key, value: v.value, scope: v.scope, scopeName: scopeNameOf(k.envs, v.scope), updatedAt: v.updatedAt,
      apps: v.appIds.map((id) => appById.get(id)).filter((a): a is NonNullable<typeof a> => Boolean(a)).map((a) => ({ id: a.id, name: a.name, slug: a.slug })),
      overriddenIn: overriddenIn(v, varsById).map((id) => ({ id, name: appById.get(id)?.name ?? id })),
    })),
    apps: k.apps.map((a) => ({ id: a.id, name: a.name, slug: a.slug })),
    environments: k.envs.map((e) => ({ id: e.id, name: e.name, tier: e.tier })),
  };
}

export type SaveSharedError = SharedVariableError | "shared_variable_not_found" | "shared_variable_exists" | "changed_elsewhere" | "looks_like_secret";

/** "*", "preview", or an environment by id, slug or name (the terminal passes slugs). */
export function resolveScope(envs: Array<{ id: string; slug: string; name: string }>, ref: unknown): unknown {
  if (typeof ref !== "string") return ref;
  const r = ref.trim();
  if (r === "*" || r === PREVIEW_SCOPE) return r;
  const lower = r.toLowerCase();
  return envs.find((e) => e.id === r || e.slug.toLowerCase() === lower || e.name.toLowerCase() === lower)?.id ?? r;
}

async function audit(organizationId: string, userId: string | null, kind: string, subjectId: string, summary: string, detailJson: Record<string, unknown>) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "hosting_shared_variable", subjectId, summary, actorUserId: userId, detailJson }).catch(() => undefined);
}

/**
 * Add a shared variable, or change one (`id`) when nobody else saved it since `updatedAt`. Apps can be resolved by id
 * or slug (the terminal passes slugs). Audited by name, scope and linked apps; never the value.
 */
export async function saveSharedVariable(
  organizationId: string,
  actor: { userId: string; apiKeyId?: string },
  raw: Record<string, unknown>,
): Promise<{ ok: true; variable: SharedVariableView; created: boolean; message: string } | { ok: false; error: SaveSharedError }> {
  const k = await known(organizationId);
  const appIds = Array.isArray(raw.appIds) ? raw.appIds.map((ref) => k.apps.find((a) => a.id === ref || a.slug === ref)?.id ?? ref) : raw.appIds;
  const v = validateSharedVariable({ ...raw, appIds, scope: raw.scope === undefined ? "*" : resolveScope(k.envs, raw.scope) }, { environmentIds: k.envs.map((e) => e.id), appIds: k.apps.map((a) => a.id) });
  if (!v.ok) return v;
  // Shared variables are plain text everyone in the workspace can read; credentials belong in V19 Secrets.
  if (raw.plain !== true && looksSecret(v.value.key, v.value.value)) return { ok: false, error: "looks_like_secret" };
  let id = typeof raw.id === "string" && ID_RE.test(raw.id) ? raw.id : null;
  // From the terminal: adding the same name and scope again replaces it.
  if (!id && raw.replace === true) id = (await prisma.hostingSharedVariable.findFirst({ where: { organizationId, key: v.value.key, scope: v.value.scope }, select: { id: true } }))?.id ?? null;
  const scopeName = scopeNameOf(k.envs, v.value.scope);
  let row: Row;
  let previous: string[] | null = null;
  try {
    if (id) {
      const before = await prisma.hostingSharedVariable.findFirst({ where: { id, organizationId }, select: { appIds: true, updatedAt: true } });
      if (!before) return { ok: false, error: "shared_variable_not_found" };
      const seen = typeof raw.updatedAt === "string" ? new Date(raw.updatedAt) : null;
      if (seen && before.updatedAt.getTime() !== seen.getTime()) return { ok: false, error: "changed_elsewhere" };
      const moved = await prisma.hostingSharedVariable.updateMany({ where: { id, organizationId, updatedAt: before.updatedAt }, data: { key: v.value.key, value: v.value.value, scope: v.value.scope, appIds: v.value.appIds } });
      if (moved.count !== 1) return { ok: false, error: "changed_elsewhere" };
      previous = before.appIds;
      row = (await prisma.hostingSharedVariable.findFirst({ where: { id, organizationId }, select: { id: true, key: true, value: true, scope: true, appIds: true, updatedAt: true } }))!;
    } else {
      if (await prisma.hostingSharedVariable.count({ where: { organizationId } }) >= MAX_SHARED_VARIABLES) return { ok: false, error: "too_many_shared_variables" };
      row = await prisma.hostingSharedVariable.create({
        data: { organizationId, key: v.value.key, value: v.value.value, scope: v.value.scope, appIds: v.value.appIds, createdByUserId: actor.userId },
        select: { id: true, key: true, value: true, scope: true, appIds: true, updatedAt: true },
      });
    }
  } catch (e) {
    if (e && typeof e === "object" && (e as { code?: unknown }).code === "P2002") return { ok: false, error: "shared_variable_exists" };
    throw e;
  }
  const message = sharedChangeSummary("saved", v.value, scopeName, previous);
  await audit(organizationId, actor.userId, id ? "hosting.shared_variable_updated" : "hosting.shared_variable_added", row.id, message,
    { key: v.value.key, scope: v.value.scope, appIds: v.value.appIds, ...(actor.apiKeyId ? { apiKeyId: actor.apiKeyId } : {}) });
  const appById = new Map(k.apps.map((a) => [a.id, a]));
  const varsById = Object.fromEntries(k.apps.map((a) => [a.id, variablesOf(a.variables)]));
  const shared = toShared(row);
  return { ok: true, created: !id, message, variable: {
    id: row.id, key: row.key, value: row.value, scope: row.scope, scopeName, updatedAt: shared.updatedAt,
    apps: row.appIds.map((a) => appById.get(a)).filter((a): a is NonNullable<typeof a> => Boolean(a)).map((a) => ({ id: a.id, name: a.name, slug: a.slug })),
    overriddenIn: overriddenIn(shared, varsById).map((a) => ({ id: a, name: appById.get(a)?.name ?? a })),
  } };
}

/** Remove a shared variable (by id, or by key and scope from the terminal). Linked apps lose it on their next deploy. */
export async function removeSharedVariable(
  organizationId: string,
  actor: { userId: string; apiKeyId?: string },
  ref: { id: string } | { key: string; scope: string },
): Promise<{ ok: true; message: string } | { ok: false; error: "shared_variable_not_found" }> {
  const envs = await prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true, slug: true }, take: 200 });
  const where = "id" in ref
    ? (ID_RE.test(ref.id) ? { id: ref.id, organizationId } : null)
    : { organizationId, key: ref.key, scope: String(resolveScope(envs, ref.scope)) };
  if (!where) return { ok: false, error: "shared_variable_not_found" };
  const row = await prisma.hostingSharedVariable.findFirst({ where, select: { id: true, key: true, scope: true, appIds: true } });
  if (!row) return { ok: false, error: "shared_variable_not_found" };
  const gone = await prisma.hostingSharedVariable.deleteMany({ where: { id: row.id, organizationId } });
  if (gone.count !== 1) return { ok: false, error: "shared_variable_not_found" };
  const message = sharedChangeSummary("removed", row, scopeNameOf(envs, row.scope), null);
  await audit(organizationId, actor.userId, "hosting.shared_variable_removed", row.id, message, { key: row.key, scope: row.scope, appIds: row.appIds, ...(actor.apiKeyId ? { apiKeyId: actor.apiKeyId } : {}) });
  return { ok: true, message };
}
