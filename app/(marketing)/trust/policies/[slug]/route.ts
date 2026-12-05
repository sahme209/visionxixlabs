import { SECURITY_POLICIES, securityPolicyBySlug } from "@/lib/trust/trustCenter";
import { securityPolicyText as policyText } from "@/lib/trust/reviewPack";

// The adopted policies only change with a new version, so each file is built once from
// docs/security-policies and served as a static download.
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams(): Array<{ slug: string }> {
  return [...SECURITY_POLICIES.map((p) => ({ slug: p.slug })), { slug: "all" }];
}

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await params;
  const policy = securityPolicyBySlug(slug);
  if (!policy && slug !== "all") return new Response("Not found", { status: 404 });
  const text = policy ? policyText(policy) : SECURITY_POLICIES.map(policyText).join("\n---\n\n");
  const filename = policy ? `vision-xix-labs-${policy.id}-${policy.file}` : "vision-xix-labs-security-policies-v1.md";
  return new Response(text, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
