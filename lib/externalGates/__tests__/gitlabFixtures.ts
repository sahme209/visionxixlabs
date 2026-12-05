/** A GitLab Deployment webhook body for a deployment waiting on approval (shape from GitLab's webhook docs). */
export const blockedEvent = (over: Record<string, unknown> = {}) => ({
  object_kind: "deployment", status: "blocked", deployment_id: 15, deployable_id: 796, environment: "production",
  project: { id: 30, web_url: "https://gitlab.example.com/acme/web", path_with_namespace: "acme/web" },
  commit_url: "https://gitlab.example.com/acme/web/-/commit/279484c09fbe69ededfced8c1bb6e6d24616b468", commit_title: "Ship checkout",
  user: { username: "dana" }, ...over,
});
