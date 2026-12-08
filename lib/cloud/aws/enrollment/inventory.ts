import "server-only";
import type { EnrollmentRepo, EnrollmentPrincipal } from "./service";
import { readEnrollmentInventory } from "./stsValidation";
import { withTenantAwsConnection } from "./scopedConnection";

export async function readTenantAwsInventory(repo: EnrollmentRepo, principal: EnrollmentPrincipal, accountId: string, dependencies: { now?: () => Date; open?: (cipher: string, context: string) => string | Promise<string>; read?: typeof readEnrollmentInventory } = {}) {
  return withTenantAwsConnection(repo, principal, accountId, input => (dependencies.read ?? readEnrollmentInventory)(input), dependencies);
}
