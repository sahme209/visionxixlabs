---
page_title: "v19_config Data Source - V19"
subcategory: ""
description: |-
  The workspace's environments, plain configuration variables (secret references stay unresolved) and deployment checks.
---

# v19_config (Data Source)

The workspace's environments, plain configuration variables (secret references stay unresolved) and
deployment checks, read from `GET /api/v1/config`. Needs an API key with the `config:read` scope.

## Example Usage

```terraform
data "v19_config" "workspace" {}

output "production_environments" {
  value = [for e in data.v19_config.workspace.environments : e.slug if e.tier == "prod"]
}

output "blocking_checks" {
  value = [for c in data.v19_config.workspace.checks : c.key if c.mode == "blocking" && c.enabled]
}
```

## Schema

### Read-Only

- `checks` (Attributes List) Deployment checks. See below.
- `environments` (Attributes List) Environments. See below.
- `variables` (Attributes List) Configuration variables. See below.

### Nested Schema for `environments`

- `change_window_json` (String) Change window and freezes as JSON, or empty when none.
- `name` (String) Display name.
- `slug` (String) Environment slug.
- `tags` (List of String) key:value tags.
- `tier` (String) Tier, for example prod.

### Nested Schema for `variables`

- `environment` (String) Environment slug when scope is environment.
- `key` (String) Variable name.
- `scope` (String) workspace, environment or set.
- `set` (String) Variable set slug when scope is set.
- `value` (String) Plain value (secrets are references, never resolved).
- `version` (Number)

### Nested Schema for `checks`

- `enabled` (Boolean)
- `key` (String) Check key.
- `kind` (String) Check kind.
- `mode` (String) blocking or advisory.
- `name` (String) Display name.
- `spec_json` (String) Check settings as JSON.
- `stage` (String) Release stage.
- `version` (Number)
