/**
 * Reads ownership files from each connected repository's default branch: Backstage catalog-info.yaml
 * (owner, system, lifecycle) and whether a CODEOWNERS file exists. Read-only on the provider; it only
 * updates V19's own repository records. A repository whose files cannot be read keeps its previous values.
 */
import { CATALOG_FILE_PATHS, CODEOWNERS_PATHS, parseCatalogInfo, type CatalogOwnership } from "./catalogInfo";

export interface SyncRepository { id: string; fullName: string; defaultBranch: string }
export type FileRead = { ok: true; content: string } | { ok: false; error: string };
export interface OwnershipSyncDeps {
  readFile(repo: SyncRepository, path: string): Promise<FileRead>;
  save(repoId: string, values: { catalog: CatalogOwnership | null; codeownersPresent: boolean; syncedAt: Date }): Promise<void>;
  now(): Date;
}
export interface OwnershipSyncResult { scanned: number; withCatalog: number; withCodeowners: number; unreadable: number }

/** A missing file is a normal answer; any other error means the repository could not be read. */
const isMissing = (error: string) => error.startsWith("github_404") || error === "github_path_is_not_a_text_file";

async function firstFound(deps: OwnershipSyncDeps, repo: SyncRepository, paths: readonly string[]): Promise<{ content: string | null; unreadable: boolean }> {
  for (const path of paths) {
    const r = await deps.readFile(repo, path);
    if (r.ok) return { content: r.content, unreadable: false };
    if (!isMissing(r.error)) return { content: null, unreadable: true };
  }
  return { content: null, unreadable: false };
}

export async function syncOwnership(deps: OwnershipSyncDeps, repos: readonly SyncRepository[], concurrency = 4): Promise<OwnershipSyncResult> {
  const result: OwnershipSyncResult = { scanned: 0, withCatalog: 0, withCodeowners: 0, unreadable: 0 };
  let next = 0;
  async function worker() {
    while (next < repos.length) {
      const repo = repos[next++];
      result.scanned++;
      try {
        const [catalog, codeowners] = await Promise.all([firstFound(deps, repo, CATALOG_FILE_PATHS), firstFound(deps, repo, CODEOWNERS_PATHS)]);
        if (catalog.unreadable || codeowners.unreadable) { result.unreadable++; continue; }
        const parsed = catalog.content ? parseCatalogInfo(catalog.content) : null;
        const hasCodeowners = codeowners.content !== null;
        if (parsed) result.withCatalog++;
        if (hasCodeowners) result.withCodeowners++;
        await deps.save(repo.id, { catalog: parsed, codeownersPresent: hasCodeowners, syncedAt: deps.now() });
      } catch {
        result.unreadable++;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, repos.length) }, worker));
  return result;
}
