import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: { root: process.cwd() },
  productionBrowserSourceMaps: false,
  // Cloud provider SDKs are Node-only runtime dependencies. Keeping them
  // external prevents webpack from traversing their very large generated
  // clients during every route build while preserving the installed modules
  // for server-side execution.
  serverExternalPackages: [
    // One canonical native CJS main/consumer; compilation does not verify launch.
    "@axiom/verified-issuer-runtime",
    "@aws-sdk/client-acm",
    "@aws-sdk/client-backup",
    "@aws-sdk/client-cloudtrail",
    "@aws-sdk/client-cloudwatch",
    "@aws-sdk/client-cloudwatch-logs",
    "@aws-sdk/client-cost-explorer",
    "@aws-sdk/client-dynamodb",
    "@aws-sdk/client-ec2",
    "@aws-sdk/client-ecr",
    "@aws-sdk/client-ecs",
    "@aws-sdk/client-eks",
    "@aws-sdk/client-elastic-load-balancing-v2",
    "@aws-sdk/client-guardduty",
    "@aws-sdk/client-iam",
    "@aws-sdk/client-lambda",
    "@aws-sdk/client-rds",
    "@aws-sdk/client-s3",
    "@aws-sdk/client-secrets-manager",
    "@aws-sdk/client-sns",
    "@aws-sdk/client-sqs",
    "@aws-sdk/client-ssm",
    "@aws-sdk/client-sts",
    "@aws-sdk/client-wafv2",
    "@aws-sdk/s3-request-presigner",
    "@azure/arm-compute",
    "@azure/arm-containerservice",
    "@azure/arm-keyvault",
    "@azure/arm-network",
    "@azure/arm-resources",
    "@azure/arm-security",
    "@azure/arm-storage",
    "@azure/arm-subscriptions",
    "@azure/identity",
    "@azure/msal-node",
    "@google-cloud/compute",
    "@google-cloud/container",
    "@google-cloud/resource-manager",
    "@google-cloud/security-center",
    "@google-cloud/storage",
  ],
  experimental: {
    cpus: 1,
    webpackBuildWorker: true,
    webpackMemoryOptimizations: true,
    serverSourceMaps: false,
  },
  // The website build validates production web sources. Desktop sources and
  // their Tauri-only dependencies are validated by desktop/tsconfig.json.
  typescript: {
    tsconfigPath: "tsconfig.next.json",
  },
  async redirects() {
    return [
      // Canonical routing
      { source: "/operator", destination: "/operator/onboarding", permanent: true },
      // /operator/pricing replaced by the glowy /plans surface; keep the URL alive.
      { source: "/operator/pricing", destination: "/plans", permanent: true },
      { source: "/pricing", destination: "/plans", permanent: false },
      // Addresses people type after a social post. Sign-up starts in the app, so they all land on /start.
      { source: "/signup", destination: "/start", permanent: false },
      { source: "/sign-up", destination: "/start", permanent: false },
      { source: "/register", destination: "/start", permanent: false },
      { source: "/get-started", destination: "/start", permanent: false },
      { source: "/getting-started", destination: "/start", permanent: false },
      { source: "/trial", destination: "/start", permanent: false },
      { source: "/login", destination: "/auth/signin", permanent: false },
      { source: "/signin", destination: "/auth/signin", permanent: false },
      { source: "/sign-in", destination: "/auth/signin", permanent: false },
      { source: "/axiom/pricing", destination: "/plans", permanent: true },
      { source: "/request", destination: "/contact", permanent: true },
      // VisionXIXLabs internal marketing cockpit moved out of /dashboard
      // (client layer) and into /admin (internal layer).
      { source: "/dashboard/marketing", destination: "/admin/marketing", permanent: true },
      // Operator-only debug surfaces moved from /dashboard (client layer)
      // to /admin (internal layer) in the product-layer separation pass.
      { source: "/dashboard/flags",            destination: "/admin/flags",            permanent: true },
      { source: "/dashboard/self-diagnostic",  destination: "/admin/self-diagnostic",  permanent: true },
      { source: "/dashboard/cron-health",      destination: "/admin/cron-health",      permanent: true },
      { source: "/dashboard/admin-charters",   destination: "/admin/charters",         permanent: true },

      // Removed pages → homepage
      { source: "/builder", destination: "/", permanent: true },
      { source: "/builder/:path*", destination: "/", permanent: true },
      { source: "/website-builder", destination: "/", permanent: true },
      { source: "/visionxix-ai", destination: "/", permanent: true },
      { source: "/visionxix-ai/:path*", destination: "/", permanent: true },
      { source: "/visionxix-ai-assistant", destination: "/", permanent: true },
      { source: "/ai-solutions", destination: "/", permanent: true },
      { source: "/ai-solutions/:path*", destination: "/", permanent: true },
      { source: "/ai-engineering", destination: "/", permanent: true },
      { source: "/apps", destination: "/", permanent: true },
      { source: "/markets", destination: "/", permanent: true },
      { source: "/solutions-for-growing-teams", destination: "/", permanent: true },
      { source: "/cloud-studio", destination: "/", permanent: true },
      { source: "/cloud-studio/:path*", destination: "/", permanent: true },
      // /demo is the canonical sandbox + per-scenario walkthrough.
      // /platform-demo was a duplicate marketing surface; consolidated
      // into /demo so there's a single URL to share.
      { source: "/platform-demo", destination: "/demo", permanent: true },
      { source: "/products", destination: "/operator/pricing", permanent: true },
      { source: "/free-review", destination: "/", permanent: true },
      { source: "/cloud-review", destination: "/", permanent: true },
      { source: "/internal/:path*", destination: "/", permanent: true },
      { source: "/embed/:path*", destination: "/", permanent: true },
      { source: "/chatbot", destination: "/", permanent: true },
      { source: "/chatbot/:path*", destination: "/", permanent: true },
      { source: "/dashboard/bots/:path*", destination: "/", permanent: true },
    ];
  },
  images: {
    unoptimized: false,
    remotePatterns: [],
  },
  async headers() {
    return [
      {
        source: "/.well-known/apple-app-site-association",
        headers: [{ key: "Content-Type", value: "application/json" }],
      },
      {
        source: "/embed/:path*",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }],
      },
    ];
  },
};

export default function configuration(phase: string): NextConfig {
  if (process.env.AXIOM_WEBSITE_VISUAL_MODE === undefined && process.env.AXIOM_WEBSITE_CONFIG === undefined) return nextConfig;
  // Fixture-only output containment. Ordinary builds and serving configuration
  // retain the same object; malformed fixture contexts fail closed.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("./scripts/fixtures/ownedWebsiteConfig.cjs").applyOwnedWebsiteConfig(phase, nextConfig);
}
