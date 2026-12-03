/**
 * Setup steps for the `vxl guard` hook (sdk/python/vxl_cli.py), shown in Settings → Agents.
 * The hook settings themselves come from `vxl guard config`, so they have one source of truth.
 */
export type GuardAgent = "claude-code" | "cursor";

export const GUARD_DOCS_PATH = "/docs/agent-gateway#guard-hook";

const RAW = "https://raw.githubusercontent.com/sahme209/visionxixlabs/main/sdk/python";
export const GUARD_INSTALL_COMMAND = `mkdir -p ~/.v19/bin && curl -fsSL -o ~/.v19/bin/vxl_cli.py ${RAW}/vxl_cli.py && curl -fsSL -o ~/.v19/bin/visionxixlabs.py ${RAW}/visionxixlabs.py && chmod +x ~/.v19/bin/vxl_cli.py`;

export interface GuardStep { text: string; command?: string }

export function guardSetupSteps(agent: GuardAgent): GuardStep[] {
  const settingsFile = agent === "claude-code"
    ? "Add the printed hooks block to .claude/settings.json in the repository, or ~/.claude/settings.json for every project."
    : "Save the printed settings as .cursor/hooks.json in the repository, or ~/.cursor/hooks.json for every project.";
  return [
    { text: "In the web cockpit, create an API key on Control → API keys with governance:read and governance:request. Add it to your shell profile so the agent sees it:", command: 'export VXL_API_KEY="vxlk_live_…"' },
    { text: "Install the V19 command-line tool (needs Python 3):", command: GUARD_INSTALL_COMMAND },
    { text: "Print the hook settings for this agent:", command: `~/.v19/bin/vxl_cli.py guard config --for ${agent}` },
    { text: `${settingsFile} Restart the agent so it loads the hook.` },
  ];
}
