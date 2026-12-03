import { WeekReviewView } from "@/components/founder/WeekReview";
import { readWeekReview } from "@/lib/founder/founderWeek";

export const dynamic = "force-dynamic";

/** The last 7 days against the 7 before. The layout has already checked that the viewer is the founder. */
export default async function FounderWeekPage() {
  return <WeekReviewView review={await readWeekReview()} />;
}
