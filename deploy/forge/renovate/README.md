# Renovate on V19 Code (replaces Dependabot after the switch)

Dependabot only runs on GitHub. When V19's repository lives on V19 Code, Renovate (self-hosted,
AGPL, free) opens the same weekly grouped dependency PRs there. `config.js` copies the policy in
`.github/dependabot.yml`; a test keeps the two in step.

Not active yet: GitHub stays primary and Dependabot keeps running until Samir approves the switch.

## Run it

Create a bot user `v19-renovate` on V19 Code with write access to the repository and a token, then
run once an hour (a Forgejo Actions cron job or the server's crontab):

```sh
docker run --rm \
  -e RENOVATE_TOKEN -e RENOVATE_GITHUB_COM_TOKEN \
  -e RENOVATE_ENDPOINT=https://code.visionxixlabs.com/api/v1 \
  -e RENOVATE_REPOSITORIES=v19/visionxixlabs \
  -e RENOVATE_CONFIG_FILE=/config.js \
  -v "$PWD/deploy/forge/renovate/config.js:/config.js:ro" \
  ghcr.io/renovatebot/renovate:41
```

Lock files: like Dependabot today, Renovate's PRs then go through the mandatory dependency-fix
workflow, which regenerates locks in CI. Never hand-edit a lock file.
