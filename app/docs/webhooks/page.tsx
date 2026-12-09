import type { Metadata } from "next";
import { Callout, DocFooterNav, DocHeader, DocSection } from "@/components/docs/DocPrimitives";
import { WEBHOOK_EVENT_KINDS } from "@/lib/webhooks/webhookEventKinds";
import { MAX_ATTEMPTS } from "@/lib/webhooks/computeWebhookRetry";

export const metadata: Metadata = {
 title: "Webhooks — V19 Documentation",
 description: "Receive signed V19 events, verify their signature, and understand retries and address rules.",
 alternates: { canonical: "/docs/webhooks" },
};

const VERIFY = `import { createHmac, timingSafeEqual } from "node:crypto";

// rawBody: the exact request body bytes, before JSON parsing.
export function verifyV19Webhook(rawBody: string, headers: Headers, secret: string): boolean {
  const timestamp = headers.get("x-vxl-timestamp") ?? "";
  const signature = headers.get("x-vxl-signature") ?? "";
  // Refuse old deliveries so a captured request can't be replayed later.
  if (!/^\\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac("sha256", secret).update(\`\${timestamp}.\${rawBody}\`).digest();
  const given = Buffer.from(signature, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}`;

export default function WebhooksDocsPage() {
 return <>
  <DocHeader kicker="Workspace · Integrations" title="Receive signed events."
   summary="Owners and admins add endpoints on Control → Webhooks. V19 posts a JSON event for each subscribed kind, signs it with the endpoint's secret, and retries failures." />
  <DocSection id="events" kicker="01" title="Events">
   <p>Subscribe an endpoint to the events it needs, or to all of them:</p>
   <ul className="list-disc space-y-1 pl-5 text-zinc-400">{WEBHOOK_EVENT_KINDS.map((k) => <li key={k}><code>{k}</code></li>)}</ul>
   <p>Choose <strong>Send test</strong> to deliver a <code>webhook.ping</code> event and see the response under recent deliveries.</p>
  </DocSection>
  <DocSection id="verify" kicker="02" title="Verify every delivery">
   <p>Each request carries these headers: <code>X-VXL-Event-Id</code> (unique per event; use it to ignore duplicates), <code>X-VXL-Event-Type</code>, <code>X-VXL-Timestamp</code> (Unix seconds), <code>X-VXL-Attempt</code> and <code>X-VXL-Signature</code>.</p>
   <p>The signature is the hex HMAC-SHA256, keyed with the endpoint&apos;s signing secret, of the timestamp, a full stop and the raw body: <code>{"{timestamp}.{body}"}</code>. Compute it over the exact bytes you received, compare in constant time, and refuse timestamps more than five minutes old.</p>
   <pre tabIndex={0} className="overflow-x-auto rounded-lg border border-white/10 bg-black/30 px-4 py-3 text-xs leading-relaxed"><code>{VERIFY}</code></pre>
   <Callout variant="info" title="The secret is shown once">The signing secret appears only when you create the endpoint. If you lose it, create a new endpoint and remove the old one.</Callout>
  </DocSection>
  <DocSection id="retries" kicker="03" title="Retries">
   <p>Answer with any 2xx status within 10 seconds to acknowledge. V19 retries a delivery that times out, can&apos;t connect, or gets a 5xx, 408 or 429 response, up to {MAX_ATTEMPTS} attempts in total, waiting about 30 seconds, 1 minute, 5 minutes, 30 minutes, 1 hour, 6 hours and 12 hours between them. Other 3xx and 4xx responses are final. V19 never follows redirects, so point the endpoint at its final address.</p>
  </DocSection>
  <DocSection id="addresses" kicker="04" title="Which addresses are accepted">
   <p>Endpoints must use HTTPS on port 443, or a port above 1023, and must not contain a user name or password. V19 refuses loopback, private, link-local, carrier-grade NAT, benchmarking, documentation and other special-use addresses, including IPv6, IPv4-mapped, NAT64, 6to4 and Teredo forms, and checks where a host name points before every delivery, so a public name that resolves to an internal address is refused too.</p>
  </DocSection>
  <DocSection id="chat" kicker="05" title="Send events to Discord, Google Chat or Slack">
   <p>Paste a channel&apos;s incoming-webhook address as the endpoint: a Discord channel webhook (<code>https://discord.com/api/webhooks/…</code>), a Google Chat space webhook (<code>https://chat.googleapis.com/v1/spaces/…/messages</code>) or a Slack incoming webhook (<code>https://hooks.slack.com/services/…</code>). V19 recognizes these addresses and posts a short message in the tool&apos;s own format instead of the JSON event: the event name, what it means, and the repository, environment, service, commit, reason and person when the event has them. Discord mentions such as @everyone are never triggered. Discord and Google Chat delivery is in preview and hasn&apos;t been tested against a real channel yet.</p>
   <p>Retries and automatic switch-off work the same as for any endpoint. Choose <strong>Send test</strong> to see a test message in the channel. The webhook address works like a password for posting to that channel, so treat it as one.</p>
  </DocSection>
  <DocSection id="health" kicker="06" title="Webhook health">
   <p>Owners and admins see <strong>Webhook health</strong> at the top of Control → Webhooks when something needs a look. It names a webhook that V19 switched off after it failed deliveries in a row (fix the receiver, then choose <strong>Send a test</strong>: a delivered test switches it back on), one that is close to being switched off, events V19 retried and then gave up on in the last 7 days together with the receiver&apos;s last answer, and a receiver whose usual reply takes more than 5 seconds over at least 10 delivered events. When you have webhooks but none of the working ones receives <code>security.alert_raised</code>, it says security alerts reach email only. Each line opens that webhook with its recent deliveries.</p>
   <p>Test deliveries are not counted. The panel only reads: it never retries, switches on or removes a webhook, and when V19 can&apos;t read the deliveries it stays hidden rather than saying all is well.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}
