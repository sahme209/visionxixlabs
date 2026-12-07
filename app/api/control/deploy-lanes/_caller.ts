import { currentContext } from "@/lib/auth/currentContext";
import type { LaneCaller } from "@/lib/deployLanes/laneHttp";

/** The signed-in cockpit member; owners and admins manage lanes (membership role). */
export async function laneCaller(): Promise<LaneCaller | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), canManage: c.roles.includes("owner") || c.roles.includes("admin") };
}
