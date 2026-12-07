import type { Metadata } from "next";
import { SITE_URL, defaultOgImage, defaultOgImageAlt } from "@/lib/seo";
import { documentRequestMessage, trustDocument } from "@/lib/trust/documentLibrary";
import { ContactClient } from "./ContactClient";

export const metadata: Metadata = {
  title: "V19 support",
  description: "Get help with V19 downloads, accounts, supported integrations, security, or an existing installation.",
  alternates: { canonical: `${SITE_URL}/contact` },
  openGraph: {
    title: "V19 support",
    description: "Get help after the self-service documentation or in-product recovery path leaves you blocked.",
    url: `${SITE_URL}/contact`,
    images: [{ url: defaultOgImage, width: 1200, height: 630, alt: defaultOgImageAlt }],
  },
};

export default async function ContactPage({ searchParams }: { searchParams: Promise<{ topic?: string; intent?: string; document?: string }> }) {
  const { topic, intent: legacyIntent, document } = await searchParams;
  // security.txt and older links use ?intent=security; both open the Security topic.
  const security = topic === "security" || legacyIntent === "security";
  const intent = topic === "axiom-production-access" ? "production-access"
    : security ? "security"
    : topic === "ask-axiom" ? "ask-axiom" : undefined;
  // Only a document from the fixed Trust Center library can prefill the message.
  const doc = security ? trustDocument(document) : undefined;
  return <ContactClient intent={intent} initialMessage={doc && doc.access === "on_request" ? documentRequestMessage(doc) : undefined} />;
}
