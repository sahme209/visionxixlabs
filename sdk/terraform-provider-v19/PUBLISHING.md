# Publishing terraform-provider-v19 to the Terraform Registry

Everything the registry needs is in this folder. What is left are account steps that only the owner
can do. Nothing here publishes anything by itself.

## What is ready

| Registry requirement | Where |
|---|---|
| Plugin Framework provider, protocol 6 | `main.go`, `internal/provider` |
| Registry address `registry.terraform.io/visionxixlabs/v19` | `main.go` (`ServeOpts.Address`) |
| Docs in the registry layout | `docs/index.md`, `docs/data-sources/config.md`, `docs/resources/policy.md` |
| Manifest declaring protocol 6.0 | `terraform-registry-manifest.json` |
| Release build: zips per platform, `SHA256SUMS`, detached GPG signature, manifest | `.goreleaser.yml` |
| Tag-triggered release workflow | `release/release.yml` (copy to `.github/workflows/release.yml`) |
| Tests, vet and a check of the release config | `.github/workflows/terraform-provider.yml` in the V19 repository |

## Owner steps (once)

1. **Namespace.** The registry namespace is the GitHub account that owns the public repository. The
   provider is addressed as `visionxixlabs/v19`, so the repository must live in a GitHub organization
   named `visionxixlabs`. If that name is not available, pick the organization name first and change
   `ServeOpts.Address`, the `source` in the docs and the examples to match before the first release.
2. **Public repository.** Create `visionxixlabs/terraform-provider-v19` (public; the registry requires
   the name `terraform-provider-<name>` and lowercase). Copy this folder's contents to its root and
   `release/release.yml` to `.github/workflows/release.yml`.
3. **Signing key.** Create a GPG key used only for provider releases (RSA or DSA; the registry does not
   accept ECC keys). Add the private key and its passphrase to the new repository as the secrets
   `GPG_PRIVATE_KEY` and `PASSPHRASE`. Keep a backup of the key: every later release must be signed
   with a key the registry knows.
4. **Registry account.** Sign in to registry.terraform.io with GitHub, add the public ASCII-armored
   key under **User Settings → Signing Keys** for the `visionxixlabs` namespace, then **Publish →
   Provider** and pick the repository. This installs the registry's webhook on the repository.
5. **First release.** Push a tag `v0.1.0`. The workflow builds, signs and creates the GitHub release;
   the registry picks it up within a few minutes.

## Each later release

Change the provider here first (CI runs vet, tests and the release-config check), copy the folder to
the public repository and push a new `vX.Y.Z` tag there. Keep the docs in `docs/` in step with the
schema descriptions in `internal/provider`.

## Wording

The provider proposes policy changes; it never approves them. Keep that true in every description, and
do not describe the registry listing as an endorsement or certification by HashiCorp.
