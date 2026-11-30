import { organization, SITE_URL } from "@/lib/seo";

/** JSON for a <script> tag: escapes "<" so a value containing "</script>" can't end the tag. */
function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

export function OrganizationJsonLd() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: organization.name,
    legalName: organization.legalName,
    url: organization.url,
    logo: organization.logo,
    description: organization.description,
    foundingDate: organization.foundingDate,
    sameAs: organization.sameAs,
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: safeJsonForScript(jsonLd) }}
    />
  );
}

export function WebSiteJsonLd() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: organization.name,
    url: SITE_URL,
    description: organization.description,
    publisher: {
      "@type": "Organization",
      name: organization.name,
      logo: { "@type": "ImageObject", url: organization.logo },
    },
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: safeJsonForScript(jsonLd) }}
    />
  );
}
