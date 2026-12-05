import { open } from "@tauri-apps/plugin-shell";
import { cockpitOrigin } from "./cockpitOrigin";

/** Full URL of a cockpit page on the V19 server this app is connected to (hosted or self-hosted). */
export function cockpitUrl(path: string): string {
  return `${cockpitOrigin()}${path.startsWith("/") ? path : `/${path}`}`;
}

/** Opens a cockpit page in the person's browser. */
export async function openCockpitPage(path: string): Promise<void> {
  await open(cockpitUrl(path));
}
