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
- Cockpit: **Repositories → Self-hosted Git server → Standby copies** lists each pull mirror on the
  connected server with Up to date / Behind / Stale, from `lib/integrations/forgejo/standbyCopy.ts`
  (route `GET /api/dashboard/forgejo-connection/standby-copies`, owner/admin, read-only).
- Demo: `devops_pipeline` step 16.

Not yet live: the Forgejo server itself is started once the Oracle VM from the "Move off Vercel"
work is up. Nothing in phase 1 moves code off GitHub or costs money.
