import { RIVAL_COMPARISONS } from "@/lib/marketing/rivalComparisons";
import { REGULATION_PAGES } from "@/lib/marketing/regulationPages";
import { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

/** Documentation pages that render directly (redirect stubs excluded). */
const DOC_PAGES = [
  "agent-goals",
  "flags",
  "on-call",
  "preview-window",
  "secrets",
  "agent-gateway",
  "api-keys",
  "approval-workflow",
  "ask-v19",
  "audit-logs",
  "aws-setup",
  "azure-setup",
  "batch-providers",
  "break-glass",
  "desktop-install",
  "enterprise-deployment",
  "execution-plans",
  "faq",
  "gcp-setup",
  "getting-started",
  "glossary",
  "governance-approvals",
  "integration-setup",
  "mcp-tools",
  "members",
  "oauth-setup",
  "offline-ai",
  "permissions-model",
  "plugin-manifest",
  "plugins",
  "quickstart-checklist",
  "releaseops",
  "rollback",
  "security-model",
  "settings",
  "source-modes",
  "sso-setup",
  "surfaces",
  "troubleshooting",
  "trust-tools",
  "usage-billing",
  "webhooks",
  "workspaces",
  "whats-new",
  "trust-center",
  "status-notifications",
  "runners",
  "changes",
  "pull-requests",
  "v19-code",
  "hosting",
  "change-requests",
  "watch",
  "v19-batch",
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  // Only pages that answer 200 directly. Redirecting paths (/axiom, /faq, /services, ...) are left
  // out so crawlers index the destination instead.
  const page = (path: string, changeFrequency: "weekly" | "monthly" | "yearly", priority: number) =>
    ({ url: `${SITE_URL}${path}`, lastModified: new Date(), changeFrequency, priority });
  const staticRoutes: MetadataRoute.Sitemap = [
    page("", "weekly", 1),
    page("/product", "weekly", 0.95),
    page("/download", "weekly", 0.95),
    page("/plans", "monthly", 0.9),
    page("/switch", "monthly", 0.85),
    page("/why", "monthly", 0.85),
    page("/change-safety", "monthly", 0.85),
    page("/change-safety/crosswalk", "monthly", 0.8),
    ...REGULATION_PAGES.map((r) => page(`/change-safety/${r.slug}`, "monthly", 0.8)),
    ...REGULATION_PAGES.map((r) => page(`/change-safety/${r.slug}/brief`, "monthly", 0.5)),
    page("/personal", "monthly", 0.75),
    page("/start", "monthly", 0.9),
    page("/check", "monthly", 0.9),
    page("/proof", "weekly", 0.8),
    page("/integrations", "monthly", 0.85),
    page("/compare", "monthly", 0.8),
    ...RIVAL_COMPARISONS.map((c) => page(`/compare/${c.slug}`, "monthly", 0.8)),
    page("/demo", "monthly", 0.8),
    page("/demo/sandbox", "monthly", 0.7),
    page("/demo/first-deploy", "monthly", 0.7),
    page("/docs", "weekly", 0.8),
    page("/contact", "monthly", 0.8),
    page("/trust", "monthly", 0.7),
    page("/trust/dpa", "monthly", 0.5),
    page("/trust/summary", "monthly", 0.5),
    page("/trust/leaving", "monthly", 0.5),
    page("/trust/data", "monthly", 0.5),
    page("/trust/responsibility", "monthly", 0.5),
    page("/trust/questionnaire-assistant", "monthly", 0.5),
    page("/trust/changes", "monthly", 0.5),
    page("/enterprise-readiness", "monthly", 0.7),
    page("/resources", "monthly", 0.6),
    page("/changelog", "weekly", 0.6),
    page("/status", "weekly", 0.5),
    page("/accessibility", "monthly", 0.3),
    page("/security", "yearly", 0.5),
    page("/privacy", "yearly", 0.3),
    page("/terms", "yearly", 0.3),
  ];

  const docRoutes: MetadataRoute.Sitemap = DOC_PAGES.map((slug) => page(`/docs/${slug}`, "monthly", 0.6));


  return [...staticRoutes, ...docRoutes];
}
