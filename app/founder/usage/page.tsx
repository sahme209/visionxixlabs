import { FeatureAdoptionView } from "@/components/founder/FeatureAdoption";
import { ProductUsageView } from "@/components/founder/ProductUsage";
import { readFeatureAdoption } from "@/lib/founder/founderFeatureAdoption";
import { readProductUsage } from "@/lib/founder/founderUsage";

export const dynamic = "force-dynamic";

/** Product usage across every workspace. The layout has already checked that the viewer is the founder. */
export default async function FounderUsagePage() {
  const now = new Date();
  const [usage, adoption] = await Promise.all([readProductUsage(now), readFeatureAdoption(now)]);
  return (
    <ProductUsageView data={usage}>
      <FeatureAdoptionView data={adoption} />
    </ProductUsageView>
  );
}
