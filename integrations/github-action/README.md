# V19 governed deploy

Start a deployment through [V19](https://visionxixlabs.com) from a GitHub Actions workflow. V19 applies
the same checks it applies in the desktop app and the cockpit: change windows and freezes, branch
policy, deployment checks, change tickets and approval by a second person for exactly this commit.
The action waits for that approval and for the result, and fails the job unless the deployment
succeeded. Every step is recorded in the workspace audit log.

```yaml
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: visionxixlabs/v19-deploy-action@v1
        with:
          api-key: ${{ secrets.V19_API_KEY }}
          environment: production
          change-ticket: CHG-1042 # only when the environment asks for one
```

## Before you start

1. In V19, create an API key with the `deploy:request` scope (**Control → API keys**). The key acts
   as the person who created it, and that person can never approve their own deployment.
2. Add it to the repository or environment secrets as `V19_API_KEY`.
3. Connect the repository and create the environment in V19. The repository must be one V19 already
   deploys.

## Inputs

| Input | Default | What it does |
|---|---|---|
| `api-key` | required | V19 API key with `deploy:request`. |
| `environment` | required | V19 environment slug, for example `production`. |
| `repository` | this repository | `owner/name` to deploy. |
| `ref` | the branch or tag this run is on | Branch or tag to deploy. |
| `ref-kind` | from the run | `branch` or `tag`. |
| `change-ticket` | empty | Change ticket number, when the environment requires one. |
| `wait-for-approval` | `true` | Wait while people approve in V19, or stop with an error. |
| `wait-for-completion` | `true` | Wait for the result and fail unless it succeeded. |
| `timeout-minutes` | `60` | Longest wait for approval and for the deployment. |
| `poll-seconds` | `15` | Time between checks. |
| `idempotency-key` | run id | Makes retries return the same deployment. Re-running a job never deploys twice. |
| `endpoint` | `https://visionxixlabs.com` | Change only for a self-hosted V19. |

## Outputs

`deployment-id`, `status`, `conclusion`, `workflow-url` and `approval-request-id`.

## How waiting works

When the deployment needs approval, V19 opens an approval request for the exact commit and answers
`deploy_approval_required`. The action prints the request, then asks again with the same
Idempotency-Key until people approve it in V19 or the timeout passes. Asking again never creates a
second deployment. Any other refusal, such as a freeze, stops the job straight away with V19's reason.

There is no emergency bypass through the API, and the action has no way to approve anything.

## Requirements

bash, curl and jq, which GitHub-hosted Linux, macOS and Windows runners include. On self-hosted
runners install jq first.
