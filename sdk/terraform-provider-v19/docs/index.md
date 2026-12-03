---
page_title: "V19 Provider"
description: |-
  Read a V19 workspace's environments, variables and deployment checks, and propose policy changes that a second person approves.
---

# V19 Provider

[V19](https://visionxixlabs.com) governs software deployments: every production change is requested,
approved by a second person and recorded. This provider brings a V19 workspace's configuration into
Terraform and lets you keep the workspace policy file in code.

- `data "v19_config"` reads environments, plain configuration variables and deployment checks.
- `resource "v19_policy"` proposes the policy file. The change applies only after a different owner or
  admin approves it in **Governance → Policy as code**. Terraform cannot approve its own change.

Secret variables are references and are never resolved by this provider.

## Example Usage

```terraform
terraform {
  required_providers {
    v19 = {
      source = "visionxixlabs/v19"
    }
  }
}

# Reads V19_API_KEY from the environment.
provider "v19" {}
```

## Authentication

Create an API key in V19 (**Control → API keys** in the cockpit, or **Settings → API keys** in the desktop app) with the `config:read` scope, and add
`policy:propose` if you manage `v19_policy`. Pass it as `api_key` or the `V19_API_KEY` environment
variable. The person who created the key counts as the proposer of any policy change, so they cannot
approve it themselves.

## Schema

### Optional

- `api_key` (String, Sensitive) API key with the config:read scope (and policy:propose for v19_policy). Defaults to `V19_API_KEY`.
- `endpoint` (String) V19 address. Defaults to `V19_ENDPOINT` or `https://visionxixlabs.com`. Set it for a self-hosted V19.
