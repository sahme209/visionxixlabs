/**
 * SCIM provisioning health — pure, no I/O.
 *
 * A directory that silently stops talking to V19 is a security problem, not a convenience one:
 * people who leave keep their access. This turns the workspace's SCIM keys and provisioned
 * people into one plain-language verdict an owner can act on.
 */

export interface ScimKeyFacts { name: string; scopes: unknown; expiresAt: Date | null; revokedAt: Date | null; lastUsedAt: Date | null }

export interface ProvisioningHealthInput {
  keys: ScimKeyFacts[];
  activePeople: number;
  deprovisionedPeople: number;
  lastChangeAt: Date | null;
  now: Date;
}

export type ProvisioningLevel = "off" | "ok" | "attention";

export interface ProvisioningHealth {
  level: ProvisioningLevel;
  headline: string;
  notes: string[];
  lastContactAt: Date | null;
}

const DAY = 24 * 60 * 60 * 1000;
export const EXPIRY_WARNING_DAYS = 14;
export const QUIET_DAYS = 7;

const day = (d: Date) => d.toISOString().slice(0, 10);

function hasScimScope(scopes: unknown): boolean {
  return Array.isArray(scopes) && scopes.includes("scim:provision");
}

export function provisioningHealth(input: ProvisioningHealthInput): ProvisioningHealth {
  const { now } = input;
  const scimKeys = input.keys.filter((k) => hasScimScope(k.scopes));
  const usable = scimKeys.filter((k) => !k.revokedAt && (!k.expiresAt || k.expiresAt.getTime() > now.getTime()));
  const known = input.activePeople + input.deprovisionedPeople;
  const lastContactAt = usable.reduce<Date | null>((m, k) => (k.lastUsedAt && (!m || k.lastUsedAt > m) ? k.lastUsedAt : m), null);
  const notes: string[] = [];

  if (usable.length === 0) {
    if (known === 0 && scimKeys.length === 0) {
      return { level: "off", headline: "Not set up", notes: ["Make an API key with the scim:provision scope and paste it into Okta, Entra ID or another SCIM 2.0 directory."], lastContactAt: null };
    }
    return {
      level: "attention",
      headline: "No working SCIM key",
      notes: [
        scimKeys.length ? "Every SCIM key is revoked or expired, so your identity provider can no longer add or remove people." : "People were provisioned, but no SCIM key exists any more.",
        "Until a new key is in place, someone who leaves keeps access here until an admin removes them by hand.",
      ],
      lastContactAt,
    };
  }

  // The key that lasts longest decides when provisioning stops; a key with no expiry never does.
  const longest = usable.reduce((a, b) => (!a.expiresAt ? a : !b.expiresAt ? b : a.expiresAt > b.expiresAt ? a : b));
  let level: ProvisioningLevel = "ok";
  if (longest.expiresAt && longest.expiresAt.getTime() - now.getTime() <= EXPIRY_WARNING_DAYS * DAY) {
    level = "attention";
    notes.push(`The SCIM key "${longest.name}" expires on ${day(longest.expiresAt)}. Make a new key and paste it into your identity provider before then, or people who leave keep their access.`);
  }

  if (!lastContactAt) {
    level = "attention";
    notes.push("Your identity provider has not connected with the SCIM key yet. Check the token and the tenant URL in its provisioning settings.");
  } else if (now.getTime() - lastContactAt.getTime() > QUIET_DAYS * DAY) {
    notes.push(`Your identity provider last connected on ${day(lastContactAt)}. That is normal when nobody joined or left; if someone did, check its provisioning log.`);
  }

  if (input.lastChangeAt) notes.push(`Last change received ${day(input.lastChangeAt)}.`);

  return {
    level,
    headline: level === "ok" ? "Connected" : "Needs attention",
    notes,
    lastContactAt,
  };
}

export const SCIM_AUDIT_LABELS: Record<string, string> = {
  "identity.scim_provision": "Added",
  "identity.scim_update": "Updated",
  "identity.scim_deprovision": "Removed, access cut off",
  "identity.scim_reactivate": "Reactivated (admin re-admits)",
  "identity.scim_group_provision": "Group added",
  "identity.scim_group_update": "Group changed",
  "identity.scim_group_delete": "Group removed",
  "identity.scim_group_roles_applied": "Group roles applied",
};
