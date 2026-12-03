---
page_title: "v19_policy Resource - V19"
subcategory: ""
description: |-
  The workspace's policy file. Applying proposes the change; it takes effect only after a different owner or admin approves it.
---

# v19_policy (Resource)

The workspace's policy file (rules and release autopilot). Applying proposes the change; it takes
effect only after a different owner or admin approves it in **Governance → Policy as code**. Until then
`status` is `pending`. A rejected or stale proposal shows as drift on the next plan. Removing the
resource leaves the policy in place. Needs an API key with the `policy:propose` scope.

## Example Usage

```terraform
resource "v19_policy" "workspace" {
  # Download the current file from Governance → Policy as code.
  document = file("${path.module}/v19-policy.json")
}

output "policy_status" {
  value = v19_policy.workspace.status
}
```

## Schema

### Required

- `document` (String) The policy file as JSON (kind v19.policy, version 1). Use jsonencode() or file().

### Read-Only

- `id` (String) Always `policy`.
- `request_id` (String) The pending policy change request, or empty when the policy already matches.
- `status` (String) applied, pending, rejected or stale.

## Import

```shell
terraform import v19_policy.workspace policy
```
