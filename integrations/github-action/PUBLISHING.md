# Listing the action on GitHub Marketplace

The action and its tests live here (`action.yml`, `deploy.sh`, tests in
`lib/integrations/__tests__/githubDeployAction.test.ts`). GitHub Marketplace lists actions only from
their own public repository, so publishing is a copy plus a few account steps that only the owner can
do.

## Owner steps (once)

1. **Public repository.** Create `visionxixlabs/v19-deploy-action` (public), in the same GitHub
   organization as the Terraform provider. Copy `action.yml`, `deploy.sh`, `README.md` and a
   `LICENSE` (MIT or Apache-2.0) to its root. Marketplace requires exactly one action with its
   metadata file at the root, and the repository must not contain workflow files.
2. **Two-factor authentication** must be on for the account that publishes.
3. **Release.** On the repository page, open the banner offered for `action.yml` (**Draft a
   release**), tick **Publish this Action to the GitHub Marketplace**, accept the Marketplace
   Developer Agreement if asked, choose the categories **Deployment** and **Security**, and publish
   tag `v1.0.0`. Then move a `v1` tag to the same commit so `@v1` keeps working.
4. **Name.** The listing name comes from `name:` in `action.yml` ("V19 governed deploy") and must be
   unique on Marketplace. If it is taken, change it there before the release.

## Listing text

- **Short description** (from `action.yml`): Start a deployment through V19, wait for a second
  person's approval and the result, and fail the job if it does not succeed.
- **About**: the first paragraph of `README.md`.
- Keep the wording honest: the action requests deployments and waits; it never approves them. Do not
  claim certifications V19 does not hold.

## Each later release

Change and test the action here, copy the files to the public repository, publish `v1.x.y` and move
the `v1` tag. A change to inputs that breaks existing workflows needs `v2`.
