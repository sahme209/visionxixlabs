import { WeekReviewView } from "@/components/founder/WeekReview";
import { readWeekFeatures } from "@/lib/founder/founderFeatureAdoption";
import { readWeekReview } from "@/lib/founder/founderWeek";

export const dynamic = "force-dynamic";

/** The last 7 days against the 7 before. The layout has already checked that the viewer is the founder. */
export default async function FounderWeekPage() {
  const now = new Date();
  const [review, features] = await Promise.all([readWeekReview(now), readWeekFeatures(now).catch(() => null)]);
  return <WeekReviewView review={review} features={features} />;
}
