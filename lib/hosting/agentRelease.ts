/**
 * The hosting agent V19 tells servers to install. install.sh refuses any download whose SHA-256 differs.
 * lib/hosting/__tests__/hostingKernel.test.ts fails when deploy/hosting/agent.mjs changes without this hash.
 */
export const HOSTING_AGENT_VERSION = "0.15.0";
export const HOSTING_AGENT_SHA256 = "0f72fa218ae052fde4f8732703f64afdf0924cc12043e50b1581ba5b6ceccc99";
export const HOSTING_INSTALL_URL = "https://raw.githubusercontent.com/sahme209/visionxixlabs/main/deploy/hosting/install.sh";

/** The one command shown once, with the server's fresh enrollment token. */
export function installCommand(token: string, v19Url: string): string {
  const url = v19Url === "https://visionxixlabs.com" ? "" : ` --url ${v19Url}`;
  return `curl -fsSL ${HOSTING_INSTALL_URL} | sudo bash -s -- --token ${token} --agent-sha256 ${HOSTING_AGENT_SHA256}${url}`;
}
