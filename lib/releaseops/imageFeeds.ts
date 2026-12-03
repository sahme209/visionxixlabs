/**
 * Image feeds: read-only views of a container registry repository (Octopus "feeds"), so people can see
 * which image versions exist, which commit CI built each one from, and where each one is deployed.
 *
 * V19 stores no registry password. Private registries are read with a fresh, ten-minute V19 identity
 * that the customer's cloud trusts (the same federation as object-storage audit streams):
 *   - ecr:  AWS STS AssumeRoleWithWebIdentity, then ECR DescribeImages.
 *   - acr:  Microsoft Entra workload identity, then the registry's own token exchange.
 *   - gar:  Google STS (and optional service-account impersonation), for Artifact Registry and gcr.io.
 * Public images on a fixed list of public registries (Docker Hub, GHCR, Quay, ECR Public, MCR, GitLab)
 * use the registry's anonymous pull token. Only those fixed hosts are ever contacted, so a feed can't be
 * pointed at an internal address.
 *
 * This file is pure: validation, naming, ordering and the build/deploy annotations.
 */

export const IMAGE_FEED_KINDS = ["ecr", "acr", "gar", "oci_public"] as const;
export type ImageFeedKind = (typeof IMAGE_FEED_KINDS)[number];
export const MAX_IMAGE_FEEDS = 30;
export const VERSIONS_SHOWN = 20;

export interface EcrFeedConfig { region: string; roleArn: string; repository: string; registryId?: string }
export interface AcrFeedConfig { registry: string; repository: string; tenantId: string; clientId: string }
export interface GarFeedConfig { registry: string; repository: string; workloadIdentityProvider: string; serviceAccount?: string }
export interface PublicFeedConfig { registry: string; repository: string }
export type ImageFeedConfig = EcrFeedConfig | AcrFeedConfig | GarFeedConfig | PublicFeedConfig;

/** Public registries V19 will read anonymously, and the API host each one serves the registry API on. */
export const PUBLIC_REGISTRIES: Record<string, { apiHost: string; tokenHosts: readonly string[] }> = {
  "docker.io": { apiHost: "registry-1.docker.io", tokenHosts: ["auth.docker.io"] },
  "ghcr.io": { apiHost: "ghcr.io", tokenHosts: ["ghcr.io"] },
  "quay.io": { apiHost: "quay.io", tokenHosts: ["quay.io"] },
  "public.ecr.aws": { apiHost: "public.ecr.aws", tokenHosts: ["public.ecr.aws"] },
  "mcr.microsoft.com": { apiHost: "mcr.microsoft.com", tokenHosts: ["mcr.microsoft.com"] },
  "registry.gitlab.com": { apiHost: "registry.gitlab.com", tokenHosts: ["gitlab.com"] },
};

const NAME = /^[a-z0-9][a-z0-9-]{0,47}$/;
const AWS_REGION = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
const ROLE_ARN = /^arn:aws(-us-gov)?:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/;
const ACCOUNT = /^\d{12}$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACR_HOST = /^[a-z0-9]{5,50}\.azurecr\.io$/;
const GAR_HOST = /^([a-z]+-[a-z]+\d?|[a-z]+)-docker\.pkg\.dev$|^((us|eu|asia)\.)?gcr\.io$/;
const GCP_PROVIDER = /^\/\/iam\.googleapis\.com\/projects\/\d{1,20}\/locations\/global\/workloadIdentityPools\/[a-z0-9-]{4,32}\/providers\/[a-z0-9-]{4,32}$/;
const GCP_SA = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z0-9-]{4,30}\.iam\.gserviceaccount\.com$/;
/** OCI distribution repository name: lowercase path components separated by / */
const REPOSITORY = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*){0,6}$/;

export type FeedConfigResult = { ok: true; config: ImageFeedConfig; image: string } | { ok: false; detail: string };

export function isImageFeedKind(v: string): v is ImageFeedKind {
  return (IMAGE_FEED_KINDS as readonly string[]).includes(v);
}

export function isValidFeedName(name: string): boolean {
  return NAME.test(name);
}

