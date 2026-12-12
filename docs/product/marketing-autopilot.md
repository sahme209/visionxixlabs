# Marketing autopilot (founder console)

**Why:** recurring, mechanical work that Claude threads used to do by driving a browser (posting on
LinkedIn, X, Instagram and DEV three times a week) now runs on V19's own backend with V19's own AI,
at no extra cost, so it keeps working without a Claude membership. Claude stays for building.

## How it works

- **Where:** `/founder/marketing` (founder only). Queue, preview, schedule, channels, history, and a
  list of every recurring job and who runs it now (`lib/founder/recurringWork.ts`).
- **Schedule:** Tue, Thu, Sat at 1:23 PM New York time by default; DEV articles on Saturdays.
  The hourly cron `/api/cron/marketing-autopilot` drafts each slot up to 36 hours ahead and sends due posts.
- **Content:** only from V19's records: the reviewed product cards (`public/marketing/cards/`, served
  from the public repository), the curated changelog, the published films and reviewed DEV article
  outlines (`lib/founder/marketing/topics.ts`). The template writer costs nothing.
- **V19 AI:** rewords drafts within the same facts. Either `V19_AI_URL` (any OpenAI-compatible server
  such as Ollama on the free Oracle VM) or the free GitHub Actions worker
  `.github/workflows/v19-ai-worker.yml`, which runs V19's fine-tuned weights
  (`hf.co/visionxixlabs19/v19-ai-4b-gguf:Q4_K_M`) in Ollama every 4 hours, pulls jobs from
  `/api/v19-ai/jobs` and posts answers back. It proves who it is with GitHub's OIDC token (only this
  workflow on main is accepted), so there is no shared secret. A rewrite is used only if it passes
  every check; otherwise the template goes out.
- **Checks before anything is sent** (`honesty.ts`): no SOC 2/compliance claims, no SLA/uptime
  promises or guarantees, no invented customers or numbers (every number must appear in the facts),
  no superlatives, no upvote asks, never Optum, UnitedHealth or Change Healthcare, hashtag and length
  limits, "sample data" with any product screen, no links on X. A post with an issue waits for the founder.
- **Modes:** "auto" (clean posts go out on their own) or "review" (every post waits for Approve).
  The founder can edit, approve or skip any post, pause everything, or run now.
- **Sending:** official APIs only. LinkedIn `rest/posts` (+ image upload) only as the Vision XIX Labs company page (a non-organization author is refused; no member scopes are requested; never a personal profile);
  X `2/tweets` text only, with an OAuth 2.0 user token that renews itself (OAuth 1.0a keys from the environment still work for older apps); Instagram API with Instagram Login (container,
  then `media_publish`; JPEG cards); DEV `api/articles`. A post is saved as "sending" before it is
  sent; a timeout or 5xx is recorded as "outcome unknown" and never retried. Missed slots older than
  6 hours are skipped, not posted late. A run starts sends only in its first 70 seconds; posts it
  had no time for go back to draft or approved (audit `marketing.post_deferred`) and the next run
  sends them. A send that stops with an error is "outcome unknown" and the rest still go out. A
  direct V19 AI rewrite starts only when the run still has 60 seconds for it.
- **Keys:** pasted in the page, encrypted with `FIELD_ENCRYPTION_KEY` in the founder document
  `marketing-credentials`, never shown again. `MARKETING_*` environment variables take precedence.
- **Cost:** LinkedIn, Instagram and DEV are free. X is about 1.5 cents per text post; Samir approved
  text posts with a hard cap of $2 a month (2026-12-06).
- **Audit:** `marketing.*` AuditLog rows (drafted, published, failed, unknown, lapsed, deferred, V19 AI rewrite
  used/refused, settings and channel changes). Published and failed posts show on Done automatically.

## Connecting channels (one-time, by Samir)

| Channel | What is needed |
|---|---|
| DEV | dev.to → Settings → Extensions → generate an API key. |
| Instagram | Meta developer app with "Instagram API with Instagram Login", add @v19changesafety as tester, generate a long-lived token; user id from the token tool. |
| LinkedIn | The "Page Publisher" developer app already has the Community Management API. Add the redirect URL `https://visionxixlabs.com/api/founder/marketing/oauth/linkedin/callback`, save its client ID, secret and `urn:li:organization:111610834` on the page, then press **Connect LinkedIn**. Tokens last 60 days; the page shows the date and a Reconnect button. |
| X | console.x.com app for @v19changesafety: Read and write, Web app, callback `https://visionxixlabs.com/api/founder/marketing/oauth/x/callback`, credits within the $2/month cap. Save its OAuth 2.0 client ID and secret, then press **Connect X**. Apps made from December 1, 2026 have no OAuth 1.0a keys. |

When a channel is connected here, remove it from Claude's "V19 marketing posts" scheduled task so it
is not posted twice.


## Connect buttons (OAuth)

X and LinkedIn sign in with OAuth 2.0: `/api/founder/marketing/oauth/[channel]/start` (founder only, one-time state + PKCE verifier in a 10-minute httpOnly cookie) and `/callback` (checks state, swaps the code, stores the token encrypted in `marketing-credentials`). The hourly run renews tokens within 10 minutes of expiry and saves the new ones before use, because X rotates its refresh token. Audits: `marketing.channel_signed_in`, `marketing.channel_connect_failed` (reason only, never a token).

## Hacker News picks (December 12, 2026)

The hourly marketing cron also saves Hacker News picks once each weekday from 12:00 UTC (7 AM ET), replacing the Claude scheduled task. It asks the free HN search API (hn.algolia.com) for stories from the last 36 hours on deployment, rollback, audit, CI/CD and AI-agent topics, ranks them by discussion and age (`lib/founder/marketing/hnPicks.ts`), keeps the top five with a suggested angle, and stores them in the founder doc `hn-picks`. /founder/marketing shows them. V19 never posts or comments on Hacker News; a person decides. Titles mentioning Optum, UnitedHealth or Change Healthcare are dropped. Audit `marketing.hn_picks_ready` / `marketing.hn_picks_failed`.
