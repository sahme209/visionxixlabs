# V19 Runner: run your tests on your own server

Last reviewed: 2026-12-06

V19 can run a repository's tests on a server you rent instead of GitHub Actions. GitHub keeps storing the code. V19 decides which commits run, the runner tests them, and V19 posts the result on GitHub as the commit status `v19/tests`. The V19 merge check counts `v19/tests` like any other test, so a failing run blocks the merge in V19 and, once required in branch protection, on github.com too.

## Set it up

1. Add a server under **Hosting → Add server**. For a machine that only runs tests, add `--runner-only` to the install command it shows. That mode starts no Caddy and opens no ports. From agent 0.7.2 such a machine also reports its real size (architecture, memory, disk) every minute; earlier versions stopped each cycle at the missing proxy, so the server row kept the facts from when it was first added.
2. Under **Runners** (`/control/runners`), choose **Run test jobs here** on that server and set its CPU and memory limits for jobs. Only owners and admins can do this.
3. Add `.v19/ci.json` to the repository:

```json
{
  "image": "node:24-bookworm",
  "timeoutMinutes": 45,
  "packages": ["jq"],
  "steps": [
    { "name": "Install dependencies", "run": "npm ci", "timeoutMinutes": 15 },
    { "name": "Test", "run": "npm test" }
  ]
}
```

- `image` must be an official Node.js image on Debian (`node:24`, `node:24-bookworm-slim`, optionally pinned with `@sha256:`). Alpine images are refused because the runner needs `setpriv` and the `node` user (uid 1000) to drop root.
- You can have up to 20 steps. Each step has its own timeout of at most 60 minutes, and no step can run longer than the job's `timeoutMinutes`.
- `packages` lists up to 20 Debian packages (for example `jq`) the runner installs with apt before the first step, as root and before any of your code runs. GitHub's hosted runners come with many tools preinstalled; the Node.js image has `git`, `curl`, `gpg` and `openssl`, so list anything else your tests call. The install's time counts toward the job.
- `env` holds plain settings only: names in capitals, values without line breaks. Secrets aren't supported. Don't put them in the file.

## Change the test steps from V19

You don't need to edit `.v19/ci.json` by hand. Under **Runners → Test steps**, choose a repository. V19 reads the file from the default branch at its current commit and shows the image, the run limit, the packages and every step. You can add, change, reorder and remove steps, or press **Let the Agent set this up** and ask in plain words, for example "Add a type check and a lint step". The Agent only adds steps (a step with the same name replaces the old one) and never puts keys or tokens in a command. The editor checks the result with the same rules the runner uses before it lets you save.

**Open pull request** never writes to the default branch. It creates a new branch `v19/test-steps-<time>` from the exact commit you were looking at, commits the new file there and opens a pull request that lists what changed. Because the runner reads `.v19/ci.json` from each commit, that pull request is tested **with its own new steps**, and the V19 merge check applies to it like any other change. Review and merge it in V19 under **Pull requests**.

- Only people who may apply changes can open the pull request; everyone else can read the steps.
- If the file changed on GitHub since you opened it, nothing is written and you're asked to reload.
- If GitHub doesn't confirm a write, V19 says so instead of retrying, so you never get two pull requests.
- Settings in `env` are kept as they are; change them on GitHub.
- Audit event: `ci.pipeline_change_proposed` (repository, pull request number, branch, base commit, step names, whether the Agent suggested steps).

## Which commits run

- Every new head of a pull request **from a branch of the same repository** runs (opened, reopened, new commits, marked ready).
- Every push to the **default branch** runs.
- **Pull requests from forks never run on your server.**
- Each commit is tested once. If a pipeline is invalid, V19 records a failed job and the status says why.

## What a job can and can't do

