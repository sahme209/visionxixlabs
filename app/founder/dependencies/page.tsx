import { DependencyBoardView } from "@/components/founder/DependencyBoard";
import { DEPENDENCIES, dependencyBoard } from "@/lib/founder/dependencies";

export const dynamic = "force-dynamic";

/** What V19 depends on. The layout has already checked that the viewer is the founder. */
export default function FounderDependenciesPage() {
  return <DependencyBoardView board={dependencyBoard(DEPENDENCIES, new Date())} />;
}