/** Validate a feed's settings. Fields are closed per kind; returns the full image name it reads. */
export function validateImageFeed(kind: ImageFeedKind, input: Record<string, string | undefined>): FeedConfigResult {
  const allowed: Record<ImageFeedKind, string[]> = {
    ecr: ["region", "roleArn", "repository", "registryId"],
    acr: ["registry", "repository", "tenantId", "clientId"],
    gar: ["registry", "repository", "workloadIdentityProvider", "serviceAccount"],
    oci_public: ["registry", "repository"],
  };
  const extra = Object.keys(input).find((k) => input[k] !== undefined && input[k] !== "" && !allowed[kind].includes(k));
  if (extra) return { ok: false, detail: `${extra} is not used by this kind of feed` };
  const str = (k: string) => { const v = input[k]?.trim(); return v ? v : undefined; };
  const repository = str("repository");
  if (!repository || repository.length > 255 || !REPOSITORY.test(repository)) return { ok: false, detail: "repository is the image path in the registry, such as team/api (lowercase)" };

  if (kind === "ecr") {
    const region = str("region"), roleArn = str("roleArn"), registryId = str("registryId");
    if (!region || !AWS_REGION.test(region) || region.startsWith("cn-")) return { ok: false, detail: "region is an AWS region such as us-east-1" };
    if (!roleArn || !ROLE_ARN.test(roleArn)) return { ok: false, detail: "roleArn is the ARN of the IAM role V19 assumes" };
    if (registryId !== undefined && !ACCOUNT.test(registryId)) return { ok: false, detail: "registryId is a 12-digit AWS account ID" };
    const account = registryId ?? roleArn.split(":")[4];
    return { ok: true, config: { region, roleArn, repository, ...(registryId ? { registryId } : {}) }, image: `${account}.dkr.ecr.${region}.amazonaws.com/${repository}` };
  }
  if (kind === "acr") {
    const registry = str("registry")?.toLowerCase(), tenantId = str("tenantId"), clientId = str("clientId");
    if (!registry || !ACR_HOST.test(registry)) return { ok: false, detail: "registry is your registry's login server, such as acme.azurecr.io" };
    if (!tenantId || !GUID.test(tenantId)) return { ok: false, detail: "tenantId is the Microsoft Entra tenant ID" };
    if (!clientId || !GUID.test(clientId)) return { ok: false, detail: "clientId is the app registration's application (client) ID" };
    return { ok: true, config: { registry, repository, tenantId: tenantId.toLowerCase(), clientId: clientId.toLowerCase() }, image: `${registry}/${repository}` };
  }
  if (kind === "gar") {
    const registry = str("registry")?.toLowerCase(), provider = str("workloadIdentityProvider"), serviceAccount = str("serviceAccount");
    if (!registry || !GAR_HOST.test(registry)) return { ok: false, detail: "registry is an Artifact Registry host such as us-central1-docker.pkg.dev, or gcr.io" };
    if (registry.endsWith("docker.pkg.dev") && repository.split("/").length < 3) return { ok: false, detail: "repository is project/repository/image for Artifact Registry" };
    if (!provider || !GCP_PROVIDER.test(provider)) return { ok: false, detail: "workloadIdentityProvider is //iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider>" };
    if (serviceAccount !== undefined && !GCP_SA.test(serviceAccount)) return { ok: false, detail: "serviceAccount is a service account email" };
    return { ok: true, config: { registry, repository, workloadIdentityProvider: provider, ...(serviceAccount ? { serviceAccount } : {}) }, image: `${registry}/${repository}` };
  }
  const registry = str("registry")?.toLowerCase();
  if (!registry || !PUBLIC_REGISTRIES[registry]) return { ok: false, detail: `registry is one of ${Object.keys(PUBLIC_REGISTRIES).join(", ")}` };
  // Docker Hub official images live under library/.
  const path = registry === "docker.io" && !repository.includes("/") ? `library/${repository}` : repository;
  return { ok: true, config: { registry, repository: path }, image: `${registry}/${path}` };
}

/** OIDC subject a feed's V19 tokens carry; the cloud's trust policy should match it exactly. */
export function feedSubject(workspaceId: string, feedName: string): string {
  return `org:${workspaceId}:image-feed:${feedName}`;
}

export function feedAudience(kind: ImageFeedKind, config: ImageFeedConfig): string {
  if (kind === "ecr") return "sts.amazonaws.com";
  if (kind === "acr") return "api://AzureADTokenExchange";
  return `https:${(config as GarFeedConfig).workloadIdentityProvider}`;
}

/**
 * Whether a token endpoint named by a public registry's 401 challenge may be contacted: https, a fixed
 * host for that registry, no credentials or port in the URL.
 */
export function allowedTokenRealm(registry: string, realm: string): boolean {
  const entry = PUBLIC_REGISTRIES[registry];
  if (!entry) return false;
  let url: URL;
  try { url = new URL(realm); } catch { return false; }
  return url.protocol === "https:" && !url.username && !url.password && !url.port && entry.tokenHosts.includes(url.hostname);
}

/** Parse a `WWW-Authenticate: Bearer realm="…",service="…",scope="…"` challenge. */
export function parseBearerChallenge(header: string | null): { realm: string; service?: string; scope?: string } | null {
  if (!header || !/^bearer\s/i.test(header)) return null;
  const out: Record<string, string> = {};
  for (const m of header.slice(7).matchAll(/([a-z]+)="([^"]*)"/gi)) out[m[1].toLowerCase()] = m[2];
  return out.realm ? { realm: out.realm, ...(out.service ? { service: out.service } : {}), ...(out.scope ? { scope: out.scope } : {}) } : null;
}

