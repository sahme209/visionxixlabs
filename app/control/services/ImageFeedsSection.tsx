import Link from "next/link";
import { prisma } from "@/lib/db";
import { issuerUrl } from "@/lib/credentials/deployToken";
import { annotateVersions, describeFeedFailure, feedSubject, PUBLIC_REGISTRIES, type AnnotatedVersion, type ImageFeedConfig, type ImageFeedKind } from "@/lib/releaseops/imageFeeds";
import { readImageFeed } from "@/lib/releaseops/imageFeedsRead";
import { describeFeedTriggerOutcome } from "@/lib/releaseops/feedDeployTriggers";

const KIND_LABEL: Record<string, string> = { ecr: "Amazon ECR", acr: "Azure Container Registry", gar: "Google Artifact Registry", oci_public: "Public registry" };
const RESULT: Record<string, string> = {
  created: "Image feed added.",
  deleted: "Image feed removed.",
  exists: "A feed with that name already exists.",
  limit: "This workspace has the most image feeds allowed (30). Remove one first.",
  invalid: "Check the feed's settings.",
  not_found: "That feed no longer exists.",
  unavailable: "Image feeds could not be saved right now. Nothing was changed.",
};
const TRIGGER_RESULT: Record<string, string> = {
  created: "Feed trigger saved. Its first check records the current newest version; later CI-built versions deploy through the gates.",
  deleted: "Feed trigger removed.",
  exists: "That feed and environment already has a trigger.",
  key_unusable: "Choose an API key that is not revoked or expired and has the deploy:request scope.",
  limit: "This workspace has the most feed triggers allowed (30). Remove one first.",
  invalid: "Check the feed, tag pattern, repository and environment.",
  not_found: "That trigger no longer exists.",
  unavailable: "Feed triggers could not be saved right now. Nothing was changed.",
};
export type FeedTriggerOptions = { repos: string[]; environments: { id: string; name: string }[]; deployKeys: { id: string; label: string }[] };
const input = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100";

type FeedRow = { id: string; name: string; kind: string; config: unknown; image: string; lastReadAt: Date | null; lastError: string | null };

/** Read one feed now and join its digests with CI builds and recorded deployments. */
async function loadVersions(organizationId: string, feed: FeedRow): Promise<{ ok: true; versions: AnnotatedVersion[] } | { ok: false; error: string }> {
  const read = await readImageFeed({ kind: feed.kind as ImageFeedKind, config: feed.config as ImageFeedConfig, workspaceId: organizationId, feedName: feed.name, now: new Date() }).catch(() => ({ ok: false as const, error: "registry_failed" }));
  try {
    await prisma.imageFeed.updateMany({ where: { id: feed.id, organizationId }, data: { lastReadAt: new Date(), lastError: read.ok ? null : read.error } });
  } catch { /* best-effort */ }
  if (!read.ok) return read;
  const digests = read.versions.map((v) => v.digest);
  const [builds, runs, environments] = await Promise.all([
    prisma.deploymentCheckResult.findMany({ where: { organizationId, artifactDigest: { in: digests }, releaseRef: { not: null } }, orderBy: { reportedAt: "asc" }, take: 500, select: { artifactDigest: true, releaseRef: true } }),
    prisma.deploymentExecution.findMany({ where: { organizationId, artifactDigest: { in: digests }, status: "completed", conclusion: "success" }, orderBy: { createdAt: "desc" }, take: 500, select: { artifactDigest: true, environmentId: true } }),
    prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true } }),
  ]).catch(() => [[], [], []] as const);
  const envName = new Map(environments.map((e) => [e.id, e.name]));
  return {
    ok: true,
    versions: annotateVersions(
      read.versions,
      builds.flatMap((b) => (b.artifactDigest && b.releaseRef ? [{ digest: b.artifactDigest, commitSha: b.releaseRef }] : [])),
      runs.flatMap((r) => (r.artifactDigest && envName.has(r.environmentId) ? [{ digest: r.artifactDigest, environment: envName.get(r.environmentId)! }] : [])),
    ),
  };
}

