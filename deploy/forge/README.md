# V19 Code: our own Forgejo server (phase 1)

Phase 1 of [V19 Code](../../docs/product/v19-code.md): a Forgejo server that keeps **standby copies**
(pull mirrors) of V19's GitHub repositories, so V19 can keep working if GitHub is down or the account is
locked. GitHub stays the main copy. This server only pulls from it; nothing here pushes to GitHub.

Cost: $0. It runs on the Oracle Always Free VM that `deploy/server` uses (Ubuntu, Arm, 4+ GB memory).
The same files work for a customer who wants their own server.

## Start it

```bash
cp env.example .env                  # FORGE_HOST, with DNS already pointing here
docker compose up -d
docker compose exec -u git forgejo forgejo admin user create --admin \
  --username v19-admin --email <owner email> --random-password
```

Sign in, create the organization `v19`, then create an access token for `v19-admin` with
`write:repository` (for setting up mirrors) and keep it in the password manager, never in the repo.

**Sharing the VM with `deploy/server`.** That stack's Caddy already owns ports 80 and 443. Start only
Forgejo (`docker compose up -d forgejo`) and give that Caddy a site block for `FORGE_HOST` that proxies
to this container. Ask in the "Move off Vercel gradually" work before changing its Caddyfile, since every
server deploy re-sends it.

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
