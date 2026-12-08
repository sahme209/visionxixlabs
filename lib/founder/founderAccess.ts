/**
 * Founder gate for the private operations console. Deny by default: only an owner (ADMIN_EMAILS)
 * who came through the private back office entrance and passed the passkey step-up gets a context
 * (lib/backOffice/backOfficeGate.server.ts). Every founder API calls this on every request.
 */
import "server-only";
import { backOfficeAccess } from "@/lib/backOffice/backOfficeGate.server";

export async function founderContext(surface = "founder"): Promise<{ email: string } | null> {
  const access = await backOfficeAccess(surface);
  return access.ok ? { email: access.email } : null;
}
