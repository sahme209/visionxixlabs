import { notFound } from "next/navigation";
import { WorkspaceProfileView } from "@/components/founder/WorkspaceProfileView";
import { readWorkspaceProfile } from "@/lib/founder/founderWorkspace";
import { readWorkspaceFeatures } from "@/lib/founder/founderFeatureAdoption";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { recordV19Access } from "@/lib/security/v19Access";
import { AccountNotesCard } from "@/components/founder/AccountNotesCard";
import { readFounderDoc } from "@/lib/founder/founderDocs";
import { ACCOUNT_NOTES_DOC, EMPTY_ACCOUNT, readAccountNotes } from "@/lib/founder/accountNotes";

export const dynamic = "force-dynamic";

/** One workspace. The layout has already checked that the viewer is the founder. */
export default async function FounderWorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const [result, features, notesDoc] = await Promise.all([readWorkspaceProfile(id), readWorkspaceFeatures(id).catch(() => null), readFounderDoc(ACCOUNT_NOTES_DOC).catch(() => null)]);
  if (result.kind === "not_found") notFound();
  // The customer sees this look in their own audit log (Settings → Audit & security → Activity).
  if (result.kind === "found") {
    const viewer = (await getServerSession(authOptions).catch(() => null))?.user?.email;
    await recordV19Access({ organizationId: id, by: viewer ?? "unknown", surface: "workspace_profile" });
  }
  if (result.kind === "unavailable") return <p role="status" className="text-sm text-zinc-300">This workspace&apos;s records could not be read right now. Nothing is shown rather than an estimate.</p>;
  const notes = notesDoc ? readAccountNotes(notesDoc.document) : null;
  return <WorkspaceProfileView p={result.profile} features={features} notes={<AccountNotesCard organizationId={id} initial={notes?.accounts[id] ?? EMPTY_ACCOUNT} version={notes && notesDoc ? notesDoc.version : null} />} />;
}
