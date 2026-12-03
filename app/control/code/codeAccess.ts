import "server-only";

import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";

/** Who is looking at a V19 Code page, and what they may do. Redirects when signed out. */
export async function codePageContext(callbackUrl: string) {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId || !context.userId || context.roles.length === 0) redirect(`/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  return {
    organizationId: String(context.organizationId),
    userId: String(context.userId),
    /** Used only to recognise the viewer's own pull requests (commit author email) for action-first ordering. */
    email: context.email ?? null,
    canMerge: context.roles.some((role) => hasPermission(role as OrgRole, "actions:apply")),
    canManage: context.roles.some((role) => role === "owner" || role === "admin"),
  };
}

export const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/;
