/**
 * POST /api/v1/kubernetes/rendered — CI sends a rendered Helm chart or Kustomize build for one commit.
 *
 * Body: {repository: "owner/name", commit: <full SHA>, source: <folder that was rendered>, renderer: "helm" |
 * "kustomize", manifests: <YAML stream, up to 2 MB>}. Every Secret value is replaced by a SHA-256 fingerprint
 * before anything is stored. The Kubernetes change review and live drift then read the rendered objects for
 * template files under that folder instead of calling them "not checked".
 * Authorization: Bearer <V19 key with change:observe>. Answers {ok, id, objects, digest, sealedSecretValues, replaced}.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { parseRenderUpload, KUBE_RENDER_MAX_BYTES } from "@/lib/kubeReview/kubeRender";
import { saveRender } from "@/lib/kubeReview/kubeRenderStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const auth = await changeApiAuth(req, "change:observe", "POST /api/v1/kubernetes/rendered");
  if (auth instanceof NextResponse) return auth;
  const body = await readJson(req, KUBE_RENDER_MAX_BYTES + 64 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = parseRenderUpload(body.value);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400, headers: noStore });
  try {
    const saved = await saveRender({ organizationId: auth.organizationId, apiKeyId: auth.apiKeyId }, parsed.value);
    const v = parsed.value;
    return NextResponse.json({ ok: true, id: saved.id, objects: v.objects, digest: v.digest, sealedSecretValues: v.sealedSecretValues, replaced: saved.replaced }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "render_not_saved" }, { status: 503, headers: noStore });
  }
}
