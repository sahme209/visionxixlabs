import { FeedbackReviewView } from "@/components/founder/FeedbackReview";
import { feedbackReview, parseSentiment } from "@/lib/founder/feedbackReview";
import { readFeedback } from "@/lib/founder/founderFeedback";

export const dynamic = "force-dynamic";

/** In-app feedback across every workspace. The layout has already checked that the viewer is the founder. */
export default async function FounderFeedbackPage({ searchParams }: { searchParams: Promise<{ sentiment?: string }> }) {
  const sp = await searchParams;
  const now = new Date();
  const read = await readFeedback(now);
  return <FeedbackReviewView data={read && feedbackReview(read.rows, now, parseSentiment(sp.sentiment))} capped={read?.capped} />;
}
