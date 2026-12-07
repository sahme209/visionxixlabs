import { useEffect, useState } from "react";
import { desktopClient, type DeploymentExecution } from "../lib/desktopClient";
import { ExternalLink } from "./Primitives";
import { runStateLabel } from "../lib/releaseLabels";

/** The environment deploys that named this release request, newest first. Read-only. */
export function ReleaseRequestDeploys({ requestId }: { requestId: string }) {
  const [state, setState] = useState<{ requestId: string; executions: DeploymentExecution[] } | { requestId: string; error: true } | null>(null);
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => desktopClient.releaseRequestDeployments(requestId)).then(
      (r) => { if (live) setState(r.ok ? { requestId, executions: r.data.executions } : { requestId, error: true }); },
      () => { if (live) setState({ requestId, error: true }); },
    );
    return () => { live = false; };
  }, [requestId]);
  const current = state?.requestId === requestId ? state : null;
  return (
    <div data-release-request-deploys aria-label="Deploys that carried out this request">
      <h4>Deploys for this request</h4>
      {!current ? <p role="status" className="craft-loading">Loading deploys…</p>
        : "error" in current ? <p>The deploys for this request couldn&apos;t be loaded. Nothing is assumed about them.</p>
        : current.executions.length === 0 ? <p>No deploy has named this request yet. Pick it under &ldquo;Release request this deployment carries out&rdquo; when you deploy an environment.</p>
        : <ul>
            {current.executions.map((e) => (
              <li key={e.id}>
                <span>{e.repositoryFullName}</span>{" "}
                <span className="font-mono">{(e.sourceCommitSha ?? e.sourceRef ?? "").slice(0, 12)}</span>{" "}
                <span>{runStateLabel(e.status, e.conclusion)}</span>{" "}
                <time dateTime={e.createdAt}>{new Date(e.createdAt).toLocaleString()}</time>
                {e.workflowUrl && <>{" "}<ExternalLink href={e.workflowUrl} className="underline">Workflow run</ExternalLink></>}
              </li>
            ))}
          </ul>}
    </div>
  );
}
