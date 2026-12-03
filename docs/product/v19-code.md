# V19 Code — our own GitHub-class platform

Living doc. Plan (with the phase diagram): "V19 Code: our own GitHub-class platform, phased plan",
3 December 2026. Earlier reasoning: `docs/product/parity/own-code-hosting-guidance.md`.

## Decision

V19 grows its own code platform on **Forgejo** (open source, GPLv3+, run unmodified as a separate
service and reached only over its API), wrapped in V19's governance. We do not write a Git forge from
scratch. GitHub stays fully supported for customers and stays V19's main home until Samir says yes,
in writing, to moving a repository.

## Build, wrap or leave

| GitHub area | V19 | Phase |
| --- | --- | --- |
| Git hosting, PRs, issues, packages, Actions-compatible CI | Wrap Forgejo | 1–4 |
| Branch protection tied to deploy approvals, secrets, releases with evidence | Build (much already in V19) | 2 |
| Runners | Build our own (reuse the Homeport pull-agent idea) | 3 |
| Security scanning | Wrap open-source scanners, gate deploys on findings | 4 |
| AI review, cross-host code search | Build on V19 AI | 5 |
| Codespaces, Marketplace, social features | Leave | never |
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
