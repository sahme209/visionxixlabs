import "server-only";

import { randomUUID } from "node:crypto";
import { DescribeImagesCommand, ECRClient } from "@aws-sdk/client-ecr";
import { AWS_REQUEST_TIMEOUTS } from "@/lib/aws/awsRequestTimeouts";
import { signDeployToken } from "@/lib/credentials/credentialSigner";
import { issuerUrl, TOKEN_TTL_SECONDS } from "@/lib/credentials/deployToken";
import {
  allowedTokenRealm, feedAudience, feedSubject, orderVersions, parseBearerChallenge, PUBLIC_REGISTRIES, tagsToResolve,
  type AcrFeedConfig, type EcrFeedConfig, type GarFeedConfig, type ImageFeedConfig, type ImageFeedKind, type ImageVersion, type PublicFeedConfig,
} from "./imageFeeds";

const TIMEOUT_MS = 10_000;
const MANIFEST_ACCEPT = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

export type FeedReadResult = { ok: true; versions: ImageVersion[] } | { ok: false; error: string };

export interface FeedReadDeps {
  fetchImpl: typeof fetch;
  sign: (claims: object) => Promise<string | null>;
  /** ECR DescribeImages with temporary credentials (newest first is not guaranteed). Injected in tests. */
  ecrDescribe: (input: { region: string; repository: string; registryId?: string; credentials: { accessKeyId: string; secretAccessKey: string; sessionToken: string } }) => Promise<ImageVersion[]>;
}

