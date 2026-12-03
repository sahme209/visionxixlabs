import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { platformDeployWorkflow, type PlatformTarget, type PlatformTemplateInput } from "@/lib/releaseops/platformDeployTemplates";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/**
 * GET /api/control/templates/platform?target=&name=&…
 * Downloads a generated deploy workflow (Helm, Kustomize, Kubernetes Service and Ingress, Azure Web Apps, Azure Container Apps, AWS Auto
 * Scaling group, AWS SAM, Serverless Framework, AWS CloudFormation, S3, Terraform, GitOps repository, Cloud Foundry, Google Cloud Functions, Google managed instance group, SSH) for the team's own
 * repository. Members only. Generating text changes nothing; the workflow runs only when V19 dispatches it
 * after its gates pass.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const q = request.nextUrl.searchParams;
  const num = (k: string) => { const v = q.get(k); return v === null || v === "" ? undefined : Number(v); };
  const text = (k: string) => q.get(k) || undefined;
  const r = platformDeployWorkflow({
    target: (q.get("target") ?? "") as PlatformTarget, name: text("name"), namespace: text("namespace"), region: text("region"), resourceGroup: text("resourceGroup"), path: text("path"),
    imageName: text("imageName"), valuesKey: text("valuesKey"), runtime: text("runtime"), gitopsRepo: text("gitopsRepo"), gitopsBranch: text("gitopsBranch"), cfOrg: text("cfOrg"), cfSpace: text("cfSpace"), selector: text("selector"), ingressClass: text("ingressClass"), tlsSecret: text("tlsSecret"), cloud: text("cloud") as PlatformTemplateInput["cloud"], host: text("host"), user: text("user"), appDir: text("appDir"), service: text("service"),
    port: num("port"), healthPath: text("healthPath"), canaryPercent: num("canaryPercent"), observeMinutes: num("observeMinutes"),
  });
  if (!r.ok) return NextResponse.json({ ok: false, error: "template_input_invalid", detail: r.error }, { status: 400, headers: noStore });
  return new NextResponse(r.yaml, { status: 200, headers: { ...noStore, "Content-Type": "text/yaml; charset=utf-8", "Content-Disposition": `attachment; filename="${r.filename}"` } });
}