export interface ImageVersion { tags: string[]; digest: string; pushedAt: string | null }

const DIGEST = /^sha256:[0-9a-f]{64}$/;

function tagKey(tag: string): (number | string)[] {
  return tag.split(/[.\-+_]/).map((p) => (/^\d+$/.test(p) ? Number(p) : p));
}

/** Compare tags so 1.10.0 sorts after 1.9.0; numbers before words when parts differ in kind. */
export function compareTags(a: string, b: string): number {
  const x = tagKey(a.replace(/^v/, "")), y = tagKey(b.replace(/^v/, ""));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i], q = y[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    if (typeof p === "number" && typeof q === "number") return p - q;
    if (typeof p === "number") return 1;
    if (typeof q === "number") return -1;
    return p < q ? -1 : 1;
  }
  return 0;
}

/**
 * Newest first: by push time when the registry reports it, otherwise by tag (highest version first).
 * Versions with the same digest are merged; untagged or malformed digests are dropped.
 */
export function orderVersions(versions: readonly ImageVersion[], limit = VERSIONS_SHOWN): ImageVersion[] {
  const byDigest = new Map<string, ImageVersion>();
  for (const v of versions) {
    if (!DIGEST.test(v.digest) || v.tags.length === 0) continue;
    const seen = byDigest.get(v.digest);
    if (seen) {
      seen.tags = [...new Set([...seen.tags, ...v.tags])];
      if (!seen.pushedAt || (v.pushedAt && v.pushedAt > seen.pushedAt)) seen.pushedAt = v.pushedAt ?? seen.pushedAt;
    } else byDigest.set(v.digest, { tags: [...new Set(v.tags)], digest: v.digest, pushedAt: v.pushedAt });
  }
  const highest = (v: ImageVersion) => [...v.tags].sort(compareTags).at(-1)!;
  return [...byDigest.values()]
    .map((v) => ({ ...v, tags: [...v.tags].sort((a, b) => compareTags(b, a)) }))
    .sort((a, b) => {
      if (a.pushedAt && b.pushedAt && a.pushedAt !== b.pushedAt) return a.pushedAt < b.pushedAt ? 1 : -1;
      if (a.pushedAt && !b.pushedAt) return -1;
      if (!a.pushedAt && b.pushedAt) return 1;
      return compareTags(highest(b), highest(a));
    })
    .slice(0, limit);
}

/** Pick which tags to look up digests for, when the registry lists tags without digests. */
export function tagsToResolve(tags: readonly string[], limit = VERSIONS_SHOWN): string[] {
  return [...new Set(tags)].filter((t) => /^[\w][\w.-]{0,127}$/.test(t)).sort((a, b) => compareTags(b, a)).slice(0, limit);
}

export interface AnnotatedVersion extends ImageVersion {
  /** Commit CI reported building this exact digest for, if any. */
  builtFrom: string | null;
  /** Environments whose latest recorded deployment of this digest succeeded. */
  deployedTo: string[];
}

/** Join versions with the build-once digests CI reported and the deployments V19 recorded. */
export function annotateVersions(
  versions: readonly ImageVersion[],
  builds: ReadonlyArray<{ digest: string; commitSha: string }>,
  deployments: ReadonlyArray<{ digest: string; environment: string }>,
): AnnotatedVersion[] {
  const built = new Map<string, string>();
  for (const b of builds) if (!built.has(b.digest)) built.set(b.digest, b.commitSha);
  return versions.map((v) => ({
    ...v,
    builtFrom: built.get(v.digest) ?? null,
    deployedTo: [...new Set(deployments.filter((d) => d.digest === v.digest).map((d) => d.environment))],
  }));
}

const FAILURES: Record<string, string> = {
  issuer_not_configured: "V19's signing identity is not configured, so private registries can't be read yet.",
  aws_sts: "AWS refused V19's identity. Check the role's trust policy allows the V19 issuer and this feed's subject.",
  ecr: "ECR refused the request. Check the role allows ecr:DescribeImages on this repository.",
  azure_token: "Microsoft Entra refused V19's identity. Check the app registration's federated credential.",
  acr_exchange: "The registry refused the Entra token. Check the app has the AcrPull role on the registry.",
  gcp_sts: "Google refused V19's identity. Check the workload identity provider.",
  gcp_impersonation: "Google refused to act as the service account. Grant the pool Workload Identity User on it.",
  registry: "The registry refused the request or did not answer.",
  not_found: "The registry has no repository with that name.",
};

/** Plain-words explanation for a feed read failure code such as `aws_sts_http_403`. */
export function describeFeedFailure(code: string): string {
  if (code.includes("_http_404")) return FAILURES.not_found;
  const stage = Object.keys(FAILURES).find((k) => code === k || code.startsWith(`${k}_`));
  return stage ? FAILURES[stage] : FAILURES.registry;
}
