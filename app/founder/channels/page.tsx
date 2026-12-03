import { ChannelQualityView } from "@/components/founder/ChannelQuality";
import { readChannelQuality } from "@/lib/founder/founderChannels";

export const dynamic = "force-dynamic";

/** Which sign-up channels bring paying customers. The layout has already checked that the viewer is the founder. */
export default async function FounderChannelsPage() {
  return <ChannelQualityView data={await readChannelQuality()} />;
}
