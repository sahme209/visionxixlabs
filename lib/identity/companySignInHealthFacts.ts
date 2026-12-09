import "server-only";

import { X509Certificate } from "node:crypto";
import { prisma } from "@/lib/db";
import { parseIdpMetadata } from "./saml/tenantSaml";
import type { CshFacts } from "./companySignInHealth";

/** When each signing certificate in SAML metadata ends: null when the metadata can't be parsed, [] when no date could be read. */
export function samlCertEnds(metadata: string | null): Date[] | null {
  if (!metadata) return null;
  let certificates: string[];
  try { certificates = parseIdpMetadata(metadata).certificates; } catch { return null; }
  const ends: Date[] = [];
  for (const body of certificates) {
    try {
      const pem = `-----BEGIN CERTIFICATE-----\n${body.replace(/\s+/g, "").match(/.{1,64}/g)?.join("\n") ?? ""}\n-----END CERTIFICATE-----\n`;
      const end = new Date(new X509Certificate(pem).validTo);
      if (!Number.isNaN(end.getTime())) ends.push(end);
    } catch { /* a certificate whose date can't be read is left out, never judged */ }
  }
  return ends;
}

/**
 * Facts for company sign-in health (lib/identity/companySignInHealth.ts). Never throws: null when the
 * connections can't be read (the panel is then hidden, never shown as fine). The metadata is read only
 * to find certificate end dates; nothing from it is returned.
 */
export async function readCompanySignInHealthFacts(organizationId: string): Promise<CshFacts | null> {
  try {
    const rows = await prisma.tenantIdentityProvider.findMany({
      where: { organizationId, status: { not: "revoked" } },
      select: { protocol: true, status: true, createdAt: true, managedDomains: true, verifiedDomains: true, enforceSso: true, metadataDocument: true },
      take: 10,
    });
    return {
      providers: rows.map((r) => ({
        protocol: r.protocol === "saml" ? "saml" : "oidc",
        status: r.status, createdAt: r.createdAt, managedDomains: r.managedDomains, verifiedDomains: r.verifiedDomains, enforceSso: r.enforceSso,
        certEnds: r.protocol === "saml" ? samlCertEnds(r.metadataDocument) : null,
      })),
    };
  } catch {
    return null;
  }
}
