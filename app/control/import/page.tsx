import { ImportPanel } from "./ImportPanel";

export default function ImportPage() {
  return (
    <div className="w-full min-w-0">
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Import your pipelines</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
        Paste a Harness pipeline or an Octopus deployment process. V19 shows the environments, approvals and steps it found, then creates the environments for you.
        Already on GitHub Actions, GitLab CI or Jenkins? Paste the workflow, .gitlab-ci.yml or Jenkinsfile to set up the same environments. Your workspace&apos;s first Harness or Octopus import that deploys somewhere makes production services free for 6 months, counted from the import or from 1 July 2027 when service charges start, whichever is later.
      </p>
      <ImportPanel />
    </div>
  );
}
