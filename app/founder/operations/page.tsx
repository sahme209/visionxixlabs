import { RunTheBusiness } from "@/components/founder/RunTheBusiness";
import { readFounderOperations } from "@/lib/founder/founderOperations";
import { readFounderSecurity } from "@/lib/founder/founderSecurity";

export const dynamic = "force-dynamic";

/** Founder operations page. The layout has already checked that the viewer is the founder. */
export default async function FounderOperationsPage() {
  const [data, security] = await Promise.all([readFounderOperations(), readFounderSecurity()]);
  return <RunTheBusiness data={data} security={security} />;
}
