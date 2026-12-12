# Live truth: is the service really serving what V19 deployed?

V19 knows which commit it deployed last to each environment. Live truth asks the running service which commit it is actually serving, and shows the two side by side.

It answers a question deploy teams ask after a "successful" deploy: did the new version actually go live? Sometimes a deploy reports success but the old pods keep serving, a cache or CDN keeps the old build, a manual hotfix went out around the pipeline, or a rollback happened outside V19.

## Set it up (cockpit)

1. Open **Watch** in the cockpit and add the service, if it isn't there yet: a repository deployed to an environment.
2. Under **Live truth**, choose **Set version address** for that service.
3. Enter an HTTPS address that names the commit being served, for example `https://api.example.com/version`.
   - V19 reads the body. It accepts a JSON field named `commit`, `commitSha`, `sha`, `gitSha`, `revision` or `version` (nested up to three levels), or exactly one commit hash in plain text.
   - Or enter a header name, such as `x-commit-sha`, and V19 reads only that header.
4. Save. Roles that may apply changes can set, change or remove the address. Every change is written to the audit log (`live_truth.source_saved`, `live_truth.source_removed`).

The address follows the same rules as Watch checks:

- HTTPS on the standard port, public hosts only.
- The address is resolved again before every read, so it can never reach a private network.
- Redirects are not followed.
- At most 16 KB of the body is read, and nothing else from the answer is kept.

## Read it (desktop)

Open **Deployments → Runs → Live truth**. Each watched service shows one of four answers, with the commit V19 deployed and the commit the service reports:

| Answer | Meaning |
|---|---|
| Serving what V19 deployed | The service answers the commit of V19's last successful deploy there. |
| Still serving the release before | The service answers the commit of the deploy before that one. The new release has not taken over. |
| Serving a different commit | The service answers a commit that was not V19's last deploy there. Something changed it outside V19, or V19's deploy has not reached it. |
| Not known | V19 can't say which commit is being served. |

Services that need attention are listed first. **Check now** reads the address again, at most once a minute per service.

An answer is "Not known", never a match, when:

- the address did not answer, timed out or answered with an error
- the answer named no commit, or more than one
- the last answer is older than fifteen minutes
- the last answer came before the release went live
- V19 has no successful deploy there yet

## Behind it

- A background run reads every address every five minutes (`/api/cron/live-truth`, CRON_SECRET; `V19_LIVE_TRUTH=off` turns it off).
- Each reading is kept for 30 days, together with the release V19 said was live at that moment.
- The first reading that differs for a release is written once to the audit log (`live_truth.mismatch`).
- Code:
  - kernel: `lib/watch/liveTruth.ts` (pure)
  - storage and runs: `lib/watch/liveTruthStore.ts`
  - reading the address: `lib/watch/liveTruthProbe.ts`
- Routes: `/api/control/live-truth` (cockpit) and `/api/desktop/live-truth` (desktop sessions only).
- Migration `20261207200000_live_truth` must be applied to production with the deploy.
- Migration `20261208000000_live_truth_reading_at` adds the index the 30-day prune uses; apply it the same way. A failed prune never fails a run.

## Where else it shows (December 12, 2026)

Views that reason from "what V19 deployed" now say when the service answers something else:

- **Compare environments**: a "serving" line per environment that has a version address; a mismatch makes the verdict "Check before promoting".
- **What a rollback won't undo**: one line on the rollback confirm (desktop and cockpit) when the service answers another commit than V19 deployed.

Both read stored readings only (`servingNow`), never probe on their own, and say nothing when there is no version address or no usable reading.

## What it does not do

- Live truth never changes anything. It does not roll back or redeploy.
- A match means the service *says* it serves that commit. V19 does not inspect the running build itself.
