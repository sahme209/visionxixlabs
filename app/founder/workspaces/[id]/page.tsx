import { notFound } from "next/navigation";
import { WorkspaceProfileView } from "@/components/founder/WorkspaceProfileView";
import { readWorkspaceProfile } from "@/lib/founder/founderWorkspace";

export const dynamic = "force-dynamic";

/** One workspace. The layout has already checked that the viewer is the founder. */
export default async function FounderWorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const result = await readWorkspaceProfile((await params).id);
  if (result.kind === "not_found") notFound();
  if (result.kind === "unavailable") return <p role="status" className="text-sm text-amber-300">This workspace&apos;s records could not be read right now. Nothing is shown rather than an estimate.</p>;
  return <WorkspaceProfileView p={result.profile} />;
}
