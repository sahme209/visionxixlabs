# V19 releases its own desktop app

_Last reviewed: 3 December 2026_

V19 now starts and governs its own desktop releases. This is step 1 of moving release orchestration off GitHub. GitHub still provides the build machines, and the GitHub workflow stays as a fallback until the V19 path has shipped a release.

## What runs, step by step

You start a release from the V19 desktop app: **Deployments → Deploy**, environment **desktop-release**, source **tag** `desktop-vX.Y.Z`. V19 applies the environment's rules and starts `.github/workflows/v19-desktop-release.yml` at that tag, with the four inputs it sends every workflow target.

| # | Step | Where | Same as the GitHub-only release? |
|---|------|-------|-----------------------------------|
| 1 | V19 environment rules (change window, freeze, branch and version rules) | V19 | New |
| 2 | The tag is a stable desktop tag, the commit V19 checked is the one the tag points at | wrapper preflight | New |
| 3 | The commit is on `main` and every CI run on it passed (waits up to 40 minutes for CI still running) | wrapper preflight | New |
| 4 | Validate release identity: manual start at the exact tag, tag = desktop package version, tag commit = run commit | `desktop-release.yml` | Unchanged |
| 5 | CycloneDX SBOM with source-bound provenance | `desktop-release.yml` | Unchanged |
| 6 | Builds for macOS Apple silicon, macOS Intel, Windows x64, Linux x64; macOS signed, notarized, stapled and Gatekeeper-checked; Windows installed-QA | `desktop-release.yml` | Unchanged |
| 7 | Verify candidate bytes, write the candidate manifest, attest build provenance | `desktop-release.yml` | Unchanged |
| 8 | Refuse an existing public release or tag of the same name | `desktop-release.yml` publish | Unchanged |
| 9 | Re-verify every candidate file against the manifest | `desktop-release.yml` publish | Unchanged |
| 10 | **Approval: a person approves this exact candidate** | **V19** (was: GitHub environment reviewer) | Moved |
| 11 | GPG-sign every file and SHA256SUMS, verify each signature against the published public key | `desktop-release.yml` publish | Unchanged |
| 12 | Create the release as a draft, upload, check every uploaded digest, then publish | `desktop-release.yml` publish | Unchanged |
| 13 | Record the outcome (succeeded or failed) on the V19 approval request | V19 | New |

`desktop-candidate` runs steps 1 to 7 and stops: nothing is signed with the release key or uploaded.

Step 3 only counts runs GitHub started for the push of that exact commit to `main`. If GitHub never starts them (it can drop a push event during an incident), the run stops with "No CI ran on <commit> on main" and nothing is built. Re-running does not help: merge the next change to `main`, wait for its CI to pass, move the release tag to that commit (regenerate the Windows reviewed-files manifest in that change), and start a fresh run from V19.

## The approval

When the candidate is verified, the publish job asks V19 (`POST /api/v1/governance/requests`, agent `v19-desktop-release`, action `deploy`, environment `production`). The request names the tag, the source commit, the build run and the SHA-256 of the candidate manifest, which lists every installer's own SHA-256. Approving it approves those bytes.

