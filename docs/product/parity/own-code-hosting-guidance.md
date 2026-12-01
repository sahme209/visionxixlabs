# Should V19 own its code hosting? Guidance

Written 1 December 2026 for Samir. Decision taken by Claude under standing approval; revisit when V19 has paying customers.

## What the founder was hearing about

Two well-funded efforts launched GitHub alternatives in 2026:

- **Entire**, the startup of former GitHub CEO Thomas Dohmke, rewrote the Git back end for AI coding agents and launched a forge built around agent output and agentic code review ([GeekWire](https://www.geekwire.com/2026/former-github-ceo-launches-rival-platform-built-for-ai-coding-agents/), [The New Stack](https://thenewstack.io/entire-git-for-agents/), [The Stack](https://www.thestack.technology/former-github-ceo-rewrites-git-backend-for-agent-ready-platform/)).
- **Cursor Origin**, a code-hosting platform from Cursor, launched August 2026 on developer frustration with GitHub ([TechCrunch](https://techcrunch.com/2026/08/18/cursor-capitalizes-on-github-frustration-launches-rival-hosting-platform/)).

Both are funded at hundreds of millions of dollars and still years from GitHub's feature depth. That tells us the opportunity is real, and also that a full forge is not something V19 should build from zero right now.

## Two different dependencies, two different answers

### 1. V19's own dependency on GitHub (our code, our releases)

Today V19's code, CI (GitHub Actions), desktop release signing and the GitHub App all run on GitHub. If GitHub locks the account, has an outage, or changes pricing, V19 cannot ship. Fix this without leaving GitHub:

1. **Continuous mirror** of every V19 repository to a self-hosted Forgejo or Gitea instance we control (a small VM on the AWS account already in use). Push-mirroring is built into both. Cost: one small instance.
2. **Portable pipelines.** Keep release logic in scripts (`scripts/`, `ops/`) that a GitHub workflow only calls. The same scripts must run from a Forgejo Actions runner (Forgejo runs GitHub-Actions-compatible YAML). Test this quarterly by doing one release from the mirror.
3. **Host-independent trust.** Build-once digests, Sigstore signatures and SLSA provenance are already independent of where code lives. Keep signing keys and Apple/Microsoft credentials outside GitHub secrets as the source of truth (stored in a secret manager, injected into whichever runner runs).
4. **Exit runbook**: a written, tested procedure to switch the primary remote to the mirror in under one day.

This removes the single point of failure for roughly the cost of a small server and a few days of work.

### 2. Customers' dependency on GitHub (the product question)

Customers are not asking V19 to host their code. They are asking V19 to make releases safe wherever their code lives. The strongest product position is:

1. **Host-agnostic first.** V19 already reads GitHub, GitLab and Azure DevOps. Add Bitbucket and Gitea/Forgejo so a buyer never has to move code to adopt V19. (Added to the parity backlog.)
2. **V19 Runner.** Our own job runner that executes the customer's Bash/PowerShell/container steps inside their network, so V19 governance does not depend on GitHub Actions minutes or availability. This is the piece that actually removes the GitHub dependency for deployments, and it is also what Octopus (Tentacle/workers) and Harness (delegates) have. (Added to the parity backlog as a top item.)
3. **"V19 Code" later, not now.** A governed code host for regulated buyers (every merge to a protected branch bound to a V19 approval and signed evidence) is a credible future product, built by embedding Gitea (MIT licence) rather than writing a forge. Trigger to start it: three or more paying regulated customers asking to leave GitHub, or a large deal that requires it. Until then, building a forge would pull the team away from the release-safety niche where the money is.

## Decision

Samir confirmed on 1 December 2026: GitHub stays the main integration. Our own pieces are added gradually, and dependencies come off only after customers arrive. Everything below is additive.

- Now: mirror + portable pipelines + exit runbook for V19 itself; host-agnostic connectors and V19 Runner for customers.
- Later (gated on demand): V19 Code on embedded Gitea.
- Not doing: writing a Git server or forge from scratch.
