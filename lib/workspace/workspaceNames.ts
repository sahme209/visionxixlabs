import "server-only";
import { prisma } from "@/lib/db";

export const WORKSPACE_NAME_MAX = 80;

/** Trimmed, single-spaced, 2–80 characters, no control characters; null when invalid. */
export function normalizeWorkspaceName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > WORKSPACE_NAME_MAX) return null;
  if (/[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

/** Names for these workspaces; missing ones are simply absent. Never throws. */
export async function readWorkspaceNames(organizationIds: readonly string[]): Promise<Map<string, string>> {
  if (!organizationIds.length) return new Map();
  try {
    const rows = await prisma.workspaceProfile.findMany({ where: { organizationId: { in: [...new Set(organizationIds)] } }, select: { organizationId: true, name: true } });
    return new Map(rows.map((r) => [r.organizationId, r.name]));
  } catch {
    return new Map();
  }
}

/** The label for a workspace: its name, else "Personal workspace" or a short fallback. */
export function workspaceDisplayLabel(organizationId: string, names: Map<string, string>, personalId?: string): string {
  return names.get(organizationId) ?? (organizationId === personalId ? "Personal workspace" : `Shared workspace · ${organizationId.slice(-8)}`);
}
