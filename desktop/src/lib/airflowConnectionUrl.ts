/** Form validation only. The service separately verifies public DNS and access. */
export function isAirflowDeploymentUrl(value: string): boolean {
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    const raw = trimmed.match(/^https:\/\/[^\\/?#\s]+([^?#\s]*)$/i);
    if (!raw || url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return false;
    return /^(?:\/|\/[A-Za-z0-9_-]+\/?)?$/.test(raw[1]) && !/^\/(?:api|auth|home)\/?$/i.test(raw[1]);
  } catch { return false; }
}

/** Why "Validate & connect" stays disabled for this URL, in words shown under the field; null when the URL is fine or still empty. */
export function airflowUrlProblem(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || isAirflowDeploymentUrl(trimmed)) return null;
  if (!/^https:\/\//i.test(trimmed)) return "Use an https:// Airflow URL.";
  return "Use the deployment's base URL, like https://airflow.example.com, without /api, sign-in details, a query or a fragment.";
}
