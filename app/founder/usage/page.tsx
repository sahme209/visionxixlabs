import { ProductUsageView } from "@/components/founder/ProductUsage";
import { readProductUsage } from "@/lib/founder/founderUsage";

export const dynamic = "force-dynamic";

/** Product usage across every workspace. The layout has already checked that the viewer is the founder. */
export default async function FounderUsagePage() {
  return <ProductUsageView data={await readProductUsage(new Date())} />;
}
