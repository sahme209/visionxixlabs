import { MarketingAutopilot } from "@/components/founder/MarketingAutopilot";
import { readFounderDoc } from "@/lib/founder/founderDocs";
import { CHANNEL_IDS, CHANNELS } from "@/lib/founder/marketing/channels";
import { CHANNEL_FIELDS, readChannelKeys } from "@/lib/founder/marketing/credentials.server";
import { MARKETING_DOC, previewNext, readMarketingState, xPostsInMonth } from "@/lib/founder/marketing/queue";
import { featureTopics } from "@/lib/founder/marketing/topics";
import { CHANGELOG } from "@/lib/marketing/changelog";
import { isEncryptionConfigured } from "@/lib/security/fieldEncryption";
import { jobsByOwner } from "@/lib/founder/recurringWork";

export const dynamic = "force-dynamic";

/** Marketing autopilot. The layout has already checked that the viewer is the founder. Keys are never sent to the page. */
export default async function FounderMarketingPage() {
  const now = new Date();
  const [doc, keys] = await Promise.all([readFounderDoc(MARKETING_DOC).catch(() => null), readChannelKeys().catch(() => null)]);
  const state = readMarketingState(doc?.document ?? null);
  const channels = CHANNEL_IDS.map((id) => ({
    ...CHANNELS[id], connected: !!keys?.keys[id], source: keys?.source[id] ?? null,
    fields: CHANNEL_FIELDS[id].map((f) => ({ key: f.key, label: f.label, secret: f.secret, env: f.env })),
  }));
  return (
    <MarketingAutopilot
      state={state}
      version={doc ? doc.version : -1}
      channels={channels}
      preview={previewNext(state, featureTopics(CHANGELOG), now)}
      xPostsThisMonth={xPostsInMonth(state, now)}
      encryption={isEncryptionConfigured()}
      jobs={jobsByOwner()}
      nowIso={now.toISOString()}
    />
  );
}
