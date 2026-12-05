import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  root: here("../../"), plugins: [react(), { name: "fake", enforce: "pre", resolveId(id) {
    if (id.endsWith("lib/desktopClient") || id.endsWith("lib/desktopClient.ts")) return here("./fakeClient.ts");
    if (id === "@tauri-apps/api/core") return here("./tauriCore.ts");
    return null; } }],
  resolve: { dedupe: ["zod", "react", "react-dom"] },
  server: { port: 5391, strictPort: true, fs: { allow: [here("../../../")] } },
});
