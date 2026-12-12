import { MarketingAutopilot } from "@/components/founder/MarketingAutopilot";
import { readFounderDoc } from "@/lib/founder/founderDocs";
import { CHANNEL_IDS, CHANNELS } from "@/lib/founder/marketing/channels";
import { CHANNEL_FIELDS, readChannelKeys } from "@/lib/founder/marketing/credentials.server";
import { MARKETING_DOC, previewNext, readMarketingState, xPostsInMonth } from "@/lib/founder/marketing/queue";
import { featureTopics } from "@/lib/founder/marketing/topics";
import { CHANGELOG } from "@/lib/marketing/changelog";
import { isOAuthChannel } from "@/lib/founder/marketing/oauth";
import { isEncryptionConfigured } from "@/lib/security/fieldEncryption";
import { jobsByOwner } from "@/lib/founder/recurringWork";
import { HN_PICKS_DOC, readHnPicks } from "@/lib/founder/marketing/hnPicks";

export const dynamic = "force-dynamic";

/** Marketing autopilot. The layout has already checked that the viewer is the founder. Keys are never sent to the page. */
export default async function FounderMarketingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const now = new Date();
  const [doc, keys] = await Promise.all([readFounderDoc(MARKETING_DOC).catch(() => null), readChannelKeys().catch(() => null)]);
  const hn = await readFounderDoc(HN_PICKS_DOC).catch(() => null);
  const state = readMarketingState(doc?.document ?? null);
  const channels = CHANNEL_IDS.map((id) => ({
    ...CHANNELS[id], connected: !!keys?.keys[id], source: keys?.source[id] ?? null,
    oauth: isOAuthChannel(id), state: keys?.status[id].state ?? "none", tokenExpiresAt: keys?.status[id].tokenExpiresAt ?? null, renews: keys?.status[id].renews ?? false,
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
      hnPicks={hn ? readHnPicks(hn.document) : null}
      oauthResult={oauthResult(one(sp.connected), one(sp.oauth_error))}
    />
  );
}

/** The message after returning from X or LinkedIn sign-in. Only known channel names and reasons are shown. */
function oauthResult(connected?: string, error?: string): { tone: "ok" | "error"; text: string } | null {
  const label = (c: string) => (c.startsWith("x") ? "X" : c.startsWith("linkedin") ? "LinkedIn" : null);
  if (connected && label(connected)) return { tone: "ok", text: `${label(connected)} is connected. Posts there will go out on the schedule.` };
  if (!error || !/^(x|linkedin)_[a-z0-9_]{1,40}$/.test(error)) return null;
  const who = label(error) ?? "The channel";
  const reason = error.replace(/^(x|linkedin)_/, "");
  const text = reason === "declined" ? `${who} sign-in was cancelled. Nothing changed.`
    : reason === "app_missing" ? `Save the ${who} app's client ID and secret first, then press Connect.`
    : reason === "state_mismatch" ? `The ${who} sign-in link expired or was opened twice. Press Connect again.`
    : `${who} did not accept the sign-in (${reason.replace(/_/g, " ")}). Check the app's callback URL and press Connect again.`;
  return { tone: "error", text };
}
