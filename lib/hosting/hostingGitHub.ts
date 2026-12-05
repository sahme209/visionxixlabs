/**
 * What V19 Hosting tells GitHub about a deployment: a commit status on the deployed commit (shown in the pull
 * request's checks, with a link to the live URL once it is up) and, for previews, one comment on the pull request
 * that is edited in place as new commits are deployed. Pure; hostingGitHubStore.ts does the requests.
 */

export type CommitState = "pending" | "success" | "failure";

/** GitHub state for a rollout status, or null when GitHub need not hear about it. */
export function commitState(status: string): CommitState | null {
  if (status === "pending" || status === "building") return "pending";
  if (status === "healthy") return "success";
  if (status === "failed") return "failure";
  return null;
}

/** One status per app and place, so two apps or two environments of one repository don't overwrite each other. */
export function statusContext(appSlug: string, place: { kind: "preview" } | { kind: "release"; environment: string }): string {
  return `V19 Hosting / ${appSlug} (${place.kind === "preview" ? "preview" : place.environment})`.slice(0, 120);
}

export function statusDescription(status: string, reason: string | null): string {
  const text = status === "pending" ? "Queued on the server"
    : status === "building" ? "Building"
    : status === "healthy" ? "Deployed and passing its health check"
    : status === "failed" ? `Failed${reason ? `: ${oneLine(reason)}` : ""}`
    : status;
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

function oneLine(s: string): string {
  return s.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

/** Hidden marker that finds this app's comment again on later pushes. */
export function commentMarker(appId: string): string {
  return `<!-- v19-hosting-preview:${appId} -->`;
}

export interface PreviewCommentInput {
  appId: string;
  appName: string;
  status: string;
  commitSha: string;
  previewUrl: string | null;
  deploymentUrl: string;
  reason: string | null;
  at: Date;
}

const LABEL: Record<string, string> = { pending: "⏳ Queued", building: "🔨 Building", healthy: "✅ Ready", failed: "❌ Failed" };

/** Markdown for the pull request comment. Only V19's own fixed text, links and the commit; nothing from the repository. */
export function previewComment(i: PreviewCommentInput): string {
  const status = LABEL[i.status] ?? i.status;
  const preview = i.status === "healthy" && i.previewUrl ? `[Visit preview](${i.previewUrl})` : "—";
  const when = `${i.at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const lines = [
    commentMarker(i.appId),
    "**V19 Hosting preview**",
    "",
    "| App | Status | Preview | Commit | Updated |",
    "| :-- | :-- | :-- | :-- | :-- |",
    `| ${escapeCell(i.appName)} | ${status} ([details](${i.deploymentUrl})) | ${preview} | \`${i.commitSha.slice(0, 7)}\` | ${when} |`,
  ];
  if (i.status === "failed" && i.reason) lines.push("", `> ${escapeCell(oneLine(i.reason)).slice(0, 300)}`);
  lines.push("", "<sub>Updated on every push. The preview is removed when the pull request closes.</sub>");
  return lines.join("\n");
}

function escapeCell(s: string): string {
  return s.replace(/[|<>`[\]]/g, (c) => `\\${c}`);
}
