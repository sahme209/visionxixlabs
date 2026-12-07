import type { Metadata } from "next";
import { SITE_URL } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How Vision XIX Labs collects, uses and protects personal information in V19 and on our website.",
  robots: { index: true, follow: true },
  alternates: { canonical: `${SITE_URL}/privacy` },
};

export default function PrivacyLayout({
  children,
}: { children: React.ReactNode }) {
  return children;
}
