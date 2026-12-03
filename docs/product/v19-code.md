# V19 Code — our own GitHub-class platform

Living doc. Plan (with the phase diagram): "V19 Code: our own GitHub-class platform, phased plan",
3 December 2026. Earlier reasoning: `docs/product/parity/own-code-hosting-guidance.md`.

## Decision

V19 grows its own code platform on **Forgejo** (open source, GPLv3+, run unmodified as a separate
service and reached only over its API), wrapped in V19's governance. We do not write a Git forge from
scratch. GitHub stays fully supported for customers and stays V19's main home until Samir says yes,
in writing, to moving a repository.

## Full GitHub parity, and where V19 is better

Goal (Samir, 3 Dec 2026): every GitHub feature, done better where it matters to regulated buyers.
V19's edge is one approval rule and one signed audit trail from commit to production, all runnable
inside the customer's network. Name: **V19 Code** (V19 Keel was dropped: keel.sh and Spinnaker Keel
are existing deployment tools).

| GitHub feature | V19 Code | Phase |
| --- | --- | --- |
| Repos, branches, tags, forks, LFS, web editor, blame, signed commits | Forgejo | 1–2 |
| Pull requests, review, suggested changes, CODEOWNERS, rulesets, required checks | Forgejo + V19 approval on protected merges | 2 |
| Orgs, teams, audit log, IP allow list, REST API, webhooks | Forgejo + V19 roles, audit and API | 2 |
| Actions, reusable workflows, artifacts, caches | Forgejo Actions (GitHub-compatible YAML), build once and deploy that digest | 3 |
| Hosted / self-hosted runners | V19 Runner (reuses the Homeport pull agent) | 3 |
| Merge queue | Build; also waits on change windows and error budgets | 4 |
| Packages and container registry | Forgejo packages; only signed, scanned artifacts promote | 4 |
| Issues, Projects, Wiki | Forgejo + V19 Tickets, boards driven by deploy state | 4 |
| Dependabot, code scanning, secret scanning and push protection, SBOM | Renovate, OSV, Semgrep, Gitleaks, Syft; findings gate deploys | 4 |
| Pages | Homeport hosting platform | 4 |
| SSO (SAML/OIDC), SCIM | Forgejo OIDC + V19 sign-in | 4 |
| Larger/GPU runners, Discussions, Gists, advisories, code search | Build/wrap | 5 |
| Copilot review, chat and coding agent | V19 AI, inside the customer's network, agents behind the V19 guard | 5 |
| Codespaces | devcontainers + open-source code-server on the customer's servers | 5 |
| Environments, releases, secrets, attestations, Insights, Marketplace | Already in V19 | done |
| Sponsors | Not relevant to company code | never |
| Mac build machines, app-store signing | Stay on GitHub macOS runners (paid change needs Samir's OK) | later |

## Phases and gates

1. **Standby copy ($0, shipped first).** Forgejo on the Oracle Always Free VM pulls copies of V19's
   repos every 10 minutes. Gate to phase 2: copies stay within 1 hour of GitHub for 2 weeks.
2. **Governed merges ($0).** V19 approval required on protected Forgejo merges; monthly rebuild
   rehearsal from the copy. Gate: the rehearsal's build digest matches GitHub's.
3. **Own runners ($0 on the free VM).** Sandbox repo goes primary on Forgejo, only with Samir's yes.
   Gate: 30 days with no missed release.
4. **Full forge.** Issues linked to Tickets, signed package registry, scanners. V19 Code offered to
   customers as an add-on. Gate: Samir's yes and one paying V19 Code customer.
5. **Primary home.** Main repo moves to Forgejo; GitHub becomes the mirror.

## Phase 1 — what exists now

- `deploy/forge/`: Docker Compose kit (Forgejo, HTTPS, private by default, Actions off).
- `scripts/forge/mirror-github.mjs`: creates pull mirrors of GitHub repos; dry run unless `--apply`;
  never touches a repository that is not a mirror; never writes to GitHub.
- `scripts/forge/check-standby.mjs`: fails when a required copy is missing or older than 60 minutes.
- Cockpit: **Integrations → V19 Code (Forgejo)** (`/control/integrations/forgejo`) connects the server
  and shows **Standby copies**, each pull mirror on the
  connected server with Up to date / Behind / Stale, from `lib/integrations/forgejo/standbyCopy.ts`
  (route `GET /api/dashboard/forgejo-connection/standby-copies`, owner/admin, read-only).
- Demo: `devops_pipeline` step 16.

Not yet live: the Forgejo server itself is started once the Oracle VM from the "Move off Vercel"
work is up. Nothing in phase 1 moves code off GitHub or costs money.

## Phase 2 — merge check (first piece)

V19 posts the commit status **`v19/merge-check`** on the head commit of every open pull request on
the connected Forgejo / Gitea server. Requiring that context in the server's branch protection means
a pull request can't merge into a branch that deploys to a governed environment until V19's rules
pass. The rules are the repository's deploy rules (`BranchEnvironmentPolicy`) whose branch pattern
matches the pull request's target branch, so one definition governs both merge and deploy.

Better than a plain "required reviews" setting:

- An approval only counts on the exact head commit, from someone other than the author; dismissed or
  stale approvals never count, and a reviewer's latest review wins (a later "request changes" blocks).
- A change-ticket rule (CHG / INC / REQ number in the title, description or a label) is enforced
  before merge, not only at deploy time.
- Required tests use the same `requiredCheckNames` as deploys; V19's own status is never counted.

What it is not (yet): a separate click-to-approve step in V19, code-owner review, or freeze and
change-window checks at merge time (those still gate the deploy).

Pieces:

- Kernel `lib/integrations/forgejo/mergeCheck.ts` (pure; closed-union reasons, description ≤ 140 chars).
- Client `lib/integrations/forgejo/forgejoMergeCheckClient.ts`: reads open pull requests, reviews and
  the head commit's statuses; the only write is `POST /repos/{owner}/{repo}/statuses/{sha}`, and only
  when the verdict changed. Needs a token with repository write access; a read-only token gets
  "can read but can't post statuses" and nothing else changes.
- Runner `lib/integrations/forgejo/forgejoMergeCheckRun.ts`: every Forgejo repository registered in V19
  on the connected server; one audit event (`forgejo.merge_check.posted`) per posted verdict.
- Triggers: cockpit **Integrations → V19 Code → Merge check → Check now**
  (`POST /api/dashboard/forgejo-connection/merge-checks`, owner/admin, same-origin) and the cron
  `/api/cron/forgejo-merge-checks` every 5 minutes.
- Register a Forgejo repository in the desktop app: **Settings → Repositories**, provider **V19 Code
  (Forgejo / Gitea)**, with its https:// address.
- Demo: `devops_pipeline` step 17.
