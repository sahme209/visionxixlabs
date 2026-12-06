import { isAgentWorkBranch } from "./devSandbox";
import { parseRepositoryFullName } from "@/lib/connectors/github/repositoryFullName";

/** Body of POST /api/desktop/agent/rewind: only the Agent's own work branches can be rewound. */
export function parseRewindBody(body: unknown): { ok: true; repositoryFullName: string; branch: string; before: string } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "invalid_payload" };
  const { repositoryFullName, branch, before } = body as Record<string, unknown>;
  if (typeof repositoryFullName !== "string" || !parseRepositoryFullName(repositoryFullName)) return { ok: false, error: "invalid_repository_full_name" };
  if (!isAgentWorkBranch(branch) || branch.length > 255 || /[\s~^:?*[\\]|\.\./.test(branch)) return { ok: false, error: "rewind_agent_branch_only" };
  if (typeof before !== "string" || before.length > 40 || !Number.isFinite(Date.parse(before))) return { ok: false, error: "invalid_rewind_point" };
  return { ok: true, repositoryFullName, branch, before: new Date(Date.parse(before)).toISOString() };
}

