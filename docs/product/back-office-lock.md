# Back office lock

The founder console (`/founder`), the admin pages (`/admin`) and their APIs (`/api/founder`, `/api/admin`) are V19's own back office. They are locked in five layers. The hidden address is only the outermost one; the passkey is the real lock.

Code: `lib/backOffice/` (pure rules in `backOfficeKernel.ts` and `passkeyKernel.ts`, server gate in `backOfficeGate.server.ts`, unlock flows in `stepUp.server.ts`), `proxy.ts`, `app/api/back-office/route.ts`, `components/backOffice/BackOfficeLock.tsx`. Tests: `lib/backOffice/__tests__`. Migration: `20261207010000_back_office_lock`.

## Layers

1. **Private entrance.** `/founder`, `/admin`, `/back-office` and their APIs return the site's ordinary 404 page unless the browser came through `https://visionxixlabs.com/<secret>/founder` (or `/<secret>/admin/...`), which sets a signed, HttpOnly, `__Host-` cookie for 30 days and redirects to the real page. `<secret>` is `BACK_OFFICE_PATH_SECRET` (32–128 letters, digits, `-` or `_`), or, when that is unset, a 40-character value derived from `NEXTAUTH_SECRET`. A weak value is refused and everything stays hidden. This hides the doors from scanners; it is **not** what keeps an attacker out.
2. **Network allow list (optional).** `BACK_OFFICE_IP_ALLOWLIST` (comma-separated addresses or CIDR ranges). Other networks get the 404 even with the entrance cookie. An invalid list fails closed.
3. **Owner sign-in.** Only a signed-in account whose email is in `ADMIN_EMAILS` passes. Checked on the server for every page (founder and admin layouts) and every API (`founderContext`, `requireAdmin`, `statusAdmin`, `/api/cron-health`). Anyone else gets a 404, not "access denied".
4. **Passkey step-up.** Even the owner must confirm with a passkey (Touch ID, Face ID, Windows Hello or a security key; user verification required). The unlock is a signed cookie bound to the owner email and the browser, valid for `BACK_OFFICE_STEP_UP_MINUTES` (default 30, at most 120). Founder and admin APIs are also refused by `proxy.ts` without a valid unlock. "Lock now" ends it at once.
5. **Rate limits, audit and alerts.** Every check is rate limited per network address (shared across servers), and every attempt is written to the audit log: `back_office.access` (granted or refused, with reason, surface, address and a browser fingerprint hash), `back_office.step_up`, `back_office.recovery_code`, `back_office.passkey_added`, `back_office.passkey_removed`. The owner gets an email when a signed-in non-owner reaches the entrance, a passkey or code check fails, a recovery code is sent or used, or a passkey is added or removed (noisy kinds at most once an hour).

Passkeys store only the public key and a signature counter (`BackOfficePasskey`); one-time challenges and codes are stored as keyed hashes and used once (`BackOfficeChallenge`).

## Cron and webhooks

`/api/cron/*` now needs `Authorization: Bearer <CRON_SECRET>` in `proxy.ts` (constant-time compare; no secret configured means every call is refused) before the route's own check. Six cron routes that used to run without a check when `CRON_SECRET` was unset now fail closed, and `releaseops-autonomous-tick` no longer accepts the secret as a `?secret=` query value. Webhooks (`/api/webhooks/*`) keep their paths, because Stripe, GitHub and incident tools are configured with them; each verifies the sender's signature and that is their lock.

## Getting in

- **Normal way in:** sign in at visionxixlabs.com, open the account menu in the cockpit and choose **Back office** (shown only to owners). Unlock with your passkey. Founder emails (ops watchdog, weekly report, health watch) link through the entrance too, but only when sent to an owner address.
- **First time:** there is no passkey yet, so the unlock screen offers **Send a one-time code** to the owner email. Enter it, then add a passkey under **Passkeys and lock** (`/back-office`). From then on the passkey is required.
- **Lost passkey:** the unlock screen still offers the emailed code as recovery. Once a passkey exists, recovery also needs the authenticator app code when two-step sign-in is on, and it emails an alert. Set `BACK_OFFICE_RECOVERY=off` to allow passkeys only.
- **Locked out completely** (no passkey, no email, or the entrance is unknown): in Vercel → Project → Settings → Environment Variables, read or set `BACK_OFFICE_PATH_SECRET` (the entrance is `https://visionxixlabs.com/<value>/founder`), remove `BACK_OFFICE_IP_ALLOWLIST` if your network changed, and set `BACK_OFFICE_RECOVERY` to anything other than `off`; then redeploy. Removing a passkey from the database (`UPDATE "BackOfficePasskey" SET "revokedAt" = now() WHERE "email" = '<owner>'`) brings back the first-time email code.
- **Rotating the entrance:** set a new `BACK_OFFICE_PATH_SECRET` (for example `openssl rand -base64 48 | tr '+/' '-_' | tr -d '='`). Old entrance cookies stop working at once. Rotating `NEXTAUTH_SECRET` also ends every entrance cookie and unlock.

## Who tried to get in

The Passkeys and lock page (`/back-office`) shows the owner a picture of the last 7 days of `back_office.*` audit rows beside the passkey list (`lib/backOffice/accessActivity.ts`, pure; read by `accessActivity.server.ts`):

- one line for the last 24 hours: quiet (green dot), or how many attempts were refused from how many networks and how many recovery codes replaced a passkey (amber; red when someone else signed in, a recovery code replaced a passkey, or three or more refusals);
- an hour-by-hour strip of allowed and refused attempts for the last 24 hours;
- Needs a look: signed-in non-owners, failed passkey or code checks (in plain words, for example a passkey counter that went backwards), too many tries, recovery codes used while a passkey exists, newest first;
- each network that knocked, with attempts, refusals and why; and every change to the lock (passkeys added or removed, codes used).

Visits the proxy hides before the page runs (no entrance cookie) are only in the server log, not the audit log, so they are not counted here. If the audit log can't be read the panel says so; the lock itself is unaffected.

## What this does not claim

A hidden address is defense in depth only. The protection that matters is the owner check plus the passkey, with short unlocks and an audit trail. V19 does not claim any certification for this.
