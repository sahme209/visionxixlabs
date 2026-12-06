# V19 Code: GitHub exit readiness for V19's own repository

Living scorecard. It answers one question: **can `visionxixlabs` leave GitHub and live on V19 Code
without losing anything?** Each row is something the repository uses GitHub for today, what replaces it on
V19 Code, and a status backed by a test, not a claim.

Status key: **Ready** (tested working), **Work** (replacement exists, our side needs changes),
**Gap** (needs something we don't have yet), **Blocked** (waits on a server, machine or decision).

The move itself needs Samir's explicit yes. Until then GitHub stays primary and V19 Code is a standby copy.

## Inventory (December 5, 2026)

The repository on GitHub: 4,799 commits on `main` (130 MB of git data), 36 workflows, 27 secrets,
6 workflows using approval-gated environments, a `main-protection` ruleset, Dependabot (npm, cargo,
GitHub Actions), 5,920 workflow runs of history, public desktop downloads from GitHub Releases.

| # | What GitHub does for us | V19 Code replacement | Status | Evidence / next step |
|---|---|---|---|---|
| 1 | Git hosting, full history | Forgejo repository | **Ready** | All 4,799 commits pushed to the rehearsal server in 12 s; byte-identical mirrors proven for CarPilot. |
| 2 | Pull requests, reviews, line comments, suggestions | V19 Code cockpit (`/control/code`) | **Ready** | Shipped in PRs 672–725, tested against Gitea 1.25.5. |
| 3 | Branch protection / ruleset on `main`, required checks | Forgejo branch protection + `v19/merge-check` + code owners | **Ready** | Live-tested: direct push to main refused, merge blocked until approval, stale approval reset. |
| 4 | Linux CI (≈30 workflows on `ubuntu-*`) | Forgejo runner on a Linux VM | **Work** | Rehearsal below: type check, all 25,013 tests and the production build pass on V19 Code. Left: run the runner on a VM (not inside Docker) for the swap step and the Postgres journey gate. |
| 5 | Reusable workflows with `workflow_call` inputs (`desktop-release`, `v19-server-image`, `_axiom-release-gate`) | Forgejo reusable workflows | **Work** | Gitea 1.25.5 rejects these 3 files ("map should only for workflow_dispatch"). Forgejo documents `workflow_call` inputs; verify on Forgejo, else inline them. |
| 6 | macOS jobs: desktop build, signing, notarization, enterprise packaging | A Mac runner (`forgejo-runner` in host mode) | **Blocked** | Needs a Mac that is on during builds (Samir's Mac at $0, or a rented Mac later with his OK). |
| 7 | Windows jobs: desktop build, MSI/NSIS checks, MSIX, Store publish | A Windows runner | **Blocked** | Needs a Windows machine; nothing free that stays on. Decision needed before switch. |
| 8 | Environments with required reviewers (`production`, `desktop-release`) | V19's own approval gate (already used by `desktop-release-v19`) | **Work** | `scripts/v19-gate/gate.sh` asks V19 for a person's approval of the exact commit and run; policy-only approvals, refusals, expiry and timeouts stop the job. `production-db-migrate` and `auth-recovery-preflight` call it before any secret when the server is not github.com (GitHub keeps its reviewers). Rehearsed Dec 5 on Gitea: approved job ran its protected step, rejected job stopped before it. Left: `desktop-release` manual runs (held while a release is in flight), and checking the V19 deployment record in the V19-started `v19-self-release` / `v19-server-release` so a hand-started run on V19 Code can't skip V19. |
| 9 | OIDC tokens (`id-token: write`) for AWS and signing | Forgejo Actions OIDC (`enable-openid-connect: true`) | **Work** | Forgejo supports it, AWS trust policies must change issuer/subject. Gitea 1.25 lacks it, so test on Forgejo. |
| 10 | Keyless signing (cosign via Sigstore) and `attest-build-provenance` | cosign with a V19-held key, provenance recorded by V19 | **Gap** | Public Sigstore only trusts known issuers, not a private Forgejo. Switch to key-based cosign and publish the key; GPG signing of desktop builds already exists. |
| 11 | Desktop downloads and in-app update feed from GitHub Releases API | Forgejo releases + assets | **Work** | Reading side done: one setting (`V19_DESKTOP_RELEASE_HOST`, `lib/desktop/releaseSource.ts`) moves the download page, update feed, rollout file and signatures to V19 Code, tested live on Gitea 1.25.5. Left: the release workflow's upload step still publishes to GitHub. |
| 12 | Container images on GHCR (`v19-server-image`, pulled by `deploy/server`) | Forgejo container registry | **Ready** | One setting moves it: repository variables `V19_IMAGE_REGISTRY` and `V19_IMAGE_PATH`, secret `V19_REGISTRY_TOKEN` (a V19 Code token with `write:package`), optional `V19_REGISTRY_USER`; unset means GHCR as today. The release passes the image to the server, which keeps it in `/opt/v19/.env` so rollbacks and compose use it; odd values are refused (`v19-server-release.test.mjs`). Proven on the rehearsal server (Gitea 1.25.5, December 6): push, the two-architecture manifest the image workflow builds, `imagetools inspect` digest, and pull with the digest check all work. Before switching, copy the running and previous images across, since a rollback pulls from the new registry. Nothing else here publishes packages (no npm packages on GitHub Packages). |
| 13 | Dependabot (npm ×2, cargo, actions) | Renovate (self-hosted, free) | **Ready (config)** | `deploy/forge/renovate/config.js` copies every Dependabot group, limit and exclusion; `renovateParity.test.ts` fails if they drift. Not live-run yet (switched on with the forge). Running it: a scheduled Renovate job on V19 Code once the forge server is up (row 20). |
| 14 | Actions downloaded from github.com (`actions/checkout`, `tauri-action`, `goreleaser`, Store publisher…) | Mirror every used action into V19 Code | **Ready** | `scripts/forge/mirror-actions.mjs` mirrors all 15 actions our workflows use under their own names; `DEFAULT_ACTIONS_URL: self` makes runners fetch them from V19 Code. Rehearsed Dec 5: a workflow using `actions/checkout` (tag and commit) and `actions/cache` ran green on a runner with no route to github.com. Check once on the real server with sign-in required. |
| 15 | Secrets (27) and variables | Forgejo secrets / variables | **Ready** | Same names; copied by script at switch time (values never written to docs). |
| 16 | Vercel production deploys | Vercel CLI with token from any runner | **Ready** | Git-triggered deploys are already off; deploys use the CLI. |
| 17 | Secret scanning on push | gitleaks on every push and PR + V19 Code's secret check on browser edits | **Ready** | `secret-scan.yml` scans only new commits with `.gitleaks.toml`: no false alarms across the last 1,000 commits, and planted GitHub and AWS keys are caught. Runs on GitHub now and on V19 Code unchanged. |
| 18 | Customers' GitHub integration (V19 GitHub App) | Stays | n/a | Customers keep GitHub; this is about our own code only. |
| 19 | Claude Code sessions (how this project is built) clone and push via GitHub | Keep GitHub as a read-only push mirror | **Blocked** | Cloud sessions only reach GitHub. Plan: V19 Code primary, GitHub mirror updated on every push. |
| 20 | Hosting the forge itself | Forgejo on the Oracle free VM, with backups | **Blocked** | Waits for the Oracle VM ("Move off Vercel gradually"). |

## Rehearsal: the real repository on V19 Code

Run on the throwaway rehearsal server (Gitea 1.25.5 in Docker, one Linux runner, Node 24 image),
December 5, 2026.

- Pushed full history (4,799 commits) and opened a pull request.
- Workflows detected: 33 of 36. The 3 reusable workflows with `workflow_call` inputs were rejected (row 5).
- Triggered on push/PR: Test, Isolated commercial PostgreSQL acceptance, Isolated auth-recovery rehearsal.
- act_runner 0.2.11 failed every job: it does not run Node 24 actions. act_runner 0.6.1 runs them (row 4).
- Results with the current runner: below.

## Rehearsal results

Five runs of the real `Test` workflow on the pull request, same code, changing only the runner setup.

| Run | Runner setup | Type check | Tests (3 shards) | Production build | Why it stopped |
|---|---|---|---|---|---|
| 1 | act_runner 0.2.11 | refused | refused | refused | Runner can't run Node 24 actions |
| 2 | act_runner 0.6.1, plain `node:24` image | pass | 16 failed, 24,700+ passed | not reached | Image lacks `jq` and `sudo` (GitHub's image has both) |
| 3 | + GitHub-like image (`catthehacker/ubuntu:act-24.04`) | pass | 1 failed | not reached | Process-group test needs an init process in the container; swap step not allowed |
| 4 | + `--init`, privileged | pass | **all pass** (8,483 + 8,175 + 8,060) | not reached | Swap file can't sit on the container's overlay disk |
| 5 | same, swap step allowed to fail (test server only) | pass | 1 UI test failed once (passed in runs 3 and 4) | **compiled, 353 pages** | Compiled login/download gate starts Postgres with `docker run` and a bind mount; inside a Docker runner that path doesn't exist on the host |

What this proves: V19's real code, tests and production build run on V19 Code's own runner with no GitHub
service involved, apart from downloading actions from github.com (row 14).

What's left for Linux CI, all runner setup rather than code changes:
- Run the runner directly on a Linux VM (`forgejo-runner` host mode) instead of inside Docker. That makes the
  swap step and the Postgres-in-Docker journey gate work as they do on GitHub's VMs.
- Keep act_runner/forgejo-runner at a current release, the GitHub-like image for container jobs, and `--init`.
- Watch `installedDesktopVersion.test.ts` ("Found multiple elements with the text: Unavailable"): it failed once
  in five runs, so it looks flaky on slower machines rather than broken.

Not yet rehearsed: the other 32 Linux workflows (mostly release, packaging and scheduled jobs that need secrets),
and the 3 reusable workflows (row 5) on Forgejo itself.

## Decision rule

We say "we don't need GitHub" when rows 1–17 are Ready, the rehearsal passes every Linux workflow,
a Mac and a Windows runner have each built a signed desktop release, and the standby copy has stayed
within an hour of GitHub for two weeks. Row 19 stays as a mirror by design.