export const defaultFeedReadDeps: FeedReadDeps = {
  fetchImpl: fetch,
  sign: signDeployToken,
  ecrDescribe: async ({ region, repository, registryId, credentials }) => {
    const client = new ECRClient({ ...AWS_REQUEST_TIMEOUTS, region, credentials, maxAttempts: 1 });
    const out = await client.send(new DescribeImagesCommand({ repositoryName: repository, ...(registryId ? { registryId } : {}), filter: { tagStatus: "TAGGED" }, maxResults: 1000 }), { abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
    return (out.imageDetails ?? []).map((d) => ({ tags: d.imageTags ?? [], digest: d.imageDigest ?? "", pushedAt: d.imagePushedAt ? d.imagePushedAt.toISOString() : null }));
  },
};

interface Called { status: number | null; text: string; headers: Headers | null; timedOut: boolean }

async function call(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Called> {
  try {
    // Never follow redirects: every host here is fixed by the feed's kind.
    const res = await fetchImpl(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = init.method === "HEAD" ? "" : await res.text().catch(() => "");
    return { status: res.status, text: text.slice(0, 2_000_000), headers: res.headers, timedOut: false };
  } catch (err) {
    return { status: null, text: "", headers: null, timedOut: err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError") };
  }
}
const failure = (stage: string, r: Called) => `${stage}_${r.timedOut ? "timeout" : r.status === null ? "network_error" : `http_${r.status}`}`;
const ok2xx = (r: Called) => r.status !== null && r.status >= 200 && r.status < 300;
const json = (text: string): Record<string, unknown> | null => { try { const v = JSON.parse(text); return v && typeof v === "object" ? v as Record<string, unknown> : null; } catch { return null; } };

/** Read tags (and digests) from a registry that speaks the OCI distribution API. */
async function readV2(fetchImpl: typeof fetch, host: string, repository: string, authorization: string | null): Promise<FeedReadResult> {
  const headers: Record<string, string> = authorization ? { Authorization: authorization } : {};
  const list = await call(fetchImpl, `https://${host}/v2/${repository}/tags/list?n=1000`, { method: "GET", headers });
  if (!ok2xx(list)) return { ok: false, error: failure("registry", list) };
  const body = json(list.text);
  const tags = Array.isArray(body?.tags) ? (body!.tags as unknown[]).filter((t): t is string => typeof t === "string") : [];
  // Google registries list every digest with its tags and upload time in one answer.
  const manifest = body?.manifest && typeof body.manifest === "object" ? body.manifest as Record<string, { tag?: unknown; timeUploadedMs?: unknown }> : null;
  if (manifest) {
    const versions = Object.entries(manifest).map(([digest, m]) => ({
      digest,
      tags: Array.isArray(m?.tag) ? (m.tag as unknown[]).filter((t): t is string => typeof t === "string") : [],
      pushedAt: typeof m?.timeUploadedMs === "string" && /^\d+$/.test(m.timeUploadedMs) ? new Date(Number(m.timeUploadedMs)).toISOString() : null,
    }));
    return { ok: true, versions: orderVersions(versions) };
  }
  const resolved = await Promise.all(tagsToResolve(tags).map(async (tag) => {
    const head = await call(fetchImpl, `https://${host}/v2/${repository}/manifests/${encodeURIComponent(tag)}`, { method: "HEAD", headers: { ...headers, Accept: MANIFEST_ACCEPT } });
    const digest = ok2xx(head) ? head.headers?.get("docker-content-digest") ?? "" : "";
    return { tags: [tag], digest, pushedAt: null };
  }));
  return { ok: true, versions: orderVersions(resolved) };
}

async function readPublic(c: PublicFeedConfig, deps: FeedReadDeps): Promise<FeedReadResult> {
  const entry = PUBLIC_REGISTRIES[c.registry];
  if (!entry) return { ok: false, error: "registry_not_allowed" };
  const probe = await call(deps.fetchImpl, `https://${entry.apiHost}/v2/${c.repository}/tags/list?n=1000`, { method: "GET" });
  if (ok2xx(probe)) return readV2(deps.fetchImpl, entry.apiHost, c.repository, null);
  if (probe.status !== 401) return { ok: false, error: failure("registry", probe) };
  const challenge = parseBearerChallenge(probe.headers?.get("www-authenticate") ?? null);
  if (!challenge || !allowedTokenRealm(c.registry, challenge.realm)) return { ok: false, error: "registry_challenge_not_allowed" };
  const url = new URL(challenge.realm);
  if (challenge.service) url.searchParams.set("service", challenge.service);
  url.searchParams.set("scope", `repository:${c.repository}:pull`);
  const tok = await call(deps.fetchImpl, url.toString(), { method: "GET" });
  if (!ok2xx(tok)) return { ok: false, error: failure("registry_token", tok) };
  const t = json(tok.text);
  const token = typeof t?.token === "string" ? t.token : typeof t?.access_token === "string" ? t.access_token : "";
  if (!token) return { ok: false, error: "registry_token_unreadable" };
  return readV2(deps.fetchImpl, entry.apiHost, c.repository, `Bearer ${token}`);
}

/**
 * Read a feed's newest versions. The V19 token lives ten minutes and is used once; the cloud and
 * registry credentials it is traded for are used for this read only and never stored.
 */
export async function readImageFeed(input: { kind: ImageFeedKind; config: ImageFeedConfig; workspaceId: string; feedName: string; now: Date }, deps: FeedReadDeps = defaultFeedReadDeps): Promise<FeedReadResult> {
  const { kind, config } = input;
  if (kind === "oci_public") return readPublic(config as PublicFeedConfig, deps);

  const iat = Math.floor(input.now.getTime() / 1000);
  const claims = { iss: issuerUrl(), sub: feedSubject(input.workspaceId, input.feedName), aud: feedAudience(kind, config), iat, nbf: iat - 5, exp: iat + TOKEN_TTL_SECONDS, jti: randomUUID(), v19_org: input.workspaceId, image_feed: input.feedName };
  let token: string | null;
  try { token = await deps.sign(claims); } catch { token = null; }
  if (!token) return { ok: false, error: "issuer_not_configured" };

  if (kind === "ecr") {
    const c = config as EcrFeedConfig;
    const q = new URLSearchParams({ Action: "AssumeRoleWithWebIdentity", Version: "2011-06-15", RoleArn: c.roleArn, RoleSessionName: `v19-feed-${input.feedName}`.slice(0, 64), WebIdentityToken: token, DurationSeconds: "900" });
    const sts = await call(deps.fetchImpl, `https://sts.${c.region}.amazonaws.com/`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: q.toString() });
    if (!ok2xx(sts)) return { ok: false, error: failure("aws_sts", sts) };
    const pick = (tag: string) => sts.text.match(new RegExp(`<${tag}>([^<]+)</${tag}>`))?.[1];
    const credentials = { accessKeyId: pick("AccessKeyId") ?? "", secretAccessKey: pick("SecretAccessKey") ?? "", sessionToken: pick("SessionToken") ?? "" };
    if (!credentials.accessKeyId || !credentials.secretAccessKey || !credentials.sessionToken) return { ok: false, error: "aws_sts_unreadable" };
    try {
      const versions = await deps.ecrDescribe({ region: c.region, repository: c.repository, ...(c.registryId ? { registryId: c.registryId } : {}), credentials });
      return { ok: true, versions: orderVersions(versions) };
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata?.httpStatusCode;
      if ((err as { name?: string })?.name === "RepositoryNotFoundException") return { ok: false, error: "ecr_http_404" };
      return { ok: false, error: status ? `ecr_http_${status}` : "ecr_failed" };
    }
  }

  if (kind === "acr") {
    const c = config as AcrFeedConfig;
    const entraBody = new URLSearchParams({ client_id: c.clientId, scope: "https://containerregistry.azure.net/.default", grant_type: "client_credentials", client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer", client_assertion: token });
    const entra = await call(deps.fetchImpl, `https://login.microsoftonline.com/${c.tenantId}/oauth2/v2.0/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: entraBody.toString() });
    if (!ok2xx(entra)) return { ok: false, error: failure("azure_token", entra) };
    const aad = json(entra.text)?.access_token;
    if (typeof aad !== "string" || !aad) return { ok: false, error: "azure_token_unreadable" };
    const exchange = await call(deps.fetchImpl, `https://${c.registry}/oauth2/exchange`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "access_token", service: c.registry, tenant: c.tenantId, access_token: aad }).toString() });
    if (!ok2xx(exchange)) return { ok: false, error: failure("acr_exchange", exchange) };
    const refresh = json(exchange.text)?.refresh_token;
    if (typeof refresh !== "string" || !refresh) return { ok: false, error: "acr_exchange_unreadable" };
    const access = await call(deps.fetchImpl, `https://${c.registry}/oauth2/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", service: c.registry, scope: `repository:${c.repository}:pull`, refresh_token: refresh }).toString() });
    if (!ok2xx(access)) return { ok: false, error: failure("acr_exchange", access) };
    const registryToken = json(access.text)?.access_token;
    if (typeof registryToken !== "string" || !registryToken) return { ok: false, error: "acr_exchange_unreadable" };
    return readV2(deps.fetchImpl, c.registry, c.repository, `Bearer ${registryToken}`);
  }

  const c = config as GarFeedConfig;
  const sts = await call(deps.fetchImpl, "https://sts.googleapis.com/v1/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ grantType: "urn:ietf:params:oauth:grant-type:token-exchange", audience: c.workloadIdentityProvider, scope: "https://www.googleapis.com/auth/cloud-platform.read-only", requestedTokenType: "urn:ietf:params:oauth:token-type:access_token", subjectTokenType: "urn:ietf:params:oauth:token-type:jwt", subjectToken: token }) });
  if (!ok2xx(sts)) return { ok: false, error: failure("gcp_sts", sts) };
  let accessToken: unknown = json(sts.text)?.access_token;
  if (typeof accessToken !== "string" || !accessToken) return { ok: false, error: "gcp_sts_unreadable" };
  if (c.serviceAccount) {
    const imp = await call(deps.fetchImpl, `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(c.serviceAccount)}:generateAccessToken`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ scope: ["https://www.googleapis.com/auth/cloud-platform.read-only"], lifetime: "600s" }) });
    if (!ok2xx(imp)) return { ok: false, error: failure("gcp_impersonation", imp) };
    accessToken = json(imp.text)?.accessToken;
    if (typeof accessToken !== "string" || !accessToken) return { ok: false, error: "gcp_impersonation_unreadable" };
  }
  return readV2(deps.fetchImpl, c.registry, c.repository, `Bearer ${accessToken}`);
}
