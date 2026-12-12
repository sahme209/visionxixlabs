# Moving visionxixlabs.com from Vercel to our own server

The hidden copy at `next.visionxixlabs.com` runs on the AWS website server (us-east-2,
`16.58.197.106`). This page is the whole switch, in order: what must be true first, the steps,
how to check the result, and how to go back. Each step names who does it.

Nothing here happens without **Samir's explicit yes** for the DNS change. `server-production`
also needs a second approver in V19, and that approver is not the person who starts the deploy.

## Before the day

| Must be true | How to check |
|---|---|
| It is **2026-12-21 or later**. AWS was added as a subprocessor on 2026-12-07 with 14 days' notice. | Trust Center → Subprocessors (`/trust`) |
| The hidden copy has had **7 clean days**. | The "V19 server health" workflow is green for the whole week (every 30 minutes, `next.` and `staging.`). |
| The server runs what main runs. | Release the newest green main commit to `server-staging`, then to `server-preview` (V19 app → Deployments → Deploy). |
| The settings come from V19, not Vercel (recommended, not required). | The repository variable `V19_SERVER_SETTINGS_SOURCE` is `v19`, after a `compare` run showed nothing missing or different (see README). |
| The server has its own AI key. | On Vercel the AI gateway signs in with Vercel's own short-lived token, which a server never gets. Each server release warns "AI_GATEWAY_API_KEY is not in the settings" when the key is missing; that warning must be gone (add the key to the website settings in Vercel or V19). |
| The AWS account has headroom. | The account's $20/month spend limit pauses everything when reached, the website included. Before the switch, raise the limit (e.g. to $25) or confirm forecast spend is well under it. |

**One day before (Claude, in Chrome on Samir's Mac):** at Website.com → DNS panel, set the TTL of
the root `A` record and the `www` `CNAME` to 300 seconds. Going back then takes minutes.

## The switch

1. **Turn Vercel's scheduled jobs off** (Vercel → project → Settings → Cron Jobs → Disable). Scheduled
   jobs must run on exactly one host, and the server takes them over in step 3.
2. **Set the repository variables** (GitHub → Settings → Secrets and variables → Actions → Variables):

   | Variable | Value |
   |---|---|
   | `V19_SERVER_PRODUCTION_HOSTS` | `visionxixlabs.com` |
   | `V19_SERVER_REDIRECT_HOSTS` | `www.visionxixlabs.com, next.visionxixlabs.com` |
   | `V19_SERVER_PRODUCTION_URL` | `https://visionxixlabs.com` |
   | `V19_SERVER_CRON_ENABLED` | `true` |
   | `V19_SERVER_HEALTH_HOSTS` | `visionxixlabs.com www.visionxixlabs.com staging.visionxixlabs.com` |

   `www.` and `next.` then answer with a permanent 308 redirect to `https://visionxixlabs.com`, the
   same as Vercel does for `www.` today, so search engines and sign-in cookies see one address.

   From now on `server-preview` refuses. Only `server-production` deploys to the production slot.
3. **Release to `server-production`** in the V19 app, with the commit staging already runs. The second
   approver approves it in V19. The release writes the new web addresses into the server's Caddy,
   restarts Caddy, and starts production with scheduled jobs on. Vercel still serves visitors at this
   point, because DNS hasn't changed.
4. **Change DNS** (Website.com DNS panel, with Samir's yes): root `A` → `16.58.197.106`, and replace
   the `www` `CNAME` with an `A` record → `16.58.197.106`. Publish.
5. **Wait for the certificate.** Caddy asks Let's Encrypt for `visionxixlabs.com` and `www.` as soon as
   they point at the server. It retries on its own within minutes. If there is still no certificate
   after 10 minutes, run the "V19 server health" workflow once by hand with
   hosts `visionxixlabs.com www.visionxixlabs.com` to see the error, then restart Caddy on the server
   (`cd /opt/v19 && docker compose restart caddy`).
6. **Switch website analytics** from Vercel Web Analytics to V19 Hosting's Analytics tab. The hosting
   thread owns this step. Until it lands, Vercel's analytics script on the server posts to an address
   only Vercel answers, so page views go uncounted but nothing breaks.

## Check

- `https://visionxixlabs.com/api/status` and `https://www.visionxixlabs.com/api/status` report
  `operational` with a valid certificate.
- Sign in with Google and with email works on `visionxixlabs.com`. Sign-in uses `NEXTAUTH_URL`,
  which step 3 set.
- A desktop download link answers (not 503).
- The next run of a scheduled job shows up in the server's cron logs
  (`docker compose logs cron --tail 50`) and nowhere on Vercel.
- `https://www.visionxixlabs.com/pricing` answers 308 to `https://visionxixlabs.com/pricing`.
- The 30-minute health watch now checks the live addresses (`V19_SERVER_HEALTH_HOSTS`, step 2); it
  follows the `www.` redirect and still checks that host's own certificate.

## Going back

DNS is the only switch visitors notice, so going back is the reverse of steps 4 and 1:

1. Website.com: root `A` → `216.198.79.1` (Vercel) and `www` `CNAME` → Vercel's target again.
2. Set `V19_SERVER_CRON_ENABLED` to `false` and turn Vercel's Cron Jobs back on.
3. Set `V19_SERVER_PRODUCTION_HOSTS` back to `next.visionxixlabs.com`, empty
   `V19_SERVER_REDIRECT_HOSTS` and `V19_SERVER_HEALTH_HOSTS`, and set `V19_SERVER_PRODUCTION_URL` back
   to `https://next.visionxixlabs.com`. The next `server-staging` or `server-production` release puts
   them on the server and removes the redirects.

Vercel stays fully deployed until the server has been the live site for 14 clean days. Only then:
move Neon's billing from the Vercel Marketplace to Neon directly, and cancel Vercel (Samir's yes).
