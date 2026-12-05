# V19 Code: our own Forgejo server (phase 1)

Phase 1 of [V19 Code](../../docs/product/v19-code.md): a Forgejo server that keeps **standby copies**
(pull mirrors) of V19's GitHub repositories, so V19 can keep working if GitHub is down or the account is
locked. GitHub stays the main copy. This server only pulls from it; nothing here pushes to GitHub.

Cost: $0. It runs on the Oracle Always Free VM that `deploy/server` uses (Ubuntu, Arm, 4+ GB memory).
The same files work for a customer who wants their own server.

## Start it

On the Oracle VM, beside the website stack in `/opt/v19` (the normal case):

```bash
cp env.example .env                  # FORGE_HOST, with DNS already pointing here
./enable-on-server.sh                # starts Forgejo, adds sites/forge.caddy to the website's Caddy, reloads it
docker compose exec -u git forgejo forgejo admin user create --admin \
  --username v19-admin --email <owner email> --random-password
```

Forgejo is its own compose project (`v19-forge`) on the website stack's network, so website deploys never
stop or remove it, and the website never needs it: with no file in `/opt/v19/sites` Caddy serves only the
website. `./enable-on-server.sh off` removes the site file and stops Forgejo; its data volume stays.

On a machine of its own, use its bundled HTTPS instead: `docker compose --profile standalone up -d`.

Sign in, create the organization `v19`, then create an access token for `v19-admin` with
`write:repository` (for setting up mirrors) and keep it in the password manager, never in the repo.

## Make the standby copies

```bash
export FORGE_URL=https://code.visionxixlabs.com FORGE_TOKEN=...   # the token above
export GITHUB_READ_TOKEN=...   # only for private repos: a fine-grained, read-only (contents:read) token
node scripts/forge/mirror-github.mjs sahme209/visionxixlabs sahme209/v19-deploy-sandbox          # dry run
node scripts/forge/mirror-github.mjs sahme209/visionxixlabs sahme209/v19-deploy-sandbox --apply  # create
```

Each copy is private, refreshes every 10 minutes, and copies code only (no issues, pull requests or
releases; those stay on GitHub for now). The script never overwrites an existing repository that is not
a mirror.

A copy that exists but is empty (its first sync failed) is reported as refused, not as done: delete it
and run the script again.

## Keep a copy of every build action (phase 3)

```bash
node scripts/forge/mirror-actions.mjs           # dry run: lists every `uses:` action in .github/workflows
node scripts/forge/mirror-actions.mjs --apply   # needs an admin token: creates one public organization per action owner
```

Each action is mirrored under its own owner and name (`actions/checkout` becomes `<server>/actions/checkout`)
and refreshes from GitHub every 8 hours. With `DEFAULT_ACTIONS_URL: self` (set in `docker-compose.yml`) the
server's own runners fetch actions from these copies, so workflows need no edits and a GitHub outage cannot
stop a build. Rehearsed December 5, 2026: all 15 actions mirrored on a test server, then a workflow using
`actions/checkout` (by tag and by commit) and `actions/cache` ran green on a runner with no route to github.com.
Before relying on it, check once on the real server that runners can fetch the copies while
`REQUIRE_SIGNIN_VIEW` is on (the test server had it off).

## Check they are fresh

```bash
node scripts/forge/check-standby.mjs --require v19/visionxixlabs --require v19/v19-deploy-sandbox
```

Fails when a copy is missing or more than 60 minutes old (the phase 1 gate). In V19, connect the server
under **Repositories → Self-hosted Git server** with a read-only token; the **Standby copies** list there
uses the same rules.

## What this is not

- Not a move off GitHub. Changing which copy is the main one needs Samir's explicit yes (phase 3 for the
  sandbox repo, phase 5 for the main repo).
- No CI yet: Forgejo Actions stay off until phase 3.
