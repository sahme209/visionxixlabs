import { useEffect, useState } from "react";
import { desktopClient } from "../../lib/desktopClient";
import { EvidencePackButton } from "../EvidencePackDownload";
import { EVIDENCE_PACK_CONTENTS, showFirstReceipt, type FirstDeploy } from "../../../../lib/onboarding/firstReceipt";
import { timeToFirstDeployLine } from "../../../../lib/onboarding/timeToFirstDeploy";
import { deploymentOutcomeLabel } from "../../../../lib/releaseops/deploymentOutcomeLabel";

/** The list endpoint returns the newest 20 deploys; a full page means the first one may be older. */
const PAGE = 20;

/**
 * The workspace's first deploy with a commit, or null when there is none, it cannot be read, or the
 * newest page is full (so the first deploy is not known for sure).
 */
export async function readFirstDeploy(): Promise<FirstDeploy | null> {
  const [runs, envs] = await Promise.all([desktopClient.listDeploymentExecutions(), desktopClient.listEnvironments().catch(() => null)]);
  if (!runs.ok || runs.data.executions.length >= PAGE) return null;
  const first = [...runs.data.executions].filter(r => r.sourceCommitSha).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  if (!first) return null;
  // Read only once there is a first deploy to put a time on. Unknown means no time is shown.
  const setup = await Promise.resolve().then(() => desktopClient.setupProgress()).catch(() => null);
  const env = envs?.ok ? envs.data.environments.find(e => e.id === first.environmentId)?.name ?? null : null;
  return { repository: first.repositoryFullName, commit: first.sourceCommitSha, environment: env, outcome: deploymentOutcomeLabel(first.status, first.conclusion).label, at: first.createdAt,
    signedUpAt: setup?.ok && typeof setup.data?.signedUpAt === "string" ? setup.data.signedUpAt : null };
}

/** Home: the first governed deploy and a one-click download of its receipt, for two weeks after it. */
export function FirstReceipt({ active = true, read = readFirstDeploy, now = () => new Date() }: { active?: boolean; read?: () => Promise<FirstDeploy | null>; now?: () => Date }) {
  const [deploy, setDeploy] = useState<FirstDeploy | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    read().then(d => { if (live) setDeploy(d); }).catch(() => { if (live) setDeploy(null); });
    return () => { live = false; };
  }, [active, read]);
  if (!showFirstReceipt(deploy, now())) return null;
  const took = timeToFirstDeployLine(deploy.signedUpAt, deploy.at);
  return <section aria-labelledby="home-first-receipt" className="studio-home-setup">
    <div className="studio-home-setup-heading">
      <div>
        <p className="studio-home-first-receipt-kicker">Your first governed deploy</p>
        <h2 id="home-first-receipt">{deploy.repository}{deploy.environment ? ` to ${deploy.environment}` : ""}</h2>
        <p className="font-mono">{deploy.commit!.slice(0, 12)} · {deploy.outcome}</p>
        {took && <p>{took}</p>}
      </div>
      <EvidencePackButton repository={deploy.repository} commit={deploy.commit} />
    </div>
    <p className="studio-home-first-receipt-lead">The real version of the sample receipt: the release evidence pack for this commit.</p>
    <ul className="studio-home-first-receipt-list">
      {EVIDENCE_PACK_CONTENTS.map(item => <li key={item}>{item}</li>)}
    </ul>
  </section>;
}
