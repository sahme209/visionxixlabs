import { desktopClient } from "./desktopClient";

const HOSTED = "https://visionxixlabs.com";

/** Origin for web cockpit links: the V19 server this app is connected to (hosted or self-hosted). */
export function cockpitOrigin(): string {
  try {
    const client = desktopClient as unknown as { serverOrigin?: () => string };
    return typeof client.serverOrigin === "function" ? client.serverOrigin() : HOSTED;
  } catch {
    return HOSTED;
  }
}