- Approve or reject it in V19: in the desktop app under **Deployments → Approvals** ("Releases and agent requests waiting for you"), on the web **Agent gateway**, or on the gate for this run in the **run map**. The request summary ends with `(run <id>)`, which is how the run map finds the gate.
- Separation of duties applies: when the workspace has another owner or admin, the person whose API key made the request cannot approve it.
- The job fails closed: no key, an API error, a rejection, an expiry, an active production freeze, or a policy decision that would allow it without a person all stop the release before anything is signed or uploaded.
- The publish job waits up to about 5 hours 45 minutes (GitHub's 6-hour job limit). With no decision by then the job stops; re-run the publish job to ask again. The GitHub environment reviewer it replaces could wait up to 30 days.
- The key is the `V19_DESKTOP_RELEASE_API_KEY` repository secret when set, otherwise `V19_API_KEY`. It needs the `governance:request` scope, which also lets it read the decision on the requests it made. If V19 refuses that read, the gate stops at once instead of waiting until the job times out.

The V19-started publish job runs in the GitHub environment `desktop-release-v19`, which has no GitHub reviewer: V19 is the gate. Starting **Desktop release** by hand on GitHub still runs in `desktop-release` and still waits for its GitHub reviewer. Both paths still require `AXIOM_DESKTOP_PUBLICATION_READY`.

## Set-up in V19 (once)

In V19's own workspace, for repository `sahme209/visionxixlabs`:

1. Environment **desktop-candidate**, workflow target `v19-desktop-release.yml`. No pre-dispatch approval (it publishes nothing).
2. Environment **desktop-release**, workflow target `v19-desktop-release.yml`. No pre-dispatch approval either: the person approves the verified candidate at step 10, so one tap is all it takes, as before.

Before tagging a release, keep doing what the release already needs: bump the version in the five version files, and refresh the Windows reviewed-files manifest for the final tree.

When V19 starts the run, GitHub reports V19's GitHub App (`v19-change-safety[bot]`) as the actor and the dispatch carries V19's `environment` and `commit` instead of `release_tag`. The Windows installed-QA identity check (`scripts/windows_release_acceptance.py`) accepts that only when the run came from `v19-desktop-release.yml` at the same release tag, the environment is desktop-candidate or desktop-release and the commit is the tagged commit; a manual GitHub run still has to be started by the owner with `release_tag`.

## In-app updates (from 0.1.34)

Each release also carries signed update packages: `V19_<version>_<arch>.app.tar.gz` on macOS and a `.sig` beside the Windows and Linux AppImage installers. The build signs them with the update key in the `TAURI_SIGNING_PRIVATE_KEY` repository secret (minisign; the public key is built into the app in `tauri.conf.json`). The verify job hashes them into the candidate manifest, the publish job GPG-signs them like every other file, and a missing update signature stops the release.

Installed apps ask `visionxixlabs.com/api/desktop/updates/...` what to run. The feed reads the published releases and `rollout/desktop-updates.json` in the release repository:

- New releases reach 10% of installs, 50% after 24 hours and everyone after 72 hours. Each install has a stable place in the order.
- The **Desktop update rollout** workflow pauses, resumes, sends a release to everyone, or withdraws it (`pull`, with a reason). A withdrawn release moves its installs back to the newest good release.
- A person can go back one version from Settings → About this app. The app never goes below 0.1.34, the first self-updating release.
- The Microsoft Store edition and `.deb`/`.rpm` installs are updated by the Store and the system package manager, and `updateNotices: false` in a managed policy turns in-app updates off.
- Nothing installs without a click. The founder console shows each release's rollout under V19 releases.

## Step 2: our own build machines (plan only, nothing bought)

Today the only part that still needs GitHub is the build machines. Moving them needs real hardware for macOS, because Apple only allows signing and notarizing on macOS.

| Option | What it is | Cost (list prices, check before buying) | Notes |
|--------|-----------|------------------------------------------|-------|
| A. Keep GitHub-hosted runners | What we use now | $0 while the repository is public | Fine until the repository goes private or we need more control |
| B. Self-hosted runners on our own machines, still started by GitHub | GitHub Actions runner agent on a Mac mini and a small Linux/Windows VM | Mac mini M4 about $600 once; Linux and Windows VMs about $15 to $40 a month each | Smallest change: same workflows, `runs-on` labels change |
| C. Cloud Macs | AWS EC2 Mac (mac2.metal) or a Mac cloud provider | AWS: about $0.65 an hour with a 24-hour minimum per allocation (about $470 a month if kept); Mac cloud providers about $50 to $150 a month | No hardware to look after |
| D. V19's own runner | V19 dispatches the job to its own agent on those machines, no GitHub Actions at all | Hardware from B or C | Final step. Needs a V19 job runner, artifact store and log streaming |

Recommendation: stay on A while the repository is public, then go to B with one Mac mini when we need it, and build D on top of it. Nothing here is bought without Samir's approval.

## Where releases are read from (December 5, 2026)

The /download page, the in-app update feed, the rollout file and update signatures read the release
repository on GitHub by default. Setting `V19_DESKTOP_RELEASE_HOST` to a V19 Code (Forgejo) base URL moves all four to
that server with no other change (`lib/desktop/releaseSource.ts`). The setting must be `https` (plain `http`
only on the local machine); a bad value turns downloads off with a clear note and never falls back to GitHub.
Signatures are only fetched from the configured host's release download path. Tested live against Gitea 1.25.5.
Publishing releases to V19 Code (the release workflow's upload step) is a separate step and still targets GitHub.
