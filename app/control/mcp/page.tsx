import { redirect } from "next/navigation";
/** MCP tools moved into Apps & Skills → Connectors so the cockpit has one place for connectors; ?tab=mcp opens its Advanced section. */
export default function McpToolsPage(): never {
  redirect("/control/plugins?tab=mcp#mcp-tools");
}
