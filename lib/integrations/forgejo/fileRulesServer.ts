import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { listCommitRules } from "./commitRulesServer";
import { fileRulesFromTags, parseFileRuleInput, sameFileRules, withFileRuleTags, type FileRuleInputError, type FileRuleSettings } from "./fileRules";

/**
 * Owners and admins set the file rules for V19 Code pull requests per
 * environment (tags `merge:path-block:<pattern>`, `merge:ext-block:<ext>`,
 * `merge:max-file-kb:<n>`). Audited `forgejo.file_rules_changed` with the old
 * and new settings.
 */

export interface FileRulesRow {
  environmentId: string;
  environment: string;
  settings: FileRuleSettings;
  branches: string[];
}

export async function listFileRules(organizationId: string): Promise<FileRulesRow[]> {
  const rows = await listCommitRules(organizationId);
  if (rows.length === 0) return [];
  const envs = await prisma.environment.findMany({ where: { organizationId, id: { in: rows.map((row) => row.environmentId) } }, select: { id: true, tags: true }, take: 200 });
  return rows.map((row) => ({
    environmentId: row.environmentId,
    environment: row.environment,
    settings: fileRulesFromTags(envs.find((env) => env.id === row.environmentId)?.tags ?? []),
    branches: row.branches,
  }));
}

export async function setFileRules(
  ctx: { organizationId: string; userId: string },
  environmentId: string,
  input: { paths?: unknown; extensions?: unknown; maxFileKb?: unknown },
): Promise<{ ok: true; changed: boolean } | { ok: false; error: "not_found" | FileRuleInputError }> {
  const parsed = parseFileRuleInput(input);
  if (!parsed.ok) return parsed;
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  const before = fileRulesFromTags(env.tags);
  if (sameFileRules(before, parsed.settings)) return { ok: true, changed: false };
  await prisma.environment.update({ where: { id: env.id }, data: { tags: withFileRuleTags(env.tags, parsed.settings) } });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId,
      kind: "forgejo.file_rules_changed",
      subjectKind: "environment",
      subjectId: env.id,
      outcome: "ok",
      summary: `Changed the file rules for V19 Code pull requests deploying to ${env.name}`,
      actorUserId: ctx.userId,
      detailJson: { environment: env.name, before, after: parsed.settings },
    });
  } catch { /* best-effort */ }
  return { ok: true, changed: true };
}
