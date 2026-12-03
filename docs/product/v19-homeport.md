# V19 Homeport (working name): V19 hosts apps on rented cloud servers

Status: built and proven on Docker, December 3, 2026 (cockpit Hosting pages, build from Dockerfile, previews, live logs, metrics, HTTPS checks). Owner: Samir. Name is a working name ("Homeport"; "Quayside" is the alternative).

## Goal

V19 gets its own hosting layer. A team registers a rented cloud server (Oracle Always Free first; any
Ubuntu VM later), and V19 deploys their apps to it through the same governed environments they already
use (Dev → Staging → Prod): same approvals, freezes, change tickets, promotion and audit. V19 hosts its
own website first; only after that is stable is it offered to customers.

Never home or physical hardware: rented cloud servers only. $0 to run for V19's own site (Oracle Always
Free, Let's Encrypt, GitHub's free runners). No compliance claims (no "SOC 2").

## How it works

1. **Register a server.** In the cockpit (Hosting), an owner or admin adds a server and
   gets a one-time enrollment token (shown once, valid 1 hour).
2. **Install the agent.** One command on the server starts the Homeport agent (a small Node script in a
   container). It trades the enrollment token for its own server credential. V19 stores only a hash.
3. **The agent pulls; V19 never logs in.** The agent asks V19 every 15 seconds what should run. There is
   no inbound SSH and V19 holds no SSH keys or cloud credentials for the server.
4. **Point an environment at the server.** A hosting target says: in environment *staging*, repository
   *owner/app* runs on server *X*, listening on port *3000*, health path */api/status*, domains
   *staging.example.com*.
5. **Deploy as usual.** Deployments → Deploy runs every existing gate. Instead of starting a GitHub
   workflow, V19 records a rollout of the exact image digest CI built for that commit (build-once digest
   is required: hosted deploys always run pinned bytes).
6. **The agent rolls out.** Pull `image@sha256:...`, start the new container next to the old one, wait for
   the health path, switch the HTTPS proxy (Caddy, automatic Let's Encrypt certificates) to it, stop the
   old one. If health fails, the old container keeps serving and the rollout reports failed.
7. **Report back.** Status, the last log lines (bounded, with secret-looking values removed), health and
   server facts (architecture, Docker version, disk, memory). The deployment record in V19 completes from
   that report, so history, DORA metrics, promotion and webhooks work as for any other deploy.
8. **Roll back.** The existing Rollback action redeploys the previous successful digest to the same slot.

## Apps (the Vercel/Render-style layer)

An **app** is one repository V19 hosts, with how to build and run it: build from the repository's
Dockerfile on the server, or run the image CI pushed; port; health path; which V19 secrets it gets;
whether pull requests get previews. It is placed into environments (environment → server → domains).

- **Connect a repository and deploy.** Hosting → New app, or the link
  `/control/hosting/new?repo=owner/name&ref=branch` (opens the existing app's deploy dialog when the
  repository is already hosted). "Create and deploy" runs a governed deploy straight away.
- **Build from source.** The agent downloads that exact commit as a tarball through V19 (the GitHub token
  never reaches the server), builds it with Docker and reports the image id. A promotion or redeploy of
  a commit that already ran healthy on that server reuses the image without rebuilding.
- **Previews per pull request.** A signed GitHub `pull_request` webhook deploys `<app>-pr-<n>` on the
  preview server with no secrets; closing the pull request removes it. Fork pull requests never build.
- **Live logs.** Build, rollout and app output stream to the cockpit (1.5-second polling, search,
  filter, download). "Follow live output" asks the agent to stream the running app for 2 minutes.
- **Metrics.** Server CPU, memory and disk plus per-app CPU and memory, kept 48 hours.
- **Domains and HTTPS.** Every slot gets a working `<slot>.<ip-dashed>.sslip.io` address before any DNS
  exists. The agent checks each domain's certificate and reports issuer and expiry.
- **Promotion and rollback.** Each environment card offers "Promote to <next>" with the same commit;
  each earlier successful deployment offers Roll back, which reuses its exact image.

## Settings and secrets

- Plain configuration variables of the environment are sent with the rollout (as today for workflows).
- Secrets: the app lists which V19 secrets (Services → Secrets) it receives. They are decrypted only for
  the agent of the server running that environment and become environment variables
  (`db-password` → `DB_PASSWORD`). Previews get none. A file on the server
  (`/opt/v19-hosting/env/<slot>.env`) still works for values kept outside V19.

## Domains and TLS

The cockpit shows the DNS record to create (A record to the server's public IP) and checks whether the
domain already points there. Caddy obtains and renews certificates automatically.

## V19 on V19 (dogfooding) and the Vercel move

The "Move off Vercel gradually" thread owns the Oracle server and today deploys over SSH
(`v19-server-release.yml`, `deploy/server`). Homeport does not change that path. Once Homeport passes its
own tests on the server, V19's staging slot moves to a Homeport target, then the hidden production copy.
Production DNS still changes only with Samir's explicit yes.

## Steps

1. Done (PR 668): this plan; data model, agent API and governed-deploy integration; agent script;
   cockpit page; docs; demo scenario.
1b. Done (December 3): apps, build from Dockerfile, previews per pull request, live logs, metrics,
   HTTPS checks, encrypted secret delivery, cockpit app pages and new-app wizard. Proven end to end on
   real Docker with Caddy (local TLS): build and serve, promote without rebuild, preview open/close,
   failed health check keeps the old version, rollback in about 2 seconds, agent restart adopts
   running containers.
2. Desktop: Settings → Environments shows each environment's hosted apps (server, online state,
   domains, last rollout) read-only, with a link to the cockpit. Deploy and Rollback already work from
   Deployments. Adding servers stays in the cockpit because the install token is shown once.
3. Run the agent on the Oracle server next to the current setup; move V19 staging to it.
4. Custom build commands without a Dockerfile (buildpacks); autoscaling across servers.
5. Offer to customers (only after V19's own site has run on it stably).