export async function ImageFeedsSection({ organizationId, canManage, selectedFeedId, result, detail, triggerResult = null, triggerOptions = null }: { organizationId: string; canManage: boolean; selectedFeedId: string | null; result: string | null; detail: string | null; triggerResult?: string | null; triggerOptions?: FeedTriggerOptions | null }) {
  const [feeds, feedTriggers] = await Promise.all([
    prisma.imageFeed.findMany({ where: { organizationId }, orderBy: { name: "asc" }, take: 30, select: { id: true, name: true, kind: true, config: true, image: true, lastReadAt: true, lastError: true } }).catch(() => null),
    prisma.feedDeployTrigger.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 30, select: { id: true, feedId: true, tagPattern: true, repositoryFullName: true, environmentId: true, lastCheckedAt: true, lastOutcome: true, lastTag: true } }).catch(() => null),
  ]);
  const feedName = new Map((feeds ?? []).map((f) => [f.id, f.name]));
  const envName = new Map((triggerOptions?.environments ?? []).map((e) => [e.id, e.name]));
  const triggerMessage = triggerResult ? TRIGGER_RESULT[triggerResult] ?? null : null;
  const selected = feeds?.find((f) => f.id === selectedFeedId) ?? null;
  const versions = selected ? await loadVersions(organizationId, selected) : null;
  const message = result ? RESULT[result] ?? null : null;

  return (
    <section id="image-feeds" aria-labelledby="image-feeds-heading" className="mt-8 rounded-xl border border-white/8 p-4">
      <h2 id="image-feeds-heading" className="text-base font-medium">Image feeds</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">See the newest versions of a container image, which commit CI built each digest from, and where each one is deployed.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>Feeds are read-only and V19 stores no registry password: ECR, Azure Container Registry and Artifact Registry are read with a short-lived V19 identity your cloud trusts (issuer <code>{issuerUrl()}</code>, subject <code>{feedSubject(organizationId, "<feed name>")}</code>), and public images on Docker Hub, GHCR, Quay, ECR Public, MCR and GitLab with the registry&apos;s anonymous pull token. Owners and admins can add feeds.</p></details>
      {message && <p role="status" className="mt-2 text-sm text-zinc-300">{message}{detail ? ` ${detail}` : ""}</p>}
      {feeds === null ? <p role="status" className="cockpit-unread mt-3">Image feeds could not be read.</p> : feeds.length === 0 ? <p className="cockpit-empty-line mt-3">No image feeds yet.</p> : (
        <ul className="mt-3 divide-y divide-white/[0.07] rounded-lg border border-white/8 text-sm">
          {feeds.map((f) => (
            <li key={f.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
              <div>
                <span className="text-zinc-100">{f.name}</span><span className="text-zinc-400"> · {KIND_LABEL[f.kind] ?? f.kind}</span>
                <span className="block font-mono text-xs text-zinc-300">{f.image}</span>
                {f.lastError && <span className="block text-xs text-amber-300">Last read failed: {describeFeedFailure(f.lastError)}</span>}
              </div>
              <div className="flex gap-2">
                <Link href={`/control/services?feed=${f.id}#image-feeds`} aria-current={selected?.id === f.id ? "true" : undefined} className="rounded-full border border-white/15 px-3 py-1 text-xs text-zinc-200 hover:bg-white/5">Show versions</Link>
                {canManage && <form method="post" action="/api/control/services/image-feeds"><input type="hidden" name="action" value="delete" /><input type="hidden" name="id" value={f.id} /><button type="submit" className="cockpit-btn cockpit-btn-sm">Remove</button></form>}
              </div>
            </li>))}
        </ul>)}
      {selected && versions && (
        <div className="mt-4">
          <h3 className="text-sm font-medium">Versions of {selected.name}</h3>
          {!versions.ok ? <p role="status" className="mt-2 text-sm text-amber-300">{describeFeedFailure(versions.error)}</p>
            : versions.versions.length === 0 ? <p className="mt-2 text-sm text-zinc-400">The repository has no tagged images.</p> : (
            <div className="mt-2 overflow-x-auto rounded-lg border border-white/8">
              <table className="w-full min-w-[640px] text-left text-xs">
                <caption className="sr-only">Newest image versions with their build commit and deployments</caption>
                <thead className="bg-white/[0.03] text-zinc-400"><tr>
                  <th scope="col" className="px-3 py-2 font-medium">Tags</th>
                  <th scope="col" className="px-3 py-2 font-medium">Digest</th>
                  <th scope="col" className="px-3 py-2 font-medium">Pushed</th>
                  <th scope="col" className="px-3 py-2 font-medium">Built by CI from</th>
                  <th scope="col" className="px-3 py-2 font-medium">Deployed to</th>
                </tr></thead>
                <tbody className="divide-y divide-white/[0.07]">
                  {versions.versions.map((v) => (
                    <tr key={v.digest}>
                      <th scope="row" className="px-3 py-2 font-mono font-normal text-zinc-100">{v.tags.join(", ")}</th>
                      <td className="px-3 py-2 font-mono text-zinc-300" title={v.digest}>{v.digest.slice(0, 19)}…</td>
                      <td className="px-3 py-2 text-zinc-300">{v.pushedAt ? new Date(v.pushedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Not reported"}</td>
                      <td className="px-3 py-2">{v.builtFrom ? <span className="font-mono text-zinc-200">{v.builtFrom.slice(0, 7)}</span> : <span className="text-zinc-400">Not reported by CI</span>}</td>
                      <td className="px-3 py-2 text-zinc-300">{v.deployedTo.length ? v.deployedTo.join(", ") : <span className="text-zinc-400">Not deployed by V19</span>}</td>
                    </tr>))}
                </tbody>
              </table>
            </div>)}
        </div>)}
      <div id="feed-triggers" className="mt-6">
        <h3 className="text-sm font-medium">Feed triggers</h3>
        <p className="mt-1 max-w-2xl text-sm text-zinc-400">Deploy when a new version matching a tag pattern arrives in a feed.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>V19 checks every 15 minutes and deploys only images CI reported building, using the git tag with the image tag&apos;s name (or with a leading v) when it points at exactly the commit CI built. It deploys through an API key, as that key&apos;s owner, so every gate still applies. The first check only records the current newest version, so adding a trigger never deploys what is already there.</p></details>
        {triggerMessage && <p role="status" className="mt-2 text-sm text-zinc-300">{triggerMessage}</p>}
        {feedTriggers === null ? <p role="status" className="cockpit-unread mt-2">Feed triggers could not be read.</p> : feedTriggers.length === 0 ? <p className="cockpit-empty-line mt-2">No feed triggers yet.</p> : (
          <ul className="mt-2 divide-y divide-white/[0.07] rounded-lg border border-white/8 text-sm">
            {feedTriggers.map((t) => (
              <li key={t.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
                <div>
                  <span className="text-zinc-100">{feedName.get(t.feedId) ?? "Removed feed"}</span><span className="font-mono text-xs text-zinc-300"> {t.tagPattern}</span>
                  <span className="text-zinc-300"> → {envName.get(t.environmentId) ?? "Removed environment"}</span>
                  <span className="block font-mono text-xs text-zinc-400">{t.repositoryFullName}</span>
                  <span className="block text-xs text-zinc-400">Last: {describeFeedTriggerOutcome(t.lastOutcome)}{t.lastTag ? ` · ${t.lastTag}` : ""}{t.lastCheckedAt ? ` · ${t.lastCheckedAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : ""}</span>
                </div>
                {canManage && <form method="post" action="/api/control/services/feed-triggers"><input type="hidden" name="action" value="delete" /><input type="hidden" name="id" value={t.id} /><button type="submit" className="cockpit-btn cockpit-btn-sm">Remove</button></form>}
              </li>))}
          </ul>)}
        {canManage && feeds && feeds.length > 0 && triggerOptions && (triggerOptions.repos.length === 0 || triggerOptions.environments.length === 0
          ? <p className="mt-2 text-sm text-zinc-400">Connect a repository and add an environment in the desktop app first.</p>
          : triggerOptions.deployKeys.length === 0
          ? <p className="mt-2 text-sm text-zinc-400">Create an API key with the <code>deploy:request</code> scope on the <Link href="/control/api-keys" className="underline">API keys</Link> page first; the trigger deploys as that key&apos;s owner.</p>
          : (
          <form method="post" action="/api/control/services/feed-triggers" className="mt-3 grid max-w-2xl gap-3 sm:grid-cols-2 lg:max-w-none lg:grid-cols-6">
            <input type="hidden" name="action" value="create" />
            <label className="text-xs text-zinc-400">Image feed<select name="feedId" required className={input}>{feeds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
            <label className="text-xs text-zinc-400">Tag pattern<input name="tagPattern" required maxLength={128} pattern="[A-Za-z0-9._*\-]+" defaultValue="v*" className={input} /></label>
            <label className="text-xs text-zinc-400">Repository the image is built from<select name="repository" required className={input}>{triggerOptions.repos.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
            <label className="text-xs text-zinc-400">Environment<select name="environmentId" required className={input}>{triggerOptions.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
            <label className="text-xs text-zinc-400">Deploy as API key<select name="apiKeyId" required className={input}>{triggerOptions.deployKeys.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></label>
            <div className="flex items-end sm:col-span-2 lg:col-span-1 lg:justify-end"><button type="submit" className="cockpit-btn cockpit-btn-primary">Add feed trigger</button></div>
          </form>))}
      </div>
      {canManage && (
        <form method="post" action="/api/control/services/image-feeds" className="mt-4 grid max-w-2xl gap-3 sm:grid-cols-2 lg:max-w-none lg:grid-cols-4">
          <input type="hidden" name="action" value="create" />
          <label className="text-xs text-zinc-400">Feed name<input name="name" required maxLength={48} pattern="[a-z0-9][a-z0-9-]*" placeholder="api-images" className={input} /></label>
          <label className="text-xs text-zinc-400">Registry type<select name="kind" className={input}>{Object.entries(KIND_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
          <label className="text-xs text-zinc-400">Repository<input name="repository" required maxLength={255} placeholder="team/api" className={input} /></label>
          <label className="text-xs text-zinc-400">Registry host (not ECR)<input name="registry" maxLength={100} placeholder={`acme.azurecr.io, us-central1-docker.pkg.dev or ${Object.keys(PUBLIC_REGISTRIES)[0]}`} className={input} /></label>
          <label className="text-xs text-zinc-400">AWS region (ECR)<input name="region" maxLength={30} placeholder="us-east-1" className={input} /></label>
          <label className="text-xs text-zinc-400">IAM role ARN (ECR)<input name="roleArn" maxLength={600} placeholder="arn:aws:iam::123456789012:role/v19-image-feed" className={input} /></label>
          <label className="text-xs text-zinc-400">Registry account ID (ECR, optional)<input name="registryId" maxLength={12} className={input} /></label>
          <label className="text-xs text-zinc-400">Entra tenant ID (ACR)<input name="tenantId" maxLength={36} className={input} /></label>
          <label className="text-xs text-zinc-400">App client ID (ACR)<input name="clientId" maxLength={36} className={input} /></label>
          <label className="text-xs text-zinc-400">Workload identity provider (Artifact Registry)<input name="workloadIdentityProvider" maxLength={300} className={input} /></label>
          <label className="text-xs text-zinc-400">Service account (Artifact Registry, optional)<input name="serviceAccount" maxLength={120} className={input} /></label>
          <div className="flex items-end sm:col-span-2 lg:col-span-1 lg:justify-end"><button type="submit" className="cockpit-btn cockpit-btn-primary">Add image feed</button></div>
        </form>)}
    </section>
  );
}
