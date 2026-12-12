import "server-only";

import { DEP_MAX_BYTES, DEP_MAX_FILES, depCandidates, depEcosystem, reviewDependencies, type DepInputFile } from "@/lib/depReview/depReviewKernel";
import type { ForgejoCodeClient } from "./forgejoCodeClient";
import { UNREADABLE_DEPENDENCIES, type DependencyEvidence } from "./dependencyRule";

/**
 * Reads the lockfiles a V19 Code pull request changes, at its merge base and at the head commit V19 is
 * checking, and runs the dependency review on them (lib/depReview, the same review deploy approvals use).
 *
 * Fails closed: a head that moved, no merge base, more changed files than V19 lists, or any failed read
 * makes the evidence incomplete. A lockfile that can't be fetched, is too large or isn't UTF-8 is passed to
 * the review as unreadable, so it is "not checked" (which the rule treats as couldn't check). Results are
 * cached in memory per merge base, head and policy, unless a read failed.
 */

/** The server lists 50 changed files a page; V19 reads up to 7 pages. */
const MAX_CHANGED_FILES = 350;
const CACHE_LIMIT = 500;
const cache = new Map<string, DependencyEvidence>();

export function clearDependencyReviewCache(): void {
  cache.clear();
}

type Reader = Pick<ForgejoCodeClient, "getPull" | "listPullFiles" | "readRawFile">;

export async function loadDependencyEvidence(client: Reader, number: number, headSha: string, policyTags: readonly string[]): Promise<DependencyEvidence> {
  try {
    const pull = await client.getPull(number);
    if (!pull || pull.headSha !== headSha || !pull.mergeBase) return UNREADABLE_DEPENDENCIES;
    const base = pull.mergeBase;
    const key = `${base}..${headSha}|${[...policyTags].sort().join(",")}`;
    const cached = cache.get(key);
    if (cached) return cached;

    const files = await client.listPullFiles(number);
    if (files.length >= MAX_CHANGED_FILES) return UNREADABLE_DEPENDENCIES;
    const candidates = depCandidates(files.map((file) => ({ path: file.path, previousPath: file.previousPath, status: file.status === "deleted" ? "removed" : file.status })));
    let evidence: DependencyEvidence;
    let cacheable = true;
    if (candidates.length === 0) evidence = { complete: true, report: null };
    else {
      const readable = candidates.filter((file) => depEcosystem(file.path) !== null);
      const read = async (ref: string, path: string): Promise<{ text: string | null } | { error: string }> => {
        const result = await client.readRawFile(ref, path, DEP_MAX_BYTES).catch(() => null);
        if (result === null) return { error: "The server did not return this file, so V19 could not read it." };
        if (result === "missing") return { text: null };
        if (result === "too_large") return { error: "The lockfile is too large for V19 to read here." };
        return { text: result.text };
      };
      const fetched: DepInputFile[] = await Promise.all(readable.slice(0, DEP_MAX_FILES).map(async (file): Promise<DepInputFile> => {
        const [before, after] = await Promise.all([
          file.status === "added" ? Promise.resolve({ text: null }) : read(base, file.previousPath ?? file.path),
          file.status === "removed" ? Promise.resolve({ text: null }) : read(headSha, file.path),
        ]);
        if ("error" in before) return { path: file.path, before: null, after: null, unreadable: before.error };
        if ("error" in after) return { path: file.path, before: null, after: null, unreadable: after.error };
        return { path: file.path, before: before.text, after: after.text };
      }));
      // A failed read may work next time; only keep what was read in full (or is too large either way).
      cacheable = fetched.every((file) => !file.unreadable || /too large/.test(file.unreadable));
      const rest: DepInputFile[] = [
        ...readable.slice(DEP_MAX_FILES).map((file) => ({ path: file.path, before: null, after: null })),
        ...candidates.filter((file) => depEcosystem(file.path) === null).map((file) => ({ path: file.path, before: null, after: null })),
      ];
      evidence = { complete: true, report: reviewDependencies({ files: [...fetched, ...rest], tags: policyTags }) };
    }
    if (cacheable) {
      if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
      cache.set(key, evidence);
    }
    return evidence;
  } catch {
    return UNREADABLE_DEPENDENCIES;
  }
}