- It runs in a fresh container on its own Docker network (`v19-ci`, bridge `v19ci0`). It can't reach the hosting network, Caddy's admin API or V19 databases on the same machine. The install script blocks the cloud metadata address (169.254.0.0/16) from that bridge at every boot.
- All Linux capabilities are dropped except the five needed to hand `/work` to uid 1000. `no-new-privileges` is set. Every step runs as uid 1000 with CPU, memory, process-count and time limits.
- The job never gets the Docker socket, the agent's credential, a GitHub token or any V19 secret. V19 gives the runner a GitHub download link that works for a few minutes and only for that commit.
- `/cache` is a volume shared by jobs on the same server, used for the npm cache. It's what makes the second run fast.
- The container is removed when the job ends.

## Status, logs and cancel

- **Runners** lists every job with its time. Open a job to see its steps and the last 200 KB of its log.
- People who may apply changes can **Cancel** a job. A queued job stops at once. A running job stops within about 3 seconds.
- Each job shows how long it **waited for a runner** and how long it **ran**, so you can tell a busy runner from slow tests.
- **Newer commit wins.** When a pull request gets a new head, V19 cancels that pull request's queued job for the older commit and asks a running one to stop (about 3 seconds). The job reads "stopped because a newer commit was pushed" and its `v19/tests` status says the same. Default-branch jobs are never stopped this way.
- **Order.** A free runner takes pushes to the default branch first, then pull requests, oldest first. With one runner and a suite of about 12 minutes, plain first-in-first-out would leave a release waiting behind every open branch.
- A runner that stops reporting for 3 minutes loses its job (`timed_out`). A job no runner picks up within 6 hours is cancelled. Either way the status on GitHub says why.
- Audit events: `ci.runner_configured`, `ci.job_finished`, `ci.job_cancel_requested`, `ci.pipeline_change_proposed`.
- If GitHub refuses the status because the V19 GitHub App hasn't been granted **Commit statuses: read and write**, the job still runs and shows in V19. It is marked "not shown on GitHub yet".

## Speed against GitHub

After a job finishes, V19 looks up the GitHub Actions workflow runs for the same commit. It takes the slowest one that passed, measured from created to last updated, which includes waiting for a machine. If any run on that commit was cancelled, failed or timed out, GitHub did less work there than V19 did, so V19 shows no comparison for that commit instead of an unfair one (skipped runs are ignored). Runners shows the two times side by side, plus the median over recent passing runs. V19's time also counts from the push, so both include the queue. If V19 is slower, the page says so.

The **Pipeline speed** card (cockpit Runs, desktop Deployments → Runs → Speed) shows the same repository's V19 runner tests under GitHub's numbers once a job has passed: median push to result, split into waiting for a runner and running, and the comparison on commits both systems timed. It shows nothing until then.

## Cutover for V19's own repository

Plan for `sahme209/visionxixlabs`, at $0:

1. **Machine.** An Oracle Always Free Arm VM `v19-runner` (3 OCPU, 18 GB, 100 GB disk, Ubuntu 24.04, Ashburn), created by the Oracle retry workflow next to the website server. Install with `--runner-only`, then switch it on under Runners with 3 CPUs and 14,336 MB.
2. **Pipeline.** `.v19/ci.json` in this repository mirrors GitHub's "Typecheck + Vitest" job: install, the compiler test plus type check (8 GB heap), and the full Vitest run. It installs `jq`, which the gate and template tests call. A dry run of this pipeline on a local x86 runner (3 CPUs, 12 GB, empty npm cache) took about 11.5 minutes: install 1m 45s, type check 37s, Vitest 8m 21s. That run found three differences from GitHub's machines, now handled: `jq` is missing from the Node.js image, bash started from a test read `/etc/bash.bashrc` (the runner now sets `SHLVL=1`), and terminal colour codes hid the step markers. GitHub's runs of the same job took a median of 57 minutes on release days, 8 minutes of which was running and the rest waiting for a machine. The Arm VM has not run it yet; its first week gives the real numbers.
3. **Side by side for one week.** Both GitHub Actions and V19 run on every pull request and every push to main. Nothing about branch protection changes. Each day, compare the results and the times on the Runners page. Investigate any test that passes on one and fails on the other. For example, the runner tests a source download, not a git checkout, so tests that read git history behave differently.
4. **Switch the required check.** Once a week of runs agree, Samir does two clicks with his passkey:
   - approve the V19 App's Commit statuses permission, if not done already;
   - in the main branch rules, add `v19/tests` as a required check and remove "Typecheck + Vitest".

   Admin bypass stays as it is. Protection is never weakened: one required test check is swapped for another.
