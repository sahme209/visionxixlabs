import { ImportPanel } from "./ImportPanel";

export default function ImportPage() {
  return (
    <div className="w-full min-w-0">
      <h1 className="text-3xl font-semibold tracking-[-0.045em]">Import from Harness or Octopus</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
        Paste a Harness pipeline or an Octopus deployment process. V19 shows the environments, approvals and steps it found, then creates the environments for you.
        Your workspace&apos;s first import that deploys somewhere makes production services free for 6 months.
      </p>
      <ImportPanel />
    </div>
  );
}