5. **Stop the duplicate GitHub run.** Then change `test.yml` so the Vitest and type-check jobs run only on `workflow_dispatch`. GitHub stays available as the fallback. The build, desktop, Windows, macOS and release workflows stay on GitHub, because the free runner is Linux Arm only and Mac builds need Apple hardware.
6. **Rollback.** Put "Typecheck + Vitest" back as the required check and restore the triggers in `test.yml`. This takes one click and one revert.

Idle reclaim: Oracle can reclaim an Always Free VM that stays under about 20% CPU for 7 days. Every pull request and every push to main runs the full suite, which keeps the runner busy on working days. If the repository goes quiet for a week, a light scheduled job may be needed.

## Limits

- Linux only. The first runner is Arm64 (aarch64), so native modules must ship Arm64 builds or compile.
- One job at a time per runner. More runners in the same workspace share the queue.
- Logs keep the last 200 KB. Job containers don't get a TTY, cron or services such as Postgres yet.

## A runner that is only on while tests wait (December 6, 2026)

A machine rented by the hour should not test every pull request: a busy repository would use a month's hours in
a day. Under Runners each server now has a **Tests** choice:

- **Pull requests and the main branch** (the default): every pull request head and every push to main.
- **Newest commit on the main branch only**: pull requests are left to GitHub (V19 does not queue them, so no
  `v19/tests` status appears on them), and when several pushes to main wait, the newest replaces the older
  waiting ones (their status says a newer commit is tested instead). A job that already runs finishes.

If one server is set to the first choice and another to the second, pull requests are still queued and nothing on
main is replaced.

A scheduler can ask V19 whether work waits before it starts a machine:
`GET /api/hosting/agent/ci/waiting` with the server's credential returns `{ waiting }`. It reads only.

### Our own setup on AWS

`deploy/aws/create-ci-runner.sh` (run once in AWS CloudShell) creates the stack `deploy/aws/ci-runner.yaml`:

- one machine with 4 CPUs and 16 GB (Arm, not a burstable type), started only when `waiting` is above 0. It is a
  spot machine where the account allows spot, and an on-demand machine where a spot request is refused. An AWS
  Free plan account cannot run it at all: AWS refuses spot there and also refuses to start any machine type that
  is not Free Tier eligible (the largest eligible one has 2 CPUs and 8 GB), so the account has to be on the paid
  plan. A dry run does not show this; only a real start does;
- a scheduler (`deploy/aws/ci-runner-starter.py`, a Lambda function, once a minute) that counts the machine's
  hours itself, because AWS billing data arrives up to a day late. At the month's hours (22 on spot) nothing starts
  and a running machine is terminated. Hours are spread over the month (an even share per day plus 2 hours);
- the machine turns itself off after 6 idle minutes and is terminated after 75 minutes whatever happens;
- the runner's V19 credential lives encrypted in Parameter Store, so each new machine is the same V19 server.
  Test containers cannot read the machine's AWS role (metadata hop limit 1 and the `v19ci0` firewall rule).

Worst-case cost: $1.68 a month. On spot that is (maximum price $0.068 + public address $0.005 + disk $0.0033) x
22 hours. On demand the script divides $1.68 by today's list price plus the same extras and uses the whole
hours that result (about 10), so there are fewer runs for the same money.
Not covered yet: a spot interruption during a job ends that job as "the runner stopped reporting" and it is not
retried; each machine starts cold (no dependency cache), so a run includes a full install.

## Runway

The top of Control → Runners draws every test run at true time, waiting on top and running on its runner's lane, and any run opens to the second. See `docs/product/runway.md`.

## Agent runs

A server that runs test jobs can also run commands for the V19 Agent on its own branches (off by default, per server). They are stored apart from test jobs and never post `v19/tests`. See `docs/product/agent-sandbox-runs.md`.
